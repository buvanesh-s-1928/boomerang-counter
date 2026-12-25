# crops of the reference photos: clean ones to know, and disturbed ones to test with (light, colour cast, blur, noise, turn, zoom, jpeg)
import glob, io, os, random, sys, numpy as np
from PIL import Image, ImageFilter
SEED=int(sys.argv[1]); OUT=sys.argv[2]; random.seed(SEED); np.random.seed(SEED); N=int(os.environ.get("SIZE",128)); ids=[]; clean=[]; tests=[]; other=[]
# where the scoop sits in each 440x280 picture, by eye from the contact sheet: centre x as a share of the width
CX={'almond':.55,'blackcurrant':.55,'brownie':.58,'bubblegum':.57,'butterscotch':.55,'chai':.56,'chikoo':.56,'coconut':.55,'coffee':.55,'cookies':.52,'dark':.55,'fig':.53,'guava':.55,'hazelnut':.53,'jamun':.6,'kesarpista':.53,'litchi':.52,'mango':.53,'mint':.53,'oatmilk':.55,'paan':.58,'peanut':.6,'rose':.54,'saltedcaramel':.54,'strawberry':.6,'unicorn':.5,'vanilla':.54,'walnut':.56}
def crop(im,cx,cy,r,turn=0):
    return im.rotate(turn,Image.BICUBIC,center=(cx,cy)).crop((int(cx-r),int(cy-r),int(cx+r),int(cy+r))).resize((N,N),Image.BILINEAR)
def upset(c,hard):
    a=np.asarray(c.filter(ImageFilter.GaussianBlur(random.uniform(0,1.0))),float)/255
    k=1 if hard else .5
    a=a**random.uniform(1-.18*k,1+.18*k)*random.uniform(1-.2*k,1+.12*k)*np.array([random.uniform(1-.1*k,1+.1*k),1,random.uniform(1-.12*k,1+.12*k)])
    a+=np.random.normal(0,.015,a.shape); a=(a.clip(0,1)*255).astype('uint8'); b=io.BytesIO(); Image.fromarray(a).save(b,'JPEG',quality=random.randint(55,90)); return Image.open(b).convert('RGB')
for f in sorted(glob.glob('refs/*.jpg')):
    i=os.path.basename(f)[:-4]; im=Image.open(f).convert('RGB'); cx,cy=CX[i]*440,150; ids.append(i)
    clean.append(crop(im,cx,cy,92))
    for hard in (0,0,0,0,1,1,1,1): tests.append(upset(crop(im,cx+random.uniform(-9,9),cy+random.uniform(-9,9),random.uniform(72,95),random.uniform(-30,30)),hard))
    other.append((crop(im,cx-42,cy,48),crop(im,cx+42,cy,48)))
raw=lambda l: b''.join(np.asarray(x.convert('RGBA')).tobytes() for x in l)
open(OUT+'clean.raw','wb').write(raw(clean)); open(OUT+'tests.raw','wb').write(raw(tests)); open(OUT+'left.raw','wb').write(raw([o[0] for o in other])); open(OUT+'right.raw','wb').write(raw([o[1] for o in other]))
import json; json.dump(ids,open('ids.json','w')); json.dump(CX,open('cx.json','w'))
