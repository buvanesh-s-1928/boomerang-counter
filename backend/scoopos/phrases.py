"""Everything the kiosk says, in each language. Several wordings per line so it never sounds scripted.

Add a language by adding one dictionary here, one in hindi.py-style normaliser, and a voice in speech.py.
Hindi lines were written to be read aloud; have a Hindi speaker review them before launch.
"""

LANGS = {"en": "English", "hi": "हिन्दी"}   # regional languages are added at the bottom from langs/

EN = {
    "hello": ["Hello! Tell me what you're in the mood for.", "Hi there! What are you craving today?", "Welcome to Boomerang! What can I scoop for you?"],
    "greet_morning": ["Good morning! Ice cream for breakfast? I won't tell. What would you like?"],
    "greet_afternoon": ["Good afternoon! Perfect weather for something cold. What are you in the mood for?"],
    "greet_evening": ["Good evening! Treat time. What are you in the mood for?"],
    "greet_night": ["Hello! A late-night scoop is always a good idea. What would you like?"],
    "didnt_catch": ["I didn't catch that. Try a flavour, or say fruity, nutty or chocolatey.", "Sorry, say that once more? You can name a flavour, or say fruity, nutty or chocolatey.", "Hmm, I missed that. Which flavour do you fancy?"],
    "no_data": ["I don't have data for that allergy, so I can't say what's safe. Please ask our staff before ordering."],
    "cleared": ["All cleared. What would you like?"],
    "after_no_cone": ["No problem. That's {total} rupees. Shall I place the order?"],
    "after_no_pick": ["Sure. Something fruity, nutty or chocolatey instead?"],
    "info": ["{name}: {lead}It contains {got}. {staff}"],
    "vegan_lead": ["It's vegan. "],
    "none_listed": ["none of the allergens we list"],
    "staff": ["Please confirm with our staff too, as scoops are shared."],
    "removed": ["Removed. Your total is {total} rupees.", "Done, it's gone. That's {total} rupees now."],
    "removed_empty": ["Removed. Your order is empty now. What would you like instead?"],
    "menu": ["We have {n} flavours for you today. Tell me fruity, nutty or chocolatey and I'll narrow it down."],
    "total": ["Your total is {total} rupees."],
    "none_fit": ["Nothing on today's menu fits that. Please ask our staff what they can do."],
    "try": ["Try {names}.{note} {ask}"],
    "try_note": [" {both} listed without {avoid}. {staff}"],
    "both": ["Both are"], "it_is": ["It is"],
    "ask_double": ["Shall I add them as a double scoop?"], "ask_single": ["Shall I add a scoop?"],
    "refuse_add": ["I haven't added that. It contains {bad}, which you asked to avoid."],
    "refuse_change": ["I haven't changed that. {what} contains {bad}, which you asked to avoid."],
    "added": ["Added. That's {total} rupees. Anything else, or shall I confirm?", "Lovely choice. That's {total} rupees so far. Want anything more, or shall I place it?", "Got it. {total} rupees now. Anything else, or are we done?"],
    "added_short": ["Added. That's {total} rupees.", "Lovely. {total} rupees so far."],
    "changed_short": ["Done. {total} rupees."],
    "offer_cone": ["Added. Would you like it in a fresh waffle cone for 40 rupees?", "Nice. Want that in a fresh waffle cone? It's 40 rupees more.", "Done. Shall I put it in a crisp waffle cone for 40 rupees?"],
    "offer_topping": ["Would you like {top} on top for {price} rupees?", "Shall I finish it with {top}? That's {price} rupees more."],
    "topping_added": ["{top} added. That's {total} rupees. Shall I confirm?", "Lovely, {top} on top. {total} rupees now. Shall I place it?"],
    "topping_refuse": ["I haven't added {top}. It contains {bad}, which you asked to avoid."],
    "no_item": ["Pick a flavour first and I'll set that up."],
    "changed": ["Done. That's {total} rupees. Shall I confirm?"],
    "empty": ["Your cart is empty. Which flavour would you like?"],
    "placed": ["Order {id} is at the counter. {total} rupees. Enjoy!", "All set! Your token is {id}. Please pay {total} rupees at the counter or scan the code. Enjoy!", "Perfect. Order {id}, {total} rupees. Enjoy your ice cream!"],
    "undone": ["Undone. You're at {total} rupees."],
    "nothing_undo": ["There's nothing to undo yet."],
    "lang_set": ["Sure, let's continue in English."],
    "one_more": ["One more, coming up. That's {total} rupees."],
    "scoops": ["Made it {n}. That's {total} rupees."],
    "readback": ["So far you have {items}. That's {total} rupees.", "Your order: {items}. {total} rupees in all."],
    "price_flavour": ["{name} is {price} rupees a scoop.", "A scoop of {name} is {price} rupees."],
    "price_topping": ["{name} is {price} rupees extra."],
    "cheapest": ["Easy on the pocket: {names}. They start at {price} rupees a scoop.", "Our friendliest prices are {names}, from {price} rupees."],
    "premium": ["Our special ones are {names}.", "For something special, try {names}."],
    "swapped": ["Done, {new} instead of {old}. That's {total} rupees.", "Swapped. {new} it is. {total} rupees now."],
    "skip_flavour": ["No problem, I'll leave out {name}. What else would you like?", "Got it, no {name}. Something else?"],
    "topping_none": ["There's no {top} on your order."],
    "multi_added": ["Added {n} to your order. That's {total} rupees. Anything else, or shall I confirm?", "Got all {n}. {total} rupees so far. Shall I place it?"],
    "max_scoops": ["Three scoops is the most I can put in one serving. Shall I add another one?"],
    "container": ["Switched to a {name}. That's {total} rupees."],
    "topping_removed": ["Topping removed. That's {total} rupees."],
    "waffle_tip": ["Tip: a waffle cone is 40 rupees more and stays crisp to the last bite."],
    "unavailable": ["Sorry, that one's finished for today. Want to try {alt}?"],
}

