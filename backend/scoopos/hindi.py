"""Turns Hindi (Devanagari, Urdu script or Hinglish) speech into the plain English keywords the order logic understands.

Speech models write Hindi in different scripts, so every common word is listed in each of them.
Only words that matter to an order are mapped; everything else is ignored.
"""
import re
import unicodedata

NEG = "__neg__"
# (pattern, english). Longer phrases first. Patterns are matched on whole text with no \b for Indic scripts.
RULES: list[tuple[str, str]] = [
    (r"बूमरैंग|बूमरेंग|बुमरैंग|बूमेरंग|बूमरैन्ग|बूमरेन्ग|बमरैंग|بومرنگ|بمریکھ|boomerang", "boomerang"), (r"\bहे\b|\bहेय\b|\bہے\b|\bhey\b", "hey"),
    # --- language switching
    (r"अंग्रेज़ी|अंग्रेजी|इंग्लिश|انگریزی|انگلش|angrezi|english", "english"),
    (r"हिंदी|हिन्दी|ہندی|hindi", "hindi"), (r"तमिल|तमिळ|tamil", "tamil"), (r"तेलुगु|तेलगू|telugu", "telugu"), (r"कन्नड़|कन्नड|kannada", "kannada"), (r"मलयालम|malayalam", "malayalam"),
    # --- flavours
    # --- newer flavours and add-ons (essences and compound names first)
    (r"(?:गुलकंद|रोज़|रोज|गुलाब)\s*(?:एसेंस|एसेन्स|सिरप|essence|syrup)", "rose essence"), (r"(?:केसर|kesar)\s*(?:एसेंस|एसेन्स|सिरप|essence|syrup)", "kesar essence"), (r"(?:मिंट|पुदीना)\s*(?:एसेंस|एसेन्स|सिरप|essence|syrup)", "mint essence"),
    (r"(?:वनीला|वैनिला)\s*(?:एसेंस|एसेन्स|सिरप|essence|syrup)", "vanilla essence"), (r"(?:कॉफ़ी|कॉफी)\s*(?:एसेंस|एसेन्स|सिरप|essence|syrup)", "coffee essence"), (r"(?:पान)\s*(?:एसेंस|एसेन्स|सिरप|essence|syrup)", "paan essence"),
    (r"ब्राउनी बिट्स|ब्राउनी के टुकड़े|brownie bits", "brownie bits"), (r"कुकी क्रम्ब|कुकी क्रंबल|cookie crumble", "cookie crumble"), (r"पीनट क्रंच", "peanut crunch"),
    (r"चॉकलेट चिप्स|चॉको चिप्स|चोको चिप्स|choco chips|chocolate chips", "choco chips"), (r"ओट्? मिल्क|oat milk", "oat milk"),
    (r"सॉल्टेड कैरेमल|सॉल्टेड कैरामल|salted caramel", "salted caramel"), (r"ब्लैक ?करंट|black currant", "black currant"), (r"बबल ?गम|bubble gum", "bubble gum"),
    (r"लीची|लिची|litchi|lychee", "litchi"), (r"अमरूद|गुआवा|guava", "guava"), (r"चीकू|सपोटा|chikoo", "chikoo"), (r"अंजीर|anjeer", "fig"),
    (r"पान(?![ीिी])|paan", "paan"), (r"मसाला चाय|चाय|chai", "chai"), (r"अखरोट|वॉलनट|walnut", "walnut"), (r"गुलकंद|रोज़|रोज|गुलाब", "rose"),
    (r"ब्राउनी|brownie", "brownie"), (r"कुकीज़|कुकीज|कुकी|cookies|oreo", "cookies"), (r"मिंट|पुदीना", "mint"), (r"यूनिकॉर्न|unicorn", "unicorn"),
    (r"जेम्स|जेम", "gems"), (r"चेरी|cherry", "cherry"), (r"मार्शमैलो|मार्शमेलो|marshmallow", "marshmallow"), (r"शहद|हनी", "honey"),
    (r"डार्क चॉकलेट|डार्क चोकलेट|ڈارک چاکلیٹ|dark chocolate|belgian", "dark chocolate"),
    (r"टेंडर कोकोनट|टेंडर नारियल|नारियल पानी|कोकोनट|ٹینڈر کوکونٹ|tender coconut", "tender coconut"),
    (r"हेज़लनट|हेजलनट|हैज़लनट|ہیزل نٹ|hazelnut", "hazelnut"),
    (r"केसर|کیسر|kesar", "kesar"), (r"पिस्ता|पिस्टा|پستہ|pista", "pista"),
    (r"आम\b|अल्फांसो|अल्फोंसो|عام|مینگو|मैंगो|aam\b|mango", "mango"),
    (r"स्ट्रॉबेरी|स्ट्रोबेरी|سٹرابیری|strawberry", "strawberry"), (r"वनीला|वैनिला|ونیلا|vanilla", "vanilla"),
    (r"बटरस्कॉच|बटर स्कॉच|بٹر اسکاچ|butterscotch", "butterscotch"), (r"कॉफ़ी|कॉफी|कोफी|کافی|coffee", "coffee"),
    (r"जामुन|جامن|jamun", "jamun"), (r"पीनट बटर|पीनट|پینٹ بٹر|peanut butter|फ़ज|फज", "peanut butter"),
    (r"बादाम|بادام|badam|almond", "almond"),
    (r"चॉकलेट|चोकलेट|चॉकलेटी|چاکلیٹ|چکلیٹ|chocolate|choclate", "chocolate"),
    # --- allergens and diet (before negation)
    (r"एलर्जी|एलर्जिक|अलर्जी|الرجی|علیر جی|allergy|allergic", "allergic"),
    (r"मूंगफली|मूँगफली|مونگ پھلی|مگھپلی|moongfali|peanut", "peanut"),
    (r"दूध|डेयरी|दुग्ध|دودھ|ڈیری|doodh|dairy|milk", "milk"),
    (r"मेवे|मेवा|नट्स|नट|میوے|نٹس|nuts", "nuts"), (r"अंडा|अंडे|انڈا|انڈے|ande|egg", "egg"),
    (r"सोया|سویا|soy", "soy"), (r"ग्लूटेन|گلوٹن|gluten", "gluten"), (r"नारियल|ناریل|coconut", "coconut"),
    (r"वीगन|वेगन|ویگن|vegan", "vegan"),
    # --- toppings
    (r"स्प्रिंकल्स|स्प्रिंकल|اسپرنکلز|sprinkles?", "sprinkles"), (r"हॉट फ़ज|हॉट फज|ہاٹ فج|hot fudge", "hot fudge"),
    (r"कैरेमल|कैरामेल|کیرامل|caramel", "caramel"), (r"क्रश्ड नट्स|crushed nuts", "crushed nuts"),
    # --- containers and sizes
    (r"वैफ़ल|वैफल|वाफल|वफ़ल|वाफ़ल|ویفل|وفل|waffle", "waffle"), (r"कोन|कॉन|کون|cone", "cone"), (r"कप|کپ|cup", "cup"),
    (r"डबल|ڈبل|double", "double"), (r"ट्रिपल|ٹرپل|triple", "triple"), (r"सिंगल|سنگل|single", "single"),
    (r"दो स्कूप|दो स्कूप्स|दो scoop|دو سکوپ|do scoop", "two scoops"), (r"तीन स्कूप|تین سکوپ|teen scoop", "three scoops"),
    (r"एक स्कूप|ایک سکوپ|ek scoop", "one scoop"), (r"स्कूप्स?|سکوپ|scoops?", "scoops"),
    # --- intent
    (r"कन्फर्म|कंफर्म|कन्फ़र्म|کنفرم|confirm|ऑर्डर कर दो|ऑर्डर कर दीजिए|आर्डर कर दो|اردر کر دو|order kar do|चेकआउट", "confirm"),
    (r"बस इतना ही|बस इतना|बस\b|बस्स|بس|bas itna|bas\b|that'?s all", "that's all"),
    (r"फिर से शुरू|दोबारा शुरू|सब हटा|शुरू से|پھر سے شروع|start over", "start over"), (r"कैंसल|रद्द|کینسل|cancel", "cancel"),
    (r"वापस करो|वापस कर दो|पिछला|गलती हो गई|ग़लती|undo|ओह नहीं", "undo"),
    (r"और एक|एक और|एक ज़्यादा|one more|ایک اور", "one more"),
    (r"हटा दो|हटाओ|हटा दीजिए|हटा|निकाल दो|निकालो|ہٹا|hata|remove", "remove"),
    (r"कितना|कितने|कितनी|कीमत|दाम|कुल|کتنا|کتنے|kitna|total|price", "how much"),
    (r"क्या क्या है|क्या-क्या है|कौन कौन से|कौन-कौन से|फ्लेवर|फ़्लेवर|मेनू|मेन्यू|menu|kya kya", "what do you have"),
    (r"सुझाओ|सुझाइए|सुझाव|बताओ कुछ|कुछ अच्छा|कुछ बढ़िया|सरप्राइज़|सरप्राइज|कुछ भी|suggest|recommend|surprise", "recommend"),
    (r"कम मीठा|ज़्यादा मीठा नहीं|ज़्यादा मीठा न हो|कम मीठे|कम मिठास|not too sweet", "not too sweet"),
    (r"फ्रूटी|फलों वाला|फल वाला|फ्रूट|فروٹی|fruity", "fruity"), (r"नटी|मेवे वाला|नट्स वाला|nutty", "nutty"),
    (r"बच्चे|बच्चों|बच्चा|بچے|bachche|kids?", "kids"), (r"ठंडा|ताज़ा|ताजा|cool|refreshing", "refreshing"),
    (r"शुगर फ्री|शुगर-फ्री|चीनी नहीं|diabetic|sugar free", "sugar free"),
    (r"इसमें|इसमे|इस में|اس میں|iske andar|contain", "contain"), (r"सुरक्षित|सेफ़|सेफ|safe", "safe"),
    (r"नमस्ते|नमस्कार|हेलो|हैलो|हाय|ہیلو|namaste|hello|\bhi\b", "hello"),
    # --- yes / no
    (r"हाँ|हां|हा\b|जी हाँ|जी\b|ठीक है|ठीक\b|बिल्कुल|बिलकुल|ज़रूर|जरूर|चलेगा|ہاں|حا\b|جی|haan|theek hai|zaroor|\bha\b|\bji\b", "yes"),
    (r"नहीं चाहिए|नहीं चाहिये|नही चाहिए|नहीं|नही|न\b|بالکل نہیں|نہیں|نہی|nahi chahiye|nahin|nahi", NEG),
    (r"के बिना|बिना|بغیر|bina|ke bina", NEG),
    (r"चाहिए|चाहिये|चाहता हूँ|चाहती हूँ|दीजिए|दे दो|दीजिये|لیجئے|chahiye|please", "please"),
]
COMPILED = [(re.compile(p, re.I), r) for p, r in RULES]
ALLERGEN_WORDS = r"(?:milk|peanut|nuts|egg|soy|gluten|coconut)"
DEVANAGARI = re.compile(r"[ऀ-ॿ؀-ۿ]")


def is_indic(text: str) -> bool:
    return bool(DEVANAGARI.search(text))


def to_english(text: str) -> str:
    t = unicodedata.normalize("NFC", text.lower()).replace("।", " ").replace("؟", " ").replace("?", " ").replace("،", " ")
    for rx, rep in COMPILED:
        t = rx.sub(f" {rep} ", t)
    t = re.sub(r"[^\w\s'\u0900-\u097F\u0600-\u06FF]", " ", t)
    t = re.sub(r"\s+", " ", t).strip()
    # "milk __neg__" and "__neg__ milk" both mean "no milk"
    t = re.sub(rf"\b({ALLERGEN_WORDS})(?: please| yes)? {NEG}", r"no \1", t)
    t = re.sub(rf"{NEG} ({ALLERGEN_WORDS})", r"no \1", t)
    t = t.replace(NEG, "no")
    t = re.sub(r"\bwhat do you have\b.*", "what do you have", t)
    t = re.sub(r"\b(yes) (yes)\b", r"\1", t)
    return t
