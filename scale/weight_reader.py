"""Reads the number on a weighing machine's 7-segment display from a webcam. No training, no internet.

    python weight_reader.py --list                     which camera is which
    python weight_reader.py --setup [--camera 0]       add --flip if the picture is upside down;
                                                       draw a box around the digits, saved to weight_config.json
    python weight_reader.py --show                     live view with the reading
    python weight_reader.py                            print each new steady weight
    python weight_reader.py --post                     send every reading to the counter
    python weight_reader.py --image photo.jpg --setup  try it on a photo first, then again without --setup

Draw the box around all the digit positions with a small gap on every side. Leave out the frame, the unit (g, kg) and small icons.
"""
import argparse
import json
import subprocess
import sys
import time
import urllib.request
from collections import deque
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

KEY = Path(__file__).resolve().parent.parent / "data" / "scale.key"      # made by the counter; without it the counter ignores the readings
CONFIG = Path(__file__).with_name("weight_config.json")
H = 120   # every display is scaled to this height before reading

#   a
# f   b
#   g
# e   c
#   d
SEGMENTS = {"abcdef": "0", "bc": "1", "abdeg": "2", "abcdg": "3", "bcfg": "4", "acdfg": "5", "acdefg": "6", "abc": "7",
            "abcf": "7", "abcdefg": "8", "abcdfg": "9", "cdefg": "6", "abcfg": "9", "g": "-"}


@dataclass
class Reading:
    text: str = ""          # as shown, e.g. "0.452"
    confidence: float = 0   # 0 to 1: how clearly every segment was on or off

    @property
    def value(self) -> float | None:
        try:
            return float(self.text)
        except ValueError:
            return None


