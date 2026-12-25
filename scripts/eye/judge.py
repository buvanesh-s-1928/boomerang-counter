import json, numpy as np
L=lambda n: np.load(f'clip/{n}.npy'); W,NOT=L('words'),L('not'); D={k:np.array(v) for k,v in json.load(open('clip/dist.json')).items()}; ids=json.load(open('ids.json'))
clean=L('K_clean'); kt=L('K_tests').reshape(28,8,-1)[:,:5]; know=np.concatenate([clean[:,None],kt],1)     # 28 x 6 x 512
def parts(e,d): return e@W.T, np.einsum('nd,ckd->nck',e,know).max(2), -d
sets={'A':(L('A_tests'),D['s1_tests'],np.repeat(np.arange(28),8)),'B new copies':(L('B_tests'),D['s2_tests'],np.repeat(np.arange(28),8)),'half in shade':(L('B_right'),D['s2_right'],np.arange(28)),'other artwork':(L('renders'),D['r_tests'],np.arange(28))}
def score(w,s,show=None):
    e,d,y=s; t,i,c=parts(e,d); z=w[0]*t+w[1]*i+w[2]*c; z=z-z.max(1,keepdims=True); p=np.exp(z); p/=p.sum(1,keepdims=True); r=(z>z[np.arange(len(y)),y][:,None]).sum(1)
    if show: print(f'  {show:14s} right {np.mean(r==0):.0%}  top three {np.mean(r<3):.0%}  sure {np.mean(p.max(1)>.7):.0%}, right then {np.mean((r==0)[p.max(1)>.7]) if (p.max(1)>.7).any() else 0:.0%}')
    return -np.log(p[np.arange(len(y)),y]+1e-9).mean()
half=(L('A_right'),D['s1_right'],np.arange(28))
def fit(mask):
    rng=np.random.default_rng(1); w=np.array([40,40,.4])*mask; f=lambda w: score(w,sets['A'])+score(w,half); b=f(w)
    for k in range(700):
        v=w*np.exp(rng.normal(0,.35,3)); s=f(v)
        if s<b: b,w=s,v
    return w
for name,m in (('CLIP words only',[1,0,0]),('CLIP pictures only',[0,1,0]),('colour reader only',[0,0,1]),('CLIP both',[1,1,0]),('all together',[1,1,1])):
    w=fit(np.array(m,float)); print(name,w.round(2)); [score(w,s,k) for k,s in sets.items() if k!='A']
mean=W.mean(0); ice=[(s[0]@W.T).max(1)-(s[0]@NOT.T).max(1) for s in sets.values()]; print('ice cream vs not, lowest margins',[round(float(x.min()),3) for x in ice],[round(float(np.quantile(x,.05)),3) for x in ice])
print('--- whole photo, words only'); e=L('W_all'); y=np.repeat(np.arange(28),2); r=(e@W.T); k=(r>r[np.arange(56),y][:,None]).sum(1); print('  centred right',np.mean(k[::2]==0).round(2),'top3',np.mean(k[::2]<3).round(2),' off centre',np.mean(k[1::2]==0).round(2),np.mean(k[1::2]<3).round(2))
print('  missed', [f'{ids[a]}>{ids[b]}' for a,b in zip(y[::2],r[::2].argmax(1)) if a!=b])
print('  not-ice-cream margin, lowest', ((e@W.T).max(1)-(e@NOT.T).max(1)).min().round(3))
# crop plus whole photo: the centred whole photo of each flavour goes with four new-copy crops
eb,db,yb=sets['B new copies']; idx=yb*2
for w in ([34.6,32.4,.53],[50,32,.45],[60,30,.4],[80,30,.4]):
    print(w,'crop only'); [score(w,sets[k],k) for k in ('B new copies','half in shade','other artwork')]
    for ww in (25,50):
        t,i,c=parts(eb,db); z=w[0]*t+w[1]*i+w[2]*c+ww*(e[idx]@W.T); print('    with whole photo',ww,'right',np.mean(z.argmax(1)==yb).round(3))
