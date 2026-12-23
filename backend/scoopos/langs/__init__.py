"""Regional languages. One file per language (ta.py, te.py, ...) that defines INFO. Add a language by adding a file and listing it here.

Everything in these files was drafted by an AI and has NOT been reviewed by a native speaker. Have one read it before launch.
"""
from importlib import import_module

CODES = ["ta", "te", "kn", "ml"]
REGIONAL = {c: import_module(f"{__name__}.{c}").INFO for c in CODES}

# the order matters: longer, more specific words first, so "dark chocolate" is found before "chocolate"
CONCEPTS = ['rose essence', 'kesar essence', 'mint essence', 'vanilla essence', 'coffee essence', 'paan essence', 'brownie bits', 'cookie crumble', 'peanut crunch', 'choco chips', 'oat milk', 'salted caramel', 'black currant', 'bubble gum', 'litchi', 'guava', 'chikoo', 'fig', 'paan', 'chai', 'walnut', 'rose', 'brownie', 'cookies', 'mint', 'unicorn', 'gems', 'cherry', 'marshmallow', 'honey', "dark chocolate", "tender coconut", "hazelnut", "kesar", "pista", "mango", "strawberry", "vanilla", "butterscotch", "coffee", "jamun",
            "peanut butter", "almond", "chocolate", "allergic", "peanut", "milk", "nuts", "egg", "soy", "gluten", "coconut", "vegan",
            "sprinkles", "hot fudge", "caramel", "crushed nuts", "waffle", "cone", "cup", "double", "triple", "single", "two scoops", "three scoops",
            "one scoop", "scoops", "confirm", "that's all", "start over", "cancel", "undo", "one more", "remove", "how much", "what do you have",
            "recommend", "not too sweet", "fruity", "nutty", "kids", "refreshing", "sugar free", "contain", "safe", "hello", "yes", "__neg__",
            "lang_en", "lang_hi", "lang_ta", "lang_te", "lang_kn", "lang_ml"]

import re
import unicodedata

# Unicode block of each script, so a customer who just starts talking in Tamil is answered in Tamil.
SCRIPT = {"ta": "஀-௿", "te": "ఀ-౿", "kn": "ಀ-೿", "ml": "ഀ-ൿ"}
_SCRIPT_RX = {c: re.compile(f"[{r}]") for c, r in SCRIPT.items()}
_WORDS = {"lang_en": "english", "lang_hi": "hindi", "lang_ta": "tamil", "lang_te": "telugu", "lang_kn": "kannada", "lang_ml": "malayalam"}
_NEG = "__neg__"
_ALLERGENS = r"(?:milk|peanut|nuts|egg|soy|gluten|coconut)"
_COMPILED = {c: [(k, re.compile(info["rules"][k], re.I)) for k in CONCEPTS if k in info["rules"]] for c, info in REGIONAL.items()}


def detect(text: str) -> str | None:
    """Which regional language is this written in? None if none of them."""
    counts = {c: len(rx.findall(text)) for c, rx in _SCRIPT_RX.items()}
    best = max(counts, key=counts.get)
    return best if counts[best] else None


def to_english(text: str, code: str) -> str:
    """Turns regional speech into the plain English keywords the order logic understands."""
    t = unicodedata.normalize("NFC", text.lower()).replace("।", " ").replace("?", " ")
    for key, rx in _COMPILED[code]:
        t = rx.sub(f" {_WORDS.get(key, key)} ", t)
    t = re.sub(r"[^\w\s']", " ", t)
    t = re.sub(r"\s+", " ", t).strip()
    t = re.sub(rf"\b({_ALLERGENS})(?: yes)? {_NEG}", r"no \1", t)
    t = re.sub(rf"{_NEG} ({_ALLERGENS})", r"no \1", t)
    t = t.replace(_NEG, "no")
    return re.sub(r"\bwhat do you have\b.*", "what do you have", t)
