"""Practice pictures of the AEKS100's display, already straightened: 256x112 grey, window at x 8-248, y 12-100."""
import cv2, numpy as np, sys
W, H = 256, 112
SEG = {0:"abcdef",1:"bc",2:"abged",3:"abgcd",4:"fgbc",5:"afgcd",6:"afgedc",7:"abc",8:"abcdefg",9:"abcdfg",10:"",11:"g"}
ALT = {6:"fgedc",7:"abcf",9:"abcfg"}
GOOD = {"".join(sorted(v)) for v in list(SEG.values())+list(ALT.values())}
S = 3   # drawn three times larger, then shrunk
def seg_polys(x, y, w, h, t):
    m = y+h/2; g = t*.12
    def hz(cy, x0, x1): return [(x0+g,cy),(x0+t/2+g,cy-t/2),(x1-t/2-g,cy-t/2),(x1-g,cy),(x1-t/2-g,cy+t/2),(x0+t/2+g,cy+t/2)]
    def vt(cx, y0, y1): return [(cx,y0+g),(cx+t/2,y0+t/2+g),(cx+t/2,y1-t/2-g),(cx,y1-g),(cx-t/2,y1-t/2-g),(cx-t/2,y0+t/2+g)]
    l, r, a, b = x+t/2, x+w-t/2, y+t/2, y+h-t/2
    return dict(a=hz(a,l,r), g=hz(m,l,r), d=hz(b,l,r), f=vt(l,a,m), b=vt(r,a,m), e=vt(l,m,b), c=vt(r,m,b))
