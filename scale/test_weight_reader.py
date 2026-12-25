"""Draws fake 7-segment displays and checks the reader gets them right.   python test_weight_reader.py [--save folder]

This proves the logic, not the real scale. Always check against photos of the actual display too.
"""
import random
import sys
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np

import weight_reader as wr

ON = {"0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg", "5": "acdfg", "6": "acdefg", "7": "abc", "8": "abcdefg", "9": "abcdfg", "-": "g"}
STYLES = {   # background, lit digit, unlit "ghost" segment (BGR)
    "grey LCD": ((150, 165, 160), (45, 50, 48), (140, 154, 150)),
    "blue LCD": ((190, 110, 40), (250, 245, 235), (180, 105, 40)),
    "red LED": ((18, 14, 28), (40, 40, 245), (20, 16, 40)),
    "green LED": ((16, 26, 18), (90, 240, 70), (18, 36, 20)),
}


def segments(x, y, w, h, t):
    m, g = y + h / 2, t * .12
    def hor(cy): return [(x + t / 2 + g, cy), (x + t + g, cy - t / 2), (x + w - t - g, cy - t / 2), (x + w - t / 2 - g, cy), (x + w - t - g, cy + t / 2), (x + t + g, cy + t / 2)]
    def ver(cx, y0, y1): return [(cx, y0 + g), (cx + t / 2, y0 + t / 2 + g), (cx + t / 2, y1 - t / 2 - g), (cx, y1 - g), (cx - t / 2, y1 - t / 2 - g), (cx - t / 2, y0 + t / 2 + g)]
    l, r, top, bot = x + t / 2, x + w - t / 2, y + t / 2, y + h - t / 2
    return {"a": hor(top), "g": hor(m), "d": hor(bot), "f": ver(l, top, m), "b": ver(r, top, m), "e": ver(l, m, bot), "c": ver(r, m, bot)}


def draw(text, style, rng, difficulty):
    bg, on, ghost = STYLES[style]
    h = 200
    w, t, gap = h * rng.uniform(.5, .58), h * rng.uniform(.10, .14), h * rng.uniform(.16, .24)
    pad = 60
    n = sum(c != "." for c in text)
    img = np.full((h + 2 * pad, int(pad * 2 + n * (w + gap)), 3), bg, np.uint8)
    x, slant = pad, np.tan(np.radians(rng.choice([0, 5, 9])))
    def poly(pts, c): cv2.fillPoly(img, [np.int32([(px + (pad + h - py) * slant, py) for px, py in pts])], c, cv2.LINE_AA)
    for c in text:
        if c == ".":
            r, cx, cy = t * .6, x - gap / 2, pad + h - t * .6
            poly([(cx - r, cy - r), (cx + r, cy - r), (cx + r, cy + r), (cx - r, cy + r)], on)
            continue
        for k, p in segments(x, pad, w, h, t).items():
            poly(p, on if k in ON[c] else ghost)
        x += w + gap
    # what a webcam does to it
    ih, iw = img.shape[:2]
    f = img.astype(np.float32)
    gx = np.linspace(1 - .35 * difficulty * rng.random(), 1 + .2 * difficulty * rng.random(), iw)[None, :, None]
    f = f * (gx if rng.random() < .5 else gx[:, ::-1])
    if rng.random() < difficulty * .5:   # a hand's shadow across part of the display
        x0 = rng.randrange(iw)
        ramp = 1 / (1 + np.exp(-(np.arange(iw) - x0) / 25))
        f *= (1 - .45 * ramp)[None, :, None]
    img = np.clip(f, 0, 255).astype(np.uint8)
    d = .04 * difficulty
    src = np.float32([[0, 0], [iw, 0], [iw, ih], [0, ih]])
    dst = src + np.float32([[rng.uniform(-d, d) * ih, rng.uniform(-d, d) * ih] for _ in range(4)])
    img = cv2.warpPerspective(img, cv2.getPerspectiveTransform(src, dst), (iw, ih), borderMode=cv2.BORDER_REPLICATE)
    size = rng.randint(45, 110)   # height in pixels the display takes up in the webcam picture
    img = cv2.resize(img, (round(iw * size / ih), size), interpolation=cv2.INTER_AREA)
    img = cv2.GaussianBlur(img, (0, 0), .3 + .7 * difficulty * rng.random())
    noise = np.random.default_rng(rng.randrange(1 << 30)).normal(0, 3 + 6 * difficulty, img.shape)
    return np.clip(img + noise, 0, 255).astype(np.uint8)


