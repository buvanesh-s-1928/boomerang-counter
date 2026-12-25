import json, base64, numpy as np
L=lambda n: np.load(f'clip/{n}.npy'); ids=json.load(open('ids.json')); b=lambda v: base64.b64encode((v/np.abs(v).max()*127).round().astype('i1').tobytes()).decode()
know=np.concatenate([L('K_clean')[:,None],L('K_tests').reshape(28,8,-1)[:,:5]],1)
json.dump({'words':{i:b(w) for i,w in zip(ids,L('words'))},'lean':dict(zip(ids,json.load(open('clip/bias.json')))),'seen':{i:[b(v) for v in k] for i,k in zip(ids,know)},'not':[b(v) for v in L('not')]},open('../boomerang-scoopos/web/src/eye/clip.json','w'))