HI = {
    "hello": ["नमस्ते! बताइए, आज क्या खाने का मन है?", "नमस्ते! आज कौन सा फ्लेवर चाहिए?", "बूमरैंग में आपका स्वागत है! क्या लेंगे?"],
    "greet_morning": ["सुप्रभात! सुबह-सुबह आइसक्रीम? बढ़िया! क्या लेंगे?"],
    "greet_afternoon": ["नमस्ते! इस गर्मी में कुछ ठंडा हो जाए। क्या लेंगे?"],
    "greet_evening": ["शुभ संध्या! आइसक्रीम का समय हो गया। क्या लेंगे?"],
    "greet_night": ["नमस्ते! रात में आइसक्रीम का मज़ा ही अलग है। क्या लेंगे?"],
    "didnt_catch": ["माफ़ कीजिए, समझ नहीं आया। कोई फ्लेवर बताइए, या फ्रूटी, नटी या चॉकलेटी बोलिए।", "एक बार फिर बोलेंगे? आप फ्लेवर का नाम बता सकते हैं।", "हम्म, मैं सुन नहीं पाई। कौन सा फ्लेवर पसंद है?"],
    "no_data": ["इस एलर्जी की जानकारी मेरे पास नहीं है, इसलिए मैं नहीं बता सकती कि क्या सुरक्षित है। कृपया ऑर्डर से पहले हमारे स्टाफ से पूछ लें।"],
    "cleared": ["सब साफ़ कर दिया। अब क्या लेंगे?"],
    "after_no_cone": ["ठीक है। कुल {total} रुपये हुए। ऑर्डर कर दूँ?"],
    "after_no_pick": ["ठीक है। कुछ फ्रूटी, नटी या चॉकलेटी बताऊँ?"],
    "info": ["{name}: {lead}इसमें {got} है। {staff}"],
    "vegan_lead": ["यह वीगन है। "],
    "none_listed": ["हमारी सूची का कोई एलर्जन नहीं"],
    "staff": ["कृपया हमारे स्टाफ से भी पूछ लें, क्योंकि स्कूप साझा होते हैं।"],
    "removed": ["हटा दिया। अब कुल {total} रुपये हैं।", "ठीक है, हट गया। अब {total} रुपये हुए।"],
    "removed_empty": ["हटा दिया। आपका ऑर्डर अब खाली है। और क्या लेंगे?"],
    "menu": ["आज हमारे पास आपके लिए {n} फ्लेवर हैं। फ्रूटी, नटी या चॉकलेटी बताइए, मैं चुनने में मदद करूँगी।"],
    "total": ["आपका कुल {total} रुपये हुआ।"],
    "none_fit": ["आज के मेन्यू में ऐसा कुछ नहीं है। कृपया स्टाफ से पूछ लें।"],
    "try": ["{names} आज़माइए।{note} {ask}"],
    "try_note": [" x"],
    "both": ["दोनों"], "it_is": ["यह"],
    "ask_double": ["इन्हें डबल स्कूप में डाल दूँ?"], "ask_single": ["एक स्कूप डाल दूँ?"],
    "refuse_add": ["मैंने इसे नहीं जोड़ा। इसमें {bad} है, जिससे आपको बचना है।"],
    "refuse_change": ["मैंने बदलाव नहीं किया। {what} में {bad} है, जिससे आपको बचना है।"],
    "added": ["जोड़ दिया। कुल {total} रुपये हुए। और कुछ, या ऑर्डर पक्का करूँ?", "बढ़िया चुनाव! अभी तक {total} रुपये हुए। और कुछ लेंगे?", "ठीक है। अब {total} रुपये हैं। और कुछ चाहिए, या बस?"],
    "added_short": ["जोड़ दिया। कुल {total} रुपये।", "बढ़िया! अभी {total} रुपये।"],
    "changed_short": ["हो गया। {total} रुपये।"],
    "offer_cone": ["जोड़ दिया। ताज़ा वैफ़ल कोन में लेंगे? चालीस रुपये ज़्यादा लगेंगे।", "बढ़िया। वैफ़ल कोन में चाहिए? बस चालीस रुपये और।", "ठीक है। कुरकुरे वैफ़ल कोन में डाल दूँ? चालीस रुपये अलग से।"],
    "offer_topping": ["ऊपर से {top} डाल दूँ? {price} रुपये ज़्यादा लगेंगे।", "{top} के साथ पूरा कर दूँ? बस {price} रुपये और।"],
    "topping_added": ["{top} डाल दिया। कुल {total} रुपये। ऑर्डर कर दूँ?", "बहुत बढ़िया, ऊपर से {top}। अब {total} रुपये हुए। ऑर्डर कर दूँ?"],
    "topping_refuse": ["मैंने {top} नहीं जोड़ा। इसमें {bad} है, जिससे आपको बचना है।"],
    "no_item": ["पहले कोई फ्लेवर चुन लीजिए, फिर मैं यह कर दूँगी।"],
    "changed": ["हो गया। कुल {total} रुपये हुए। ऑर्डर पक्का करूँ?"],
    "empty": ["आपकी कार्ट खाली है। कौन सा फ्लेवर चाहिए?"],
    "placed": ["ऑर्डर नंबर {id} काउंटर पर है। {total} रुपये। आनंद लीजिए!", "हो गया! आपका टोकन {id} है। {total} रुपये काउंटर पर दें या कोड स्कैन करें। आनंद लीजिए!", "बिल्कुल सही। ऑर्डर {id}, {total} रुपये। आइसक्रीम का मज़ा लीजिए!"],
    "undone": ["वापस कर दिया। अब {total} रुपये हैं।"],
    "nothing_undo": ["अभी वापस करने के लिए कुछ नहीं है।"],
    "lang_set": ["ठीक है, अब हिन्दी में बात करते हैं।"],
    "one_more": ["एक और जोड़ दिया। कुल {total} रुपये हुए।"],
    "scoops": ["{n} स्कूप कर दिए। कुल {total} रुपये हुए।"],
    "container": ["{name} में बदल दिया। कुल {total} रुपये हुए।"],
    "topping_removed": ["टॉपिंग हटा दी। कुल {total} रुपये हुए।"],
    "waffle_tip": ["सुझाव: वैफ़ल कोन चालीस रुपये ज़्यादा है और आख़िरी निवाले तक कुरकुरा रहता है।"],
    "unavailable": ["माफ़ कीजिए, यह आज ख़त्म हो गया। {alt} आज़माएँगे?"],
}
HI["try_note"] = [" सूची के अनुसार इनमें {avoid} नहीं है। {staff}"]