def sample(R):
    n = R.choice([0,1,2,3,4,5], p=[.06,.14,.22,.28,.2,.1]); oz = R.random() < .2 and n > 0
    if oz: n = max(n, 2)
    lab = [10]*(5-n)+[int(v) for v in R.integers(0,10,n)]
    if 0 < n < 5 and R.random() < .1: lab[4-n] = 11
    pats = []
    for i, v in enumerate(lab):
        p = ALT[v] if v in ALT and R.random() < (.5 if v == 7 else .12) else SEG[v]
        if v != 10 and R.random() < .03:      # half-drawn or unknown shapes must be refused
            while True:
                p = "".join(s for s in "abcdefg" if R.random() < .55)
                if p and "".join(sorted(p)) not in GOOD: break
            lab[i] = 12
        pats.append(p)
    unit = 2 if n == 0 else int(oz)
    # geometry
    right, pitch, w = R.uniform(218,240), R.uniform(43,51), R.uniform(29,38); w = min(w, pitch-7)
    top, h, t = R.uniform(12,24), R.uniform(70,84), R.uniform(7,13); h = min(h, 99-top); slant = np.tan(np.radians(R.uniform(-1,12)))
    ink = np.zeros((H*S,W*S), np.float32); ghost = R.uniform(0,.12) if R.random() < .4 else 0
    sk = lambda pts: np.int32([[(px+slant*(top+h/2-py))*S, py*S] for px,py in pts])
    for i, p in enumerate(pats):
        x = right-w-(4-i)*pitch; P = seg_polys(x, top, w, h, t)
        for s in "abcdefg":
            if s not in p and ghost: cv2.fillPoly(ink, [sk(P[s])], ghost)
        for s in p: cv2.fillPoly(ink, [sk(P[s])], 1.)
    if oz:
        c = sk([(right-w-(pitch-w)/2, top+h-t/2)])[0]; cv2.circle(ink, tuple(int(v) for v in c), int(t*S*R.uniform(.35,.55)), 1., -1)
    if unit != 2 and R.random() < .9:
        ax, ay = right+R.uniform(6,12), (R.uniform(50,75) if oz else R.uniform(13,22)); r = R.uniform(2.5,5)
        cv2.fillPoly(ink, [np.int32([[(ax-r)*S,(ay-r)*S],[(ax+r)*S,ay*S],[(ax-r)*S,(ay+r)*S]])], 1.)
    ink = cv2.resize(ink, (W,H), interpolation=cv2.INTER_AREA)
    sh = R.uniform(0,.35) if R.random() < .5 else 0
    if sh: ink = np.maximum(ink, sh*cv2.GaussianBlur(cv2.warpAffine(ink, np.float32([[1,0,R.uniform(-5,5)],[0,1,R.uniform(0,6)]]), (W,H)), (0,0), 1.2))
    bg = R.uniform(70,190); con = R.uniform(.35,.92)
    yy, xx = np.mgrid[0:H,0:W].astype(np.float32); an = R.uniform(0,6.28)
    light = 1+R.uniform(0,.35)*((xx/W-.5)*np.cos(an)+(yy/H-.5)*np.sin(an))*2
    lcd = bg*light*(1-con*ink)
    if R.random() < .6:                       # the frame's own shadow along the top and a side
        d = R.uniform(2,14); lcd *= 1-R.uniform(.1,.55)*np.clip(1-(yy-12)/d,0,1)
    if R.random() < .3: lcd *= 1-R.uniform(.1,.4)*np.clip(1-(xx-8)/R.uniform(3,14),0,1)
    fr = np.full((H,W), int(R.integers(8,45)), np.uint8)
    for _ in range(R.integers(0,4)):          # small print on the frame
        cv2.putText(fr, "TARE oz g"[R.integers(0,6):][:R.integers(1,4)], (int(R.choice([-12,-6,249,246])), int(R.integers(15,100))), 0, R.uniform(.25,.45), float(R.uniform(80,200)), 1, cv2.LINE_AA)
    fr = fr.astype(np.float32); j = R.uniform(-1.5,1.5,(4,2)); m = np.zeros((H*2,W*2), np.uint8)
    cv2.fillPoly(m, [np.int32((np.float32([[8,12],[248,12],[248,100],[8,100]])+j)*2)], 255); m = cv2.resize(m,(W,H),interpolation=cv2.INTER_AREA)/255.
    im = lcd*m+fr*(1-m)
    q = np.float32([[0,0],[W,0],[W,H],[0,H]]); amp = np.float32([7,6]); d = R.uniform(-1,1,(4,2))*amp*R.uniform(0,1)
    im = cv2.warpPerspective(im.astype(np.float32), cv2.getPerspectiveTransform(q, np.float32(q+d+R.uniform(-1,1,2)*np.float32([3,3]))), (W,H), borderMode=cv2.BORDER_REPLICATE)
    for _ in range(R.choice([0,1,2,3], p=[.45,.3,.15,.1])):   # reflections
        g = np.zeros((H,W), np.float32); c = (int(R.integers(0,W)), int(R.integers(5,H))); a = float(R.uniform(0,180))
        if R.random() < .5: cv2.ellipse(g, c, (int(R.integers(4,50)), int(R.integers(1,6))), a if R.random()<.4 else 0, 0, 360, 1., -1)
        elif R.random() < .5: cv2.circle(g, c, int(R.integers(3,8)), 1., int(R.integers(1,3)))
        else: cv2.ellipse(g, c, (int(R.integers(20,90)), int(R.integers(10,40))), a, 0, 360, .5, -1); g = cv2.GaussianBlur(g,(0,0),8)
        im = im+cv2.GaussianBlur(g,(0,0),float(R.uniform(.8,3)))*R.uniform(15,80)
    b = R.uniform(.5,4.2) if R.random() < .9 else 0
    if b: im = cv2.GaussianBlur(im,(0,0),b)
    if R.random() < .25:
        k = int(R.integers(3,11)); K = np.zeros((k,k),np.float32); cv2.line(K,(0,int(R.integers(0,k))),(k-1,int(R.integers(0,k))),1.); im = cv2.filter2D(im,-1,K/K.sum())
    f = R.uniform(.5,1); s = cv2.resize(im,None,fx=f,fy=f); s = s+R.normal(0,R.uniform(1,9),s.shape)
    s = np.clip(s*R.uniform(.7,1.25)+R.uniform(-10,30),0,255).astype(np.uint8)
    if R.random() < .7: s = cv2.imdecode(cv2.imencode('.jpg', s, [1,int(R.integers(35,90))])[1], 0)
    return cv2.resize(s,(W,H)), lab+[unit]
def many(a):
    seed, n = a; cv2.setNumThreads(1); R = np.random.default_rng(seed); X = np.empty((n,H,W),np.uint8); Y = np.empty((n,6),np.int64)
    for i in range(n): X[i], Y[i] = sample(R)
    return X, Y
if __name__ == "__main__":
    X, Y = many((1,32)); cv2.imwrite("samples.png", np.vstack([np.hstack(X[k:k+4]) for k in range(0,32,4)])); print(Y[:32].tolist())
