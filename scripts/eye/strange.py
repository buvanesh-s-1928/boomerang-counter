import glob, json, numpy as np, onnxruntime as ort
from PIL import Image
L=lambda n: np.load(f'clip/{n}.npy'); W,N=L('words'),L('not'); K=L('K_clean').reshape(-1,W.shape[1]); T=L('K_tests').reshape(-1,W.shape[1])
o=ort.SessionOptions(); o.intra_op_num_threads=4; s=ort.InferenceSession('../boomerang-scoopos/web/public/clip/vision.onnx',o); name=s.get_inputs()[0].name
mean,std=np.array([.48145466,.4578275,.40821073],'f4'),np.array([.26862954,.26130258,.27577711],'f4')
def emb(ims):
    v=[s.run(None,{name:((np.asarray(i.convert('RGB').resize((224,224),Image.BICUBIC),'f4')/255-mean)/std).transpose(2,0,1)[None]})[0].reshape(-1) for i in ims]; v=np.array(v); return v/np.linalg.norm(v,axis=1,keepdims=True)
def crops(f):
    i=Image.open(f).convert('RGB'); w,h=i.size; out=[]
    for a,cx,cy in [(.9,.5,.5),(.62,.5,.5),(.62,.5,.34),(.62,.5,.68),(.62,.3,.5),(.62,.7,.5),(.42,.5,.5)]:
        q=min(w,h)*a; x=max(0,min(w-q,w*cx-q/2)); y=max(0,min(h-q,h*cy-q/2)); out.append(i.crop((int(x),int(y),int(x+q),int(y+q))))
    return out
creamy=lambda v: (v@W.T).mean(1)-(v@N.T).max(1)
bad=[]; walls=sorted(glob.glob('C:/Windows/Web/**/*.jpg',recursive=True))[:36]
for f in walls: v=emb(crops(f)); bad.append(v[creamy(v).argmax()])
bad=np.array(bad); art=[]
for f in sorted(glob.glob('../boomerang-scoopos/web/public/scoops/*.webp')):
    i=Image.open(f).convert('RGBA'); b=Image.new('RGBA',i.size,'#E9EFF3'); b.alpha_composite(i); art.append(b.convert('RGB').crop((i.width//4,i.height//6,i.width*3//4,i.height*5//6)))
art=emb(art)
def show(n,v):
    food=(v@W.T).max(1); thing=(v@N.T).max(1); like=np.sort(v@K.T,1)[:,-1]
    print(n,len(v),'food-thing pct',np.round(np.percentile(food-thing,[0,5,25,50,75,95,100]),3),'like',np.round(np.percentile(like,[0,5,25,50,75,95,100]),2)); return food-thing,like
T_like=None
a=show('ice cream copies',T); b=show('renders',art); c=show('wallpapers',bad)
for m in (-.015,0,.01,.02):
  for k in (0,.6,.65,.7): print(m,k,'refused: copies %.3f renders %.2f wallpapers %.2f'%tuple(np.mean((x[0]<m)|(x[1]<k)) for x in (a,b,c)))