TABLE = {"en": EN, "hi": HI}
ALLERGEN_HI = {"milk": "दूध", "tree nuts": "मेवे", "peanuts": "मूंगफली", "gluten": "ग्लूटेन", "egg": "अंडा", "soy": "सोया", "coconut": "नारियल"}
CONTAINER_HI = {"cup": "कप", "cone": "शुगर कोन", "waffle": "वैफ़ल कोन", "choco": "चॉकलेट कोन", "kidscup": "किड्स कप"}
CONTAINER_EN = {"cup": "cup", "cone": "sugar cone", "waffle": "waffle cone", "choco": "chocolate-dipped cone", "kidscup": "kids cup"}

# Per-language names used when the concierge speaks, so voice.py needs no language-specific branches.
from .menu import NAMES_HI, TOPPINGS as _TOP
from .langs import REGIONAL

ALLERGEN_L = {"en": {}, "hi": ALLERGEN_HI}
CONTAINER_L = {"en": CONTAINER_EN, "hi": CONTAINER_HI}
FLAVOUR_L = {"hi": NAMES_HI}
TOPPING_L = {"hi": {k: v["name_hi"] for k, v in _TOP.items()}}
JOINER = {"en": " with ", "hi": " और "}
for _c, _i in REGIONAL.items():
    LANGS[_c] = _i["native"]
    TABLE[_c] = _i["phrases"]
    ALLERGEN_L[_c], CONTAINER_L[_c] = _i["allergens"], _i["containers"]
    FLAVOUR_L[_c], TOPPING_L[_c], JOINER[_c] = _i["flavours"], _i["toppings"], _i["joiner"]


