import torch, numpy as np, time, os, sys
from multiprocessing import Pool
from gen import many
import torch.nn as nn, torch.nn.functional as F
class Net(nn.Module):
    def __init__(s):
        super().__init__()
        c = lambda i,o,k=3,st=1: [nn.Conv2d(i,o,k,stride=st,padding=k//2,bias=False),nn.BatchNorm2d(o),nn.ReLU()]
        s.f = nn.Sequential(*c(1,16,5,2),nn.MaxPool2d(2),*c(16,32),nn.MaxPool2d(2),*c(32,64),nn.MaxPool2d(2),*c(64,64),nn.Conv2d(64,24,1),nn.ReLU())
        s.d = nn.Dropout(.2); s.h = nn.Linear(24*7*16,160); s.o = nn.Linear(160,5*13+3)
    def forward(s,x): return s.o(s.d(F.relu(s.h(s.f(x).flatten(1)))))
def norm(x): x = x.float()[:,None]; return (x-x.mean((2,3),keepdim=True))/(x.std((2,3),keepdim=True)+5)
def loss(o,y): return F.cross_entropy(o[:,:65].reshape(-1,13),y[:,:5].reshape(-1),label_smoothing=.02)+.3*F.cross_entropy(o[:,65:],y[:,5])
def right(o,y): return ((o[:,:65].reshape(-1,5,13).argmax(2)==y[:,:5]).all(1)).float().mean().item(), (o[:,65:].argmax(1)==y[:,5]).float().mean().item()
if __name__ == "__main__":
    N, EP, T = int(sys.argv[1]), int(sys.argv[2]), 8; torch.set_num_threads(T); t = time.time()
    with Pool(8) as p: r = p.map(many, [(100+i,1000) for i in range(N//1000)]); v = many((7,2000))
    X = torch.from_numpy(np.concatenate([a for a,_ in r])); Y = torch.from_numpy(np.concatenate([b for _,b in r])); VX,VY = map(torch.from_numpy,v); print("pictures",len(X),round(time.time()-t),"s",flush=True)
    m = Net().to(memory_format=torch.channels_last); B = 64; op = torch.optim.AdamW(m.parameters(),2e-3,weight_decay=1e-3); sc = torch.optim.lr_scheduler.OneCycleLR(op,4e-3,total_steps=EP*(len(X)//B))
    for e in range(EP):
        m.train(); P = torch.randperm(len(X))
        for k in range(len(X)//B):
            i = P[k*B:k*B+B]; k%200 or print('.',k,round(time.time()-t),flush=True); l = loss(m(norm(X[i]).contiguous(memory_format=torch.channels_last)),Y[i]); op.zero_grad(); l.backward(); op.step(); sc.step()
        m.eval()
        with torch.no_grad(): print(e, round(l.item(),3), "digits, unit right:", right(torch.cat([m(norm(c)) for c in VX.split(500)]),VY), round(time.time()-t),"s",flush=True)
        torch.save(m.state_dict(),"digits.pt")
    torch.onnx.export(m, torch.zeros(1,1,112,256), "scale_digits.onnx", input_names=["x"], output_names=["y"], opset_version=12, dynamo=False)