def binarise(gray: np.ndarray, light_digits: bool) -> np.ndarray:
    """Digits become 1. The background is estimated and removed first, so shadows and uneven daylight matter less."""
    g = cv2.GaussianBlur(gray, (3, 3), 0)
    k = cv2.getStructuringElement(cv2.MORPH_RECT, (H // 2 | 1, H // 2 | 1))
    ink = cv2.morphologyEx(g, cv2.MORPH_TOPHAT if light_digits else cv2.MORPH_BLACKHAT, k)
    if np.percentile(ink, 99) < 18:   # nothing on the display
        return np.zeros_like(ink)
    _, b = cv2.threshold(ink, 0, 1, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    return b


def runs(on: np.ndarray) -> list[tuple[int, int]]:
    edge = np.flatnonzero(np.diff(np.concatenate(([0], on.astype(np.int8), [0]))))
    return list(zip(edge[::2], edge[1::2]))


def deslant(b: np.ndarray, deg: float) -> np.ndarray:
    if not deg:
        return b
    s = np.tan(np.radians(deg))
    h, w = b.shape
    pad = int(np.ceil(abs(s) * h))
    m = np.float32([[1, s, 0 if s > 0 else pad], [0, 1, 0]])
    return cv2.warpAffine(b, m, (w + pad, h), flags=cv2.INTER_NEAREST)


def read_digit(d: np.ndarray) -> tuple[str, float]:
    """One digit, cropped to the full digit height. Measures how filled each of the 7 segment positions is."""
    h, w = d.shape
    t = max(2, round(h * .16))
    mid = h // 2
    side, inset = max(2, round(w * .30)), round(w * .28)
    zones = {
        "a": d[:t, inset:w - inset], "d": d[h - t:, inset:w - inset], "g": d[mid - t // 2 - 1:mid + t // 2 + 1, inset:w - inset],
        "f": d[t:mid - t // 2, :side], "b": d[t:mid - t // 2, w - side:],
        "e": d[mid + t // 2:h - t, :side], "c": d[mid + t // 2:h - t, w - side:],
    }
    fill = {}
    for k, z in zones.items():
        if not z.size:
            return "?", 0
        # A lit segment crosses its zone from end to end, so look along it rather than at the total area.
        fill[k] = float(z.any(axis=0).mean() if k in "adg" else z.any(axis=1).mean())
    lit = "".join(k for k in "abcdefg" if fill[k] > .55)
    margin = min(abs(v - .55) / .45 if v > .55 else (.55 - v) / .55 for v in fill.values())
    return SEGMENTS.get(lit, "?"), margin


def take_dots(b: np.ndarray) -> tuple[np.ndarray, list[float]]:
    """Finds decimal points (small squarish blobs at the foot of the digits), removes them, and returns where they were.
    Looks again after thinning, because blur can glue a point to the digit beside it."""
    h, dots = b.shape[0], []
    for thin in (False, True):
        src = cv2.erode(b, np.ones((3, 3), np.uint8), iterations=2) if thin else b
        n, lab, stats, _ = cv2.connectedComponentsWithStats(src, connectivity=4 if thin else 8)
        grow = 4 if thin else 0
        for i in range(1, n):
            x, y, w, t, area = stats[i]
            w2, t2 = w + grow, t + grow
            if y > h * .72 and y + t2 > h * .88 and h * .05 < w2 < h * .27 and h * .05 < t2 < h * .27 and .5 < w2 / t2 < 2 and area > .55 * w * t:
                dots.append(x + w / 2)
                b = b.copy()
                b[max(0, y - grow):y + t + grow, max(0, x - grow):x + w + grow] = 0
        if dots:
            break
    return b, dots


def read_binary(b: np.ndarray) -> Reading:
    n, lab, stats, _ = cv2.connectedComponentsWithStats(b, connectivity=8)
    b = b.copy()
    for i in range(1, n):   # specks
        if stats[i, cv2.CC_STAT_AREA] < H * H * .0012:
            b[lab == i] = 0
    if not b.any():
        return Reading()
    rows = np.flatnonzero(b.any(axis=1))
    h = rows[-1] + 1 - rows[0]
    if h < H * .3:
        return Reading()
    b, dots = take_dots(b[rows[0]:rows[-1] + 1])
    if len(dots) > 1 or not b.any():
        return Reading("?")
    cols = runs(b.any(axis=0))
    merged = [list(cols[0])]
    for s, e in cols[1:]:   # small breaks inside one digit, never the wider gap between digits
        if s - merged[-1][1] <= max(1, h * .035) and e - merged[-1][0] <= h * .75:
            merged[-1][1] = e
        else:
            merged.append([s, e])

    out, conf = "", []
    for s, e in merged:
        if dots and "." not in out and dots[0] < (s + e) / 2:
            out += "."
        part, w = b[:, s:e], e - s
        ys = np.flatnonzero(part.any(axis=1))
        y0, y1 = ys[0], ys[-1] + 1
        if y1 - y0 < h * .3 and w > h * .2 and h * .3 < (y0 + y1) / 2 < h * .7:
            ch, c = "-", .8
        elif y1 - y0 < h * .7 or w > h * .8:   # part of something, or two digits stuck together: never guess
            ch, c = "?", 0
        elif w < h * .33:   # a "1" only has its right-hand side
            up, low = part[: h // 2].any(axis=1).mean(), part[h // 2:].any(axis=1).mean()
            ch, c = "1", min(1, max(0, (min(up, low) - .55) / .3))
        else:
            ch, c = read_digit(part)
        out += ch
        conf.append(c)
    if dots and "." not in out:
        out += "."
    if "?" in out or out[0] == "." or out[-1] == "." or not any(c.isdigit() for c in out):
        return Reading(out, 0)
    return Reading(out, float(min(conf)))


def clear_edges(b: np.ndarray) -> np.ndarray | None:
    """Removes the display's frame where it shows at the edge of the box. If anything else touches the edge, a digit may
    be cut off (a 7 without its top looks like a 1), so the reading is refused."""
    H_, W_ = b.shape
    n, lab, stats, _ = cv2.connectedComponentsWithStats(b, connectivity=8)
    b = b.copy()
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if x > 0 and y > 0 and x + w < W_ and y + h < H_:
            continue
        if area < H_ * H_ * .0012 or w > W_ * .5 and h < H_ * .4 or h > H_ * .9 and w < H_ * .1:
            b[lab == i] = 0
        else:
            return None
    return b


def read_display(img: np.ndarray, light_digits: bool | None = None) -> Reading:
    """Reads one cropped display. Works out whether the digits are bright or dark, tries several slants, and keeps the clearest answer."""
    gray = img if img.ndim == 2 else cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    if img.ndim == 3:   # red or green LEDs are dim in grey but strong in their own colour
        spread = [np.percentile(c, 98) - np.percentile(c, 20) for c in cv2.split(img)]
        if max(spread) > 1.3 * (np.percentile(gray, 98) - np.percentile(gray, 20)):
            gray = img[:, :, int(np.argmax(spread))]
    if min(gray.shape) < 12:
        return Reading()
    gray = cv2.resize(gray, (max(20, round(gray.shape[1] * H / gray.shape[0])), H), interpolation=cv2.INTER_AREA if gray.shape[0] > H else cv2.INTER_CUBIC)
    tries = [binarise(gray, light) for light in ((True, False) if light_digits is None else (light_digits,))]
    tries = [b for b in tries if .01 < b.mean() < .45]
    if not tries:
        return Reading()
    b = clear_edges(min(tries, key=lambda t: t.mean()))   # digits cover less of the display than the background does
    if b is None:
        return Reading("?")
    best = Reading()
    for deg in (0, 3, 6, 9, 12):
        r = read_binary(deslant(b, deg))
        if r.value is not None and r.confidence > best.confidence:
            best = r
    return best


class Steady:
    """Reports a weight once it has held still, so a scale that is settling never makes a bill."""

    def __init__(self, seconds=1.0, min_conf=.15, agree=.8):
        self.seconds, self.min_conf, self.agree = seconds, min_conf, agree
        self.seen: deque[tuple[float, str]] = deque()
        self.start = None

    def add(self, r: Reading, now: float) -> str | None:
        self.start = now if self.start is None else self.start
        ok = r.value is not None and r.confidence >= self.min_conf
        self.seen.append((now, r.text if ok else ""))
        while self.seen and now - self.seen[0][0] > self.seconds:
            self.seen.popleft()
        if now - self.start < self.seconds or len(self.seen) < 4:
            return None
        texts = [t for _, t in self.seen]
        top = max(set(texts), key=texts.count)
        return top if top and top == texts[-1] and texts.count(top) / len(texts) >= self.agree else None


def expected(r: Reading, decimals: int | None) -> Reading:
    """Puts the decimal point where this scale always shows it. The point is too small to trust the camera with,
    and losing it would make a bill 1000 times too big."""
    if decimals is None or not r.confidence:
        return r
    digits = r.text.replace(".", "")
    if len(digits.lstrip("-")) <= decimals:   # 0.452 always shows its leading zero, so a digit is missing
        return Reading(r.text, 0)
    return Reading(f"{digits[:-decimals]}.{digits[-decimals:]}" if decimals else digits, r.confidence)


def grams(text: str, unit: str) -> int:
    return round(float(text) * (1000 if unit == "kg" else 1))


class Counter:
    """Sends readings to the counter: at once when something changes, and once a second so it knows the scale is there."""

    def __init__(self, url: str, unit: str, min_conf=.15):
        self.url, self.unit, self.min_conf = url, unit, min_conf
        self.sent, self.sent_at, self.good, self.good_at, self.down = None, -9.0, None, -9.0, False

    def message(self, r: Reading, steady: str | None, now: float) -> dict:
        """What the counter should show. One unclear picture is ignored; after a second of them the scale counts as unreadable."""
        if r.value is not None and r.confidence >= self.min_conf:
            self.good, self.good_at = grams(r.text, self.unit), now
        if now - self.good_at > 1:
            self.good = None
        return {"grams": grams(steady, self.unit) if steady else self.good, "steady": bool(steady)}

    def tell(self, r: Reading, steady: str | None, now: float):
        m = self.message(r, steady, now)
        if now - self.sent_at < (.12 if m != self.sent else 1):
            return
        self.sent_at = now
        try:
            urllib.request.urlopen(urllib.request.Request(self.url, json.dumps(m).encode(), {"Content-Type": "application/json", "X-Scale-Key": KEY.read_text().strip() if KEY.exists() else ""}), timeout=1).close()
            self.sent = m
            if self.down:
                print("The counter is back.", flush=True)
            self.down = False
        except OSError as e:   # it may be starting up; keep reading and try again
            if not self.down:
                print(f"The counter did not answer ({e}). Trying again.", flush=True)
            self.sent, self.down = None, True


def lasting(camera: int | str) -> int | str:
    """A camera's own name. Its number can change when the Pi restarts, and then the wrong camera would read the scale."""
    for link in sorted(Path("/dev/v4l/by-id").glob("*")) if isinstance(camera, int) else []:
        if link.resolve().name == f"video{camera}":
            return str(link)
    return camera


def open_camera(index: int | str, exposure: int | None = None):
    cap = cv2.VideoCapture(index, cv2.CAP_V4L2 if sys.platform == "linux" else cv2.CAP_ANY)
    if not cap.isOpened():
        sys.exit(f"Camera {index} did not open. Run --list to see the cameras.")
    cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))   # two USB cameras share bandwidth; MJPG keeps both working
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    if sys.platform == "linux":   # 1 = 50 Hz, India's mains: the cameras default to 60 Hz, which flickers under indoor lights
        for c in ["power_line_frequency=1"] + (["auto_exposure=3"] if exposure is None else ["auto_exposure=1", f"exposure_time_absolute={exposure}"]):
            subprocess.run(["v4l2-ctl", "-d", index if isinstance(index, str) else f"/dev/video{index}", "-c", c], capture_output=True)
    return cap


def grab(cap, flip: bool):
    """One picture, turned the right way up. Upside down, a 6 would read as a 9."""
    ok, f = cap.read()
    return ok, cv2.rotate(f, cv2.ROTATE_180) if ok and flip else f


def list_cameras():
    for i in range(10):
        cap = cv2.VideoCapture(i, cv2.CAP_V4L2 if sys.platform == "linux" else cv2.CAP_ANY)
        ok, f = cap.read() if cap.isOpened() else (False, None)
        if ok:
            cv2.imwrite(f"camera_{i}.jpg", f)
            print(f"Camera {i}: {f.shape[1]}x{f.shape[0]}, picture saved as camera_{i}.jpg")
        cap.release()


def setup(frame: np.ndarray, a, light: bool | None, camera: int | str):
    fh, fw = frame.shape[:2]
    if a.box:
        box = [v / n for v, n in zip(a.box, (fw, fh, fw, fh))]
    else:
        scale = min(1, 960 / fw, 540 / fh)
        x, y, w, h = cv2.selectROI("Drag a box around the digits, then press ENTER", cv2.resize(frame, None, fx=scale, fy=scale), showCrosshair=False)
        cv2.destroyAllWindows()
        if not w or not h:
            sys.exit("No box drawn, nothing saved.")
        box = [x / scale / fw, y / scale / fh, w / scale / fw, h / scale / fh]   # fractions, so it survives a change of resolution
    unit, places = a.unit or "", "" if a.decimals is None else str(a.decimals)
    while unit not in ("g", "kg"):
        unit = input("Does the scale show g or kg? ").strip().lower()
    while not (places.isdigit() and len(places) == 1):
        places = input("How many digits after the decimal point? (0 if there is no point) ").strip()
    angle, r = level(frame, box, light, int(places))
    CONFIG.write_text(json.dumps({"camera": lasting(camera), "box": box, "angle": angle, "unit": unit, "decimals": int(places),
                                  "light_digits": light, "flip": a.flip, "exposure": a.exposure}, indent=2))
    print(f"Saved. Tilt {angle:g} degrees. It reads {r.text or 'nothing'} (confidence {r.confidence:.0%}).")


def crop(frame, box, angle=0.0):
    """The display, cut out and turned level."""
    fh, fw = frame.shape[:2]
    x, y, w, h = box[0] * fw, box[1] * fh, box[2] * fw, box[3] * fh
    m = cv2.getRotationMatrix2D((x + w / 2, y + h / 2), angle, 1)
    m[:, 2] -= x, y
    return cv2.warpAffine(frame, m, (round(w), round(h)), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def level(frame, box, light, decimals) -> tuple[float, Reading]:
    """Finds how far the display is tilted: the middle of the range of angles that give the same, most common reading."""
    got = [(a, expected(read_display(crop(frame, box, a), light), decimals)) for a in range(-14, 15)]
    good = [(a, r) for a, r in got if r.confidence >= .15]
    if not good:
        return 0.0, Reading()
    texts = [r.text for _, r in good]
    top = max(set(texts), key=lambda t: sum(r.confidence for _, r in good if r.text == t))
    angles = [a for a, r in good if r.text == top]
    mid = float(np.median(angles))
    return mid, max((r for a, r in good if r.text == top), key=lambda r: r.confidence)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--list", action="store_true")
    p.add_argument("--setup", action="store_true")
    p.add_argument("--show", action="store_true")
    p.add_argument("--camera", type=int)
    p.add_argument("--image")
    p.add_argument("--exposure", type=int, help="with --setup: fixed brightness, about 100 to 800, when glare washes the digits out")
    p.add_argument("--box", type=lambda t: [float(v) for v in t.split(",")], help="with --setup and no screen: x,y,width,height in pixels")
    p.add_argument("--unit", choices=["g", "kg"])
    p.add_argument("--decimals", type=int)
    p.add_argument("--flip", action="store_true", help="with --setup: the camera is mounted upside down (remembered afterwards)")
    p.add_argument("--post", nargs="?", const="http://127.0.0.1:8000/api/scale", metavar="URL", help="send readings to the counter")
    p.add_argument("--digits", choices=["light", "dark"], help="only if it guesses wrong: glowing LED digits are light, plain LCD digits are dark")
    a = p.parse_args()
    if a.list:
        return list_cameras()

    cfg = json.loads(CONFIG.read_text()) if CONFIG.exists() else {}
    light = {"light": True, "dark": False, None: cfg.get("light_digits")}[a.digits]
    flip = a.flip or (not a.setup and cfg.get("flip", False))
    camera = a.camera if a.camera is not None else cfg.get("camera", 0)
    still = cv2.imread(a.image) if a.image else None
    if a.image and still is None:
        sys.exit(f"Could not open {a.image}")
    if still is not None and flip:
        still = cv2.rotate(still, cv2.ROTATE_180)

    if a.setup:
        frame = still
        if frame is None:
            cap = open_camera(camera, a.exposure)
            for _ in range(20):   # let the exposure settle
                ok, frame = grab(cap, flip)
            cap.release()
            if not ok:
                sys.exit("The camera opened but sent no picture.")
        return setup(frame, a, light, camera)
    if "box" not in cfg:
        sys.exit("Run --setup first.")
    if still is not None:
        r = expected(read_display(crop(still, cfg["box"], cfg.get("angle", 0)), light), cfg.get("decimals"))
        print(f"{r.text or 'nothing'} (confidence {r.confidence:.0%})" + (f" = {grams(r.text, cfg['unit'])} g" if r.value is not None and r.confidence else ""))
        return

    cap, steady, last = open_camera(camera, cfg.get("exposure")), Steady(), None
    counter = Counter(a.post, cfg["unit"]) if a.post else None
    try:
        while True:
            ok, frame = grab(cap, flip)
            if not ok:
                sys.exit("The camera stopped sending pictures.")
            r = expected(read_display(crop(frame, cfg["box"], cfg.get("angle", 0)), light), cfg.get("decimals"))
            s = steady.add(r, time.monotonic())
            if counter:
                counter.tell(r, s, time.monotonic())
            if s and s != last:
                last = s
                print(f"{grams(s, cfg['unit'])} g", flush=True)
            if a.show:
                fh, fw = frame.shape[:2]
                x, y, w, h = cfg["box"]
                tl = (round(x * fw), round(y * fh))
                colour = (80, 200, 60) if s else (0, 170, 255)
                cv2.rectangle(frame, tl, (round((x + w) * fw), round((y + h) * fh)), colour, 3)
                cv2.putText(frame, f"{r.text or '--'} {cfg['unit']}{'  steady' if s else ''}", (tl[0], max(30, tl[1] - 12)), cv2.FONT_HERSHEY_SIMPLEX, 1, colour, 3)
                cv2.imshow("Weight (press Q to close)", cv2.resize(frame, (960, 540)))
                if cv2.waitKey(1) & 0xFF == ord("q"):
                    break
    finally:
        cap.release()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print()
