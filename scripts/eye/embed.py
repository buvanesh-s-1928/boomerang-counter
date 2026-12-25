import json, sys, numpy as np, onnxruntime as ort, os
from PIL import Image
M=np.array([.48145466,.4578275,.40821073],'f4'); S=np.array([.26862954,.26130258,.27577711],'f4')
o=ort.SessionOptions(); o.intra_op_num_threads=3; v=ort.InferenceSession('clip/vision.onnx',o)
def emb(rgb):   # n,224,224,3 uint8
    out=[]
    for i in range(0,len(rgb),8):
        x=((rgb[i:i+8].astype('f4')/255-M)/S).transpose(0,3,1,2); out.append(v.run(['image_embeds'],{'pixel_values':x})[0])
    e=np.concatenate(out); return e/np.linalg.norm(e,axis=1,keepdims=True)
for n in sys.argv[1:]:
    if n=='renders':
        ids=json.load(open('ids.json')); a=[]
        for i in ids:
            im=Image.open(f'../boomerang-scoopos/web/public/scoops/{i}.webp').convert('RGBA'); bg=Image.new('RGBA',im.size,(233,239,243,255)); bg.alpha_composite(im); a.append(np.asarray(bg.convert('RGB').crop((110,110,390,390)).resize((224,224))))
        a=np.stack(a); Image.fromarray(np.concatenate(a[:8],1)).save('rcheck.jpg')
        open('r_tests.raw','wb').write(b''.join(np.asarray(Image.fromarray(x).resize((128,128)).convert('RGBA')).tobytes() for x in a))
    else: a=np.frombuffer(open(n+'.raw','rb').read(),'u1').reshape(-1,224,224,4)[...,:3]
    np.save(f'clip/{n}.npy',emb(a)); print(n,len(a))
