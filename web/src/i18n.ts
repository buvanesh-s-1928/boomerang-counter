import type { Lang } from './voice/lang'

const EN = {
  touchOnly: 'Use touch instead', tapSub: 'Tap once so the kiosk can listen. After that, just say “Hey Boomerang”.', start: 'Start talking', micOff: 'Mic off', listening: '● Listening',
  sayHey: 'Say “Hey Boomerang” to start', tapTalk: 'Tap the circle to talk', hearing: 'Listening…', thinking: 'One moment…',
  flavours: 'Today’s flavours', yourOrder: 'Your order', total: 'Total', place: 'Place my order', avoiding: 'Avoiding', popular: 'Most ordered', soldout: 'Sold out', helpBtn: 'Call staff', helpSent: 'Someone is coming to help you.', bigText: 'Bigger text', normalText: 'Normal text', allMenu: 'Everything', moods: 'What are you in the mood for?',
  tip: 'Tip: a waffle cone is ₹40 more and stays crisp to the last bite.', token: 'Your token', payCounter: 'pay at the counter', callOut: 'We’ll call out your number when it’s ready.',
  scan: 'Scan to pay now', scanSub: 'Use any UPI app. Or pay at the counter, whichever you like.', wantBill: 'Want the bill on WhatsApp?', optional: '(optional)', mobile: '10-digit mobile number',
  save: 'Save', done: 'Done', savedWa: 'Saved. Your bill will arrive on WhatsApp.', savedCounter: 'Saved. The counter will share your bill.', undo: 'Undo', edit: 'Edit', close: 'Close', remove: 'Remove', another: 'One more',
  scoops: 'Scoops', cup: 'Cup', cone: 'Sugar cone', waffle: 'Waffle cone', toppings: 'Toppings', visit: (n: number) => `Visit number ${n} with Boomerang Club`, toGo: (n: number) => `${n} more for a reward`,
  reward: 'Reward unlocked! Ask at the counter:', try: ['Something nutty, no dairy', 'Two scoops of mango in a waffle cone', 'What is vegan?', 'I am allergic to peanuts'], nothing: 'Your cart is empty. Pick a flavour.',
  step: (n: number) => `Step ${n} of 3`, rupee: 'rupees',
}
const HI: typeof EN = {
  touchOnly: 'बिना आवाज़ के चलाएँ', tapSub: 'एक बार टैप करें ताकि किओस्क सुन सके। फिर बस कहिए “हे बूमरैंग”।', start: 'बात शुरू करें', micOff: 'माइक बंद', listening: '● सुन रहे हैं',
  sayHey: 'शुरू करने के लिए कहिए “हे बूमरैंग”', tapTalk: 'बोलने के लिए गोले को टैप करें', hearing: 'सुन रही हूँ…', thinking: 'एक पल…',
  flavours: 'आज के फ्लेवर', yourOrder: 'आपका ऑर्डर', total: 'कुल', place: 'ऑर्डर करें', avoiding: 'बचना है', popular: 'सबसे ज़्यादा पसंद', helpBtn: 'स्टाफ को बुलाएँ', helpSent: 'कोई आपकी मदद के लिए आ रहा है।', bigText: 'बड़े अक्षर', normalText: 'सामान्य अक्षर', allMenu: 'सब कुछ', moods: 'आज क्या मूड है?', soldout: 'ख़त्म',
  tip: 'सुझाव: वैफ़ल कोन ₹40 ज़्यादा है और आख़िरी निवाले तक कुरकुरा रहता है।', token: 'आपका टोकन', payCounter: 'काउंटर पर भुगतान करें', callOut: 'तैयार होते ही हम आपका नंबर पुकारेंगे।',
  scan: 'अभी भुगतान के लिए स्कैन करें', scanSub: 'किसी भी UPI ऐप से करें। या काउंटर पर दें, जो आपको ठीक लगे।', wantBill: 'बिल WhatsApp पर चाहिए?', optional: '(ज़रूरी नहीं)', mobile: '10 अंकों का मोबाइल नंबर',
  save: 'सहेजें', done: 'हो गया', savedWa: 'सहेज लिया। आपका बिल WhatsApp पर आएगा।', savedCounter: 'सहेज लिया। काउंटर आपको बिल देगा।', undo: 'वापस', edit: 'बदलें', close: 'बंद', remove: 'हटाएँ', another: 'एक और',
  scoops: 'स्कूप', cup: 'कप', cone: 'शुगर कोन', waffle: 'वैफ़ल कोन', toppings: 'टॉपिंग', visit: (n: number) => `बूमरैंग क्लब में आपकी ${n} वीं विज़िट`, toGo: (n: number) => `इनाम के लिए ${n} और`,
  reward: 'इनाम मिल गया! काउंटर पर बताइए:', try: ['कुछ नटी, बिना दूध', 'दो स्कूप आम वैफ़ल कोन में', 'वीगन क्या है?', 'मुझे मूंगफली से एलर्जी है'], nothing: 'आपकी कार्ट खाली है। कोई फ्लेवर चुनें।',
  step: (n: number) => `चरण ${n} में से 3`, rupee: 'रुपये',
}
const extra: Partial<Record<Lang, typeof EN>> = {}
// Regional strings come from the server, one file per language. Anything missing falls back to English.
export function registerUi(ui: Record<string, Record<string, unknown>> | undefined) {
  for (const [code, strings] of Object.entries(ui ?? {})) {
    const out: Record<string, unknown> = { ...EN }
    for (const [k, v] of Object.entries(strings)) {
      const base = (EN as Record<string, unknown>)[k]
      out[k] = typeof base === 'function' && typeof v === 'string' ? (n: number) => v.replace('{n}', String(n)) : v
    }
    extra[code as Lang] = out as typeof EN
  }
}
export const T = (l: Lang) => (l === 'hi' ? HI : extra[l] ?? EN)
