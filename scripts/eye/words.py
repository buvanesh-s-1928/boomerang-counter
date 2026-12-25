import json, numpy as np, onnxruntime as ort
from tokenizers import Tokenizer
T=Tokenizer.from_file('clip/tokenizer.json').compile(); s=ort.InferenceSession('clip/text.onnx'); ids=json.load(open('ids.json'))
SAY={'mango':['mango','orange-yellow alphonso mango'],'strawberry':['strawberry','pink strawberry with fruit pieces'],'kesarpista':['pistachio','saffron pistachio with nuts'],'vanilla':['vanilla','plain vanilla bean'],'dark':['dark chocolate','rich dark chocolate'],'butterscotch':['butterscotch','butterscotch with caramel crunch pieces'],'coconut':['coconut','plain white coconut'],'rose':['rose petal','pale pink rose with red petals'],'coffee':['coffee','brown coffee with coffee beans'],'brownie':['chocolate brownie','chocolate fudge brownie'],'cookies':['cookies and cream','white oreo cookie'],'blackcurrant':['blackcurrant','purple blackcurrant berry'],'saltedcaramel':['salted caramel','golden caramel swirl'],'mint':['mint chocolate chip','green mint with chocolate chips'],'litchi':['lychee sorbet','plain white lychee'],'hazelnut':['hazelnut','light brown hazelnut with nuts'],'guava':['pink guava sorbet','bright pink sorbet'],'jamun':['java plum sorbet','deep purple plum sorbet'],'chikoo':['sapodilla','plain light brown'],'paan':['betel leaf','pale green'],'chai':['masala chai tea','beige spiced tea'],'fig':['fig and honey','beige with fig pieces'],'peanut':['peanut butter','peanut butter fudge'],'almond':['almond','cream coloured with almond pieces'],'walnut':['walnut','light brown with walnut pieces'],'bubblegum':['bubble gum','bright pink bubble gum'],'unicorn':['rainbow unicorn','pastel rainbow pink blue yellow'],'oatmilk':['oat milk vanilla','plain pale beige oat']}
F=['a photo of {} ice cream','a close-up photo of a scoop of {} ice cream','a tub of {} ice cream']
NOT=['a photo of a person','a photo of a hand','a photo of a table','a photo of a wall','a photo of a computer screen','a photo of a room','a photo of clothes','a blurry dark photo','a photo of a phone','a photo of paper','a photo of a plant','a photo of a floor','a photo of a cup','a photo of the sky','an abstract wallpaper','abstract colourful swirls and waves','a computer generated background','a blurred colour gradient','folded fabric','flowers','a landscape photo','an animal','a building','a drawing or a logo','a plastic toy','a plate of cooked food','fruit','a face']
names=[i.name for i in s.get_inputs()]
def e(ts):
    out=[]
    for t in ts:
        x={'input_ids':np.array([T.encode(t).ids],'i8')}
        if 'attention_mask' in names: x['attention_mask']=np.ones_like(x['input_ids'])
        v=s.run(['text_embeds'],x)[0][0]; out.append(v/np.linalg.norm(v))
    return np.array(out)
def m(ts): v=e(ts).mean(0); return v/np.linalg.norm(v)
np.save('clip/words.npy',np.array([m([f.format(w) for w in SAY[i] for f in F]) for i in ids])); np.save('clip/not.npy',e(NOT)); json.dump(NOT,open('clip/not.json','w')); print('words ok')
