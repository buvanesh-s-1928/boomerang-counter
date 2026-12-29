"""Reads the kitchen scale's display with the webcam above it, on the Raspberry Pi, and sends the grams to the counter.

    python lcd_reader.py                   print each steady weight
    python lcd_reader.py --post            send every reading to the counter (start.sh does this)
    python lcd_reader.py --image a.png     try it on a picture
    touch ../data/aim                      show what it sees on the monitor, for aiming. Esc, or removing the file, closes it

It finds the display by its black frame, straightens it, and a small model (scale_digits.onnx, trained on drawn pictures of this
display by scale/train) reads the five digit places. The whole display must be in the picture: a number that is cut off is never read.
"""
import argparse
import glob
import json
import sys
import time
from pathlib import Path

import cv2
import numpy as np

from weight_reader import Counter, Reading, Steady

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "data"
AIM, PLACE = DATA / "aim", DATA / "scale_window.json"      # PLACE: where the display was last read, so a restart is instant
W, H = 256, 112
TARGET = np.float32([[8, 12], [248, 12], [248, 100], [8, 100]])      # where the display lands in the straightened picture
BLANK, MINUS, ODD = 10, 11, 12
SURE = .7


def order(q: np.ndarray) -> np.ndarray:
    q = q.reshape(4, 2).astype(np.float32)
    q = q[np.argsort(q[:, 0])]
    left, right = q[:2][np.argsort(q[:2, 1])], q[2:][np.argsort(q[2:, 1])]
    return np.float32([left[0], right[0], right[1], left[1]])


def windows(bgr: np.ndarray) -> list[np.ndarray]:
    """Places that could be the display: a lighter four-sided hole in something dark, wider than tall, wholly in the picture."""
    g = cv2.GaussianBlur(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY), (5, 5), 0)
    h, w = g.shape
    got: list[np.ndarray] = []
    for t in range(25, 135, 10):
        shapes, tree = cv2.findContours((g < t).astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
        for c, link in zip(shapes, tree[0] if tree is not None else []):
            if link[3] < 0 or cv2.contourArea(c) < w * h * .02:
                continue
            x, y, cw, ch = cv2.boundingRect(c)
            if x <= 2 or y <= 2 or x + cw >= w - 2 or y + ch >= h - 2:
                continue
            hull = cv2.convexHull(c)
            area = cv2.contourArea(hull)
            four = next((k for e in (.02, .03, .04, .06, .08) if len(k := cv2.approxPolyDP(hull, e * cv2.arcLength(hull, True), True)) == 4), None)
            if four is None or cv2.contourArea(c) < area * .75 or not .84 < cv2.contourArea(four) / area < 1.15:
                continue
            q = order(four)
            wide = np.linalg.norm(q[1] - q[0]) + np.linalg.norm(q[2] - q[3])
            tall = np.linalg.norm(q[3] - q[0]) + np.linalg.norm(q[2] - q[1])
            if 1.7 < wide / max(tall, 1) < 4.2 and not any(np.abs(q - o).max() < 4 for o in got):
                got.append(q)
    return got


def straighten(bgr: np.ndarray, q: np.ndarray) -> np.ndarray:
    return cv2.warpPerspective(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY), cv2.getPerspectiveTransform(q, TARGET), (W, H), borderMode=cv2.BORDER_CONSTANT, borderValue=255)      # outside the picture is never frame


def framed(s: np.ndarray) -> bool:
    """The display has its dark frame on all four sides. Nothing else in the picture does, and neither does a display that is cut off."""
    inside = float(np.median(s[30:85, 20:236]))
    sides = s[:7, 20:236], s[106:, 20:236], s[20:92, :4], s[20:92, 252:]
    return all(float(np.median(e)) < inside * .72 for e in sides)


class Digits:
    def __init__(self):
        self.net = cv2.dnn.readNetFromONNX(str(HERE / "scale_digits.onnx"))

    def read(self, straight: np.ndarray) -> tuple[Reading, str]:
        """The number, and what stops it from being used ("" when nothing does)."""
        if not framed(straight):
            return Reading(), "Can't see the whole display"
        x = straight.astype(np.float32)
        self.net.setInput(((x - x.mean()) / (x.std(ddof=1) + 5))[None, None])
        o = self.net.forward()[0]
        p = soft(o[:65].reshape(5, 13))
        d, conf, unit = p.argmax(1), float(p.max(1).min()), soft(o[65:])
        text = "".join("0123456789 -?"[i] for i in d).lstrip()
        if not text:
            return Reading(), "The display is blank. Is the scale on?"
        if conf < SURE or "?" in text or " " in text or "-" in text[1:] or text == "-":
            return Reading(text, 0), "Not clear enough"
        if unit[1] > .7:
            return Reading(text, 0), "The scale shows oz. Press its unit button for g."
        return Reading(text, conf), ""


def soft(v: np.ndarray) -> np.ndarray:
    e = np.exp(v - v.max(-1, keepdims=True))
    return e / e.sum(-1, keepdims=True)