# Lines for the richer editing in nlu.py. Machine-drafted: have a native speaker of each language review them before launch.
_MORE = {
    "hi": {
        "readback": ["अब तक आपके ऑर्डर में है: {items}। कुल {total} रुपये।"], "price_flavour": ["{name} एक स्कूप {price} रुपये का है।"],
        "price_topping": ["{name} के {price} रुपये अलग से लगते हैं।"], "cheapest": ["सबसे किफ़ायती: {names}। {price} रुपये प्रति स्कूप से शुरू।"],
        "premium": ["ख़ास फ्लेवर ये हैं: {names}।"], "swapped": ["ठीक है, {old} की जगह {new}। कुल {total} रुपये।"],
        "skip_flavour": ["ठीक है, {name} नहीं डालूँगी। और क्या चाहिए?"], "topping_none": ["आपके ऑर्डर में {top} नहीं है।"],
        "multi_added": ["{n} आइटम जोड़ दिए। कुल {total} रुपये। और कुछ, या ऑर्डर पक्का करूँ?"], "max_scoops": ["एक सर्विंग में तीन से ज़्यादा स्कूप नहीं हो सकते। एक और अलग से जोड़ दूँ?"],
    },
    "ta": {
        "readback": ["இதுவரை உங்கள் ஆர்டரில்: {items}. மொத்தம் {total} ரூபாய்."], "price_flavour": ["{name} ஒரு ஸ்கூப் {price} ரூபாய்."],
        "price_topping": ["{name} கூடுதலாக {price} ரூபாய்."], "cheapest": ["குறைந்த விலையில்: {names}. ஒரு ஸ்கூப் {price} ரூபாயிலிருந்து."],
        "premium": ["சிறப்பானவை: {names}."], "swapped": ["சரி, {old} பதிலாக {new}. மொத்தம் {total} ரூபாய்."],
        "skip_flavour": ["சரி, {name} வேண்டாம். வேறு என்ன வேண்டும்?"], "topping_none": ["உங்கள் ஆர்டரில் {top} இல்லை."],
        "multi_added": ["{n} சேர்த்துவிட்டேன். மொத்தம் {total} ரூபாய். வேறு ஏதாவது, அல்லது உறுதி செய்யவா?"], "max_scoops": ["ஒரு பரிமாறலில் மூன்று ஸ்கூப் வரை மட்டுமே. இன்னொன்று தனியாக சேர்க்கவா?"],
    },
    "te": {
        "readback": ["ఇప్పటివరకు మీ ఆర్డర్‌లో: {items}. మొత్తం {total} రూపాయలు."], "price_flavour": ["{name} ఒక స్కూప్ {price} రూపాయలు."],
        "price_topping": ["{name} అదనంగా {price} రూపాయలు."], "cheapest": ["తక్కువ ధరలో: {names}. స్కూప్ {price} రూపాయల నుండి."],
        "premium": ["ప్రత్యేకమైనవి: {names}."], "swapped": ["సరే, {old} బదులు {new}. మొత్తం {total} రూపాయలు."],
        "skip_flavour": ["సరే, {name} వద్దు. ఇంకేం కావాలి?"], "topping_none": ["మీ ఆర్డర్‌లో {top} లేదు."],
        "multi_added": ["{n} చేర్చాను. మొత్తం {total} రూపాయలు. ఇంకేమైనా, లేదా కన్ఫర్మ్ చేయనా?"], "max_scoops": ["ఒక సర్వింగ్‌లో మూడు స్కూప్‌ల వరకే. ఇంకొకటి వేరుగా చేర్చనా?"],
    },
    "kn": {
        "readback": ["ಇಲ್ಲಿಯವರೆಗೆ ನಿಮ್ಮ ಆರ್ಡರ್‌ನಲ್ಲಿ: {items}. ಒಟ್ಟು {total} ರೂಪಾಯಿ."], "price_flavour": ["{name} ಒಂದು ಸ್ಕೂಪ್ {price} ರೂಪಾಯಿ."],
        "price_topping": ["{name} ಹೆಚ್ಚುವರಿ {price} ರೂಪಾಯಿ."], "cheapest": ["ಕಡಿಮೆ ಬೆಲೆಯಲ್ಲಿ: {names}. ಸ್ಕೂಪ್ {price} ರೂಪಾಯಿಯಿಂದ."],
        "premium": ["ವಿಶೇಷವಾದವು: {names}."], "swapped": ["ಸರಿ, {old} ಬದಲು {new}. ಒಟ್ಟು {total} ರೂಪಾಯಿ."],
        "skip_flavour": ["ಸರಿ, {name} ಬೇಡ. ಇನ್ನೇನು ಬೇಕು?"], "topping_none": ["ನಿಮ್ಮ ಆರ್ಡರ್‌ನಲ್ಲಿ {top} ಇಲ್ಲ."],
        "multi_added": ["{n} ಸೇರಿಸಿದ್ದೇನೆ. ಒಟ್ಟು {total} ರೂಪಾಯಿ. ಇನ್ನೇನಾದರೂ, ಅಥವಾ ಖಚಿತಪಡಿಸಲೇ?"], "max_scoops": ["ಒಂದು ಸರ್ವಿಂಗ್‌ಗೆ ಮೂರು ಸ್ಕೂಪ್ ವರೆಗೆ ಮಾತ್ರ. ಇನ್ನೊಂದನ್ನು ಪ್ರತ್ಯೇಕವಾಗಿ ಸೇರಿಸಲೇ?"],
    },
    "ml": {
        "readback": ["ഇതുവരെ നിങ്ങളുടെ ഓർഡറിൽ: {items}. ആകെ {total} രൂപ."], "price_flavour": ["{name} ഒരു സ്കൂപ്പ് {price} രൂപ."],
        "price_topping": ["{name} അധികം {price} രൂപ."], "cheapest": ["വില കുറഞ്ഞത്: {names}. സ്കൂപ്പ് {price} രൂപ മുതൽ."],
        "premium": ["പ്രത്യേകതയുള്ളത്: {names}."], "swapped": ["ശരി, {old} മാറ്റി {new}. ആകെ {total} രൂപ."],
        "skip_flavour": ["ശരി, {name} വേണ്ട. വേറെ എന്താണ് വേണ്ടത്?"], "topping_none": ["നിങ്ങളുടെ ഓർഡറിൽ {top} ഇല്ല."],
        "multi_added": ["{n} ചേർത്തു. ആകെ {total} രൂപ. വേറെ എന്തെങ്കിലും, അല്ലെങ്കിൽ ഉറപ്പിക്കട്ടെ?"], "max_scoops": ["ഒരു സെർവിംഗിൽ മൂന്ന് സ്കൂപ്പ് വരെ മാത്രം. മറ്റൊന്ന് വേറെ ചേർക്കട്ടെ?"],
    },
}
for _c, _lines in _MORE.items():
    TABLE[_c].update(_lines)


_FL0 = {k: dict(v) for k, v in FLAVOUR_L.items()}
_TL0 = {k: dict(v) for k, v in TOPPING_L.items()}


def sync_names(renamed_flavours=(), renamed_toppings=()):
    """After the owner renames an item, drop its Hindi and regional names. A wrong name read aloud is worse than the English one."""
    for lang in FLAVOUR_L:
        FLAVOUR_L[lang].clear()
        FLAVOUR_L[lang].update({k: v for k, v in _FL0[lang].items() if k not in renamed_flavours})
    for lang in TOPPING_L:
        TOPPING_L[lang].clear()
        TOPPING_L[lang].update({k: v for k, v in _TL0[lang].items() if k not in renamed_toppings})