def weight(rng):
    return rng.choice([str(rng.randint(0, 2000)), f"{rng.uniform(0, 5):.3f}", f"{rng.uniform(0, 40):.2f}", f"{rng.uniform(0, 999):.1f}"])


def run_case(case):
    """250 displays of one style at one difficulty. Each case has its own seed, so results never depend on the order."""
    name, difficulty, need, style, save = case
    cv2.setNumThreads(1)
    rng, tally, wrong = random.Random(f"{name}-{style}"), Counter(), []
    for i in range(250):
        text = weight(rng)
        img = draw(text, style, rng, difficulty)
        r = wr.expected(wr.read_display(img), len(text.partition(".")[2]))   # setup asks how many decimals the scale shows
        sure = r.value is not None and r.confidence >= .15
        res = "right" if sure and r.text == text else "refused" if not sure else "WRONG"
        tally[res] += 1
        if res == "WRONG":
            wrong.append(f"{text}->{r.text}")
        if save and (res != "right" and tally[res] <= 4 or i < 1):
            cv2.imwrite(str(save / f"{name}-{style}-{res}-{text}-read-{r.text or 'none'}.png".replace("?", "x")), img)
    ok = tally["right"] / 250 >= need and tally["WRONG"] / 250 <= .02
    return ok, (f"{'ok  ' if ok else 'FAIL'} {name:8} {style:9} right {tally['right'] / 2.5:5.1f}%  refused {tally['refused'] / 2.5:4.1f}%  "
                f"wrong {tally['WRONG'] / 2.5:4.1f}%  {' '.join(wrong[:6])}")


def main():
    save = Path(sys.argv[sys.argv.index("--save") + 1]) if "--save" in sys.argv else None
    if save:
        save.mkdir(parents=True, exist_ok=True)
    cases = [(n, d, need, style, save) for n, d, need in (("clean", 0, .98), ("typical", .5, .93), ("hard", 1, .75)) for style in STYLES]
    bad = False
    with ProcessPoolExecutor(max_workers=4) as pool:
        for ok, line in pool.map(run_case, cases):
            print(line, flush=True)
            bad |= not ok

    blank = np.random.default_rng(1).normal(150, 4, (80, 300, 3)).clip(0, 255).astype(np.uint8)
    checks = {"blank display reads nothing": wr.read_display(blank).text == ""}
    s = wr.Steady()
    moving = [s.add(wr.Reading(str(100 + i), 1), i * .1) for i in range(30)]
    checks["a changing weight is never steady"] = not any(moving)
    s = wr.Steady()
    held = [s.add(wr.Reading("452", 1), i * .1) for i in range(15)]
    checks["a held weight becomes steady after a second"] = held[5] is None and held[-1] == "452"
    checks["kg turns into grams"] = wr.grams("0.452", "kg") == 452 and wr.grams("452", "g") == 452
    point = lambda text, n: wr.expected(wr.Reading(text, 1), n)
    checks["a lost or misplaced point is put back"] = point("0452", 3).text == "0.452" and point("4.52", 0).text == "452" and point("-0012", 3).text == "-0.012"
    checks["a missing digit is refused"] = point("452", 3).confidence == 0
    for k, v in checks.items():
        print("ok  " if v else "FAIL", k)
        bad |= not v
    sys.exit(bad)


if __name__ == "__main__":
    main()