def look(bgr: np.ndarray, digits: Digits) -> list[tuple[Reading, str, np.ndarray]]:
    """Reads every place that could be the display, largest first. A smaller one that shows fewer digits has cut some off."""
    out, longest = [], 0
    for q in sorted(windows(bgr), key=lambda q: -cv2.contourArea(q)):
        r, why = digits.read(straighten(bgr, q))
        if len(r.text) < longest:
            r = Reading(r.text, 0)
        longest = max(longest, len(r.text) if r.confidence else 0)
        out.append((r, why, q))
    return out


class Eye:
    """Keeps hold of the display's place, so a moment of glare doesn't lose it, and looks for it again when it moves."""

    def __init__(self, digits: Digits):
        self.digits, self.q, self.looked, self.good_at = digits, None, -9.0, -9.0
        if PLACE.exists():
            self.q = np.float32(json.loads(PLACE.read_text()))

    def read(self, bgr: np.ndarray, now: float) -> tuple[Reading, str]:
        r, why = self.digits.read(straighten(bgr, self.q)) if self.q is not None else (Reading(), "")
        if r.confidence:
            self.good_at = now
        if now - self.looked > (2 if r.confidence else .4):
            self.looked = now
            found = look(bgr, self.digits)
            best = max(found, key=lambda f: f[0].confidence, default=None)
            if best and best[0].confidence > r.confidence + (.05 if r.confidence else 0):
                r, why, self.q = best
                self.good_at = now
                PLACE.parent.mkdir(exist_ok=True)
                PLACE.write_text(json.dumps(self.q.tolist()))
            elif not found and not r.confidence and now - self.good_at > 2:
                why = why if "blank" in why or "oz" in why else "Can't see the whole display"
        return r, why


def camera(name: str) -> cv2.VideoCapture:
    path = next(iter(glob.glob(f"/dev/v4l/by-id/*{name}*index0")), None) or sys.exit("The scale's webcam is not plugged in.")
    cap = cv2.VideoCapture(path, cv2.CAP_V4L2)
    cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    return cap


def aim_page(f: np.ndarray, q, r: Reading, why: str, steady: bool) -> np.ndarray:
    page = np.full((1080, 1920, 3), (48, 21, 42), np.uint8)
    f = f.copy()
    ok = bool(r.confidence)
    if q is not None:
        cv2.polylines(f, [q.astype(int)], True, (90, 220, 120) if ok else (60, 160, 255), 2, cv2.LINE_AA)
    page[73:1007, 40:1220] = cv2.resize(f, (1180, 934))
    put = lambda t, y, s, c=(255, 255, 255): cv2.putText(page, t, (1260, y), cv2.FONT_HERSHEY_SIMPLEX, s, c, max(2, int(s * 2.2)), cv2.LINE_AA)
    put(f"{r.text} g" if ok else "--", 260, 4, (90, 220, 120) if ok else (60, 160, 255))
    put("Steady" if steady else "Reading" if ok else why[:34], 350, 1.1)
    if not ok and len(why) > 34:
        put(why[34:], 395, 1.1)
    for i, t in enumerate(["1  Turn the scale on", "2  Fit the whole display,", "    with its black frame, in view", "3  Turn the lens ring until sharp", "4  Fix the camera there"]):
        put(t, 560 + i * 66, 1.05)
    return page


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--post", nargs="?", const="http://127.0.0.1:8000/api/scale", metavar="URL")
    p.add_argument("--image", nargs="+")
    p.add_argument("--camera", default="ARKMICRO", help="part of the webcam's name")
    a = p.parse_args()
    digits = Digits()
    if a.image:
        for name in a.image:
            f = cv2.imread(name)
            r, why, q = max(look(f, digits), key=lambda v: v[0].confidence, default=(Reading(), "Can't see the whole display", None))
            print(Path(name).name, r.text or "-", f"{r.confidence:.2f}", why)
        return
    cap, eye, steady = camera(a.camera), Eye(digits), Steady()
    counter, last, said, showing, missed = Counter(a.post, "g") if a.post else None, None, None, False, 0
    while True:
        t = time.monotonic()
        ok, f = cap.read()
        if not ok:
            missed += 1
            if missed > 20:
                sys.exit("The scale's webcam stopped sending pictures.")      # start.sh opens it again
            continue
        missed = 0
        f = f[:, :606]      # this webcam draws a green strip down the right side
        r, why = eye.read(f, t)
        s = steady.add(r, t)
        if counter:
            counter.tell(r, s, t)
        if s and s != last:
            print(f"{int(s)} g", flush=True)
        last = s or last
        if why != said and (not why or t - eye.good_at > 2):
            said = why
            print(why or "Reading the display", flush=True)
        if AIM.exists():
            if not showing:
                cv2.namedWindow("Aim", cv2.WINDOW_NORMAL)
                cv2.setWindowProperty("Aim", cv2.WND_PROP_FULLSCREEN, cv2.WINDOW_FULLSCREEN)
                cv2.setWindowProperty("Aim", cv2.WND_PROP_TOPMOST, 1)
                showing = True
            cv2.imshow("Aim", aim_page(f, eye.q, r, why, bool(s)))
            if cv2.waitKey(1) & 0xFF == 27 or time.time() - AIM.stat().st_mtime > 1800:
                AIM.unlink()
        elif showing:
            cv2.destroyWindow("Aim")
            cv2.waitKey(1)
            showing = False
        if not showing:
            time.sleep(max(0, .1 - (time.monotonic() - t)))      # ten looks a second is plenty, and leaves the Pi cool


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print()
