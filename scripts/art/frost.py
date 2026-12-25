# Ice on the freezer door: a fine grain, and feathered crystals creeping in from the edges. Run from the repo root; needs numpy and Pillow.
import math, random
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
random.seed(4); np.random.seed(4); W, H = 1600, 900
L = Image.new('L', (W, H), 0); d = ImageDraw.Draw(L)
def fern(x, y, a, n, w, depth=0):
    for k in range(n):
        x2, y2 = x + math.cos(a) * 9, y + math.sin(a) * 9
        d.line((x, y, x2, y2), fill=150 - 45 * depth, width=max(1, int(w))); x, y = x2, y2; a += random.uniform(-.05, .05)
        if depth < 2 and k % 3 == 1:
            for s in (-1, 1): fern(x, y, a + s * random.uniform(.75, 1), int((n - k) * .42), w * .6, depth + 1)
for _ in range(74):
    x, y, a = random.choice([(0, random.uniform(0, H), 0), (W, random.uniform(0, H), math.pi), (random.uniform(0, W), 0, math.pi / 2), (random.uniform(0, W), H, -math.pi / 2)])
    fern(x, y, a + random.uniform(-.7, .7), random.randint(10, 30), 2.4)
of = lambda r: np.asarray(L.filter(ImageFilter.GaussianBlur(r)), 'f4') / 255
noise = lambda h, w: np.asarray(Image.fromarray(np.clip(128 + 40 * np.random.normal(0, 1, (h, w)), 0, 255).astype('u1')).resize((W, H), Image.BICUBIC), 'f4') / 40 - 3.2
a = np.clip(.05 + .75 * of(.9) + 1.1 * of(26) + .02 * noise(H * 2 // 3, W * 2 // 3) + .035 * noise(27, 48), 0, .85)
Image.fromarray(np.dstack([np.full((H, W, 3), 255, 'u1'), (a * 255).astype('u1')]), 'RGBA').save('web/public/tubs/frost.webp', quality=45, alpha_quality=60, method=6)
