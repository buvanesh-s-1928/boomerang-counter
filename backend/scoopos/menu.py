"""Sample menu. Allergens must be replaced with the shop's own verified data before real use.

The owner edits the menu in the app. Edits are saved in the database and applied in place by apply(), so every
module that imported FLAVOURS, BY_ID, TOPPINGS or CONTAINERS sees the change without a restart.
"""
import copy
import re
FLAVOURS = [
    dict(id="dark", name="Belgian Dark Chocolate", price=90, color="#4A2A22", vegan=True, allergens=["soy"], tags=["chocolate", "light-sweet"], note="Bitter, silky, dairy-free"),
    dict(id="hazelnut", name="Roasted Hazelnut", price=110, color="#B07B4A", vegan=True, allergens=["tree nuts", "soy"], tags=["nutty", "light-sweet"], note="Slow-roasted, dairy-free"),
    dict(id="kesarpista", name="Kesar Pista", price=100, color="#E3B64B", vegan=False, allergens=["milk", "tree nuts"], tags=["nutty", "classic"], note="Saffron and green pistachio"),
    dict(id="mango", name="Alphonso Mango", price=90, color="#F59E1B", vegan=True, allergens=[], tags=["fruity", "refreshing"], note="Sorbet, just fruit"),
    dict(id="coconut", name="Tender Coconut", price=90, color="#DDE6D5", vegan=False, allergens=["milk", "coconut"], tags=["refreshing"], note="With soft malai pieces"),
    dict(id="strawberry", name="Mahabaleshwar Strawberry", price=80, color="#E8537A", vegan=False, allergens=["milk"], tags=["fruity", "kids"], note="Real berries, hill-grown"),
    dict(id="vanilla", name="Madagascar Vanilla", price=70, color="#EFDDAA", vegan=False, allergens=["milk", "egg"], tags=["classic", "kids"], note="Bean-flecked custard"),
    dict(id="butterscotch", name="Butterscotch Crunch", price=80, color="#D98A2B", vegan=False, allergens=["milk", "tree nuts"], tags=["sweet", "kids"], note="Cashew praline"),
    dict(id="coffee", name="Filter Coffee", price=90, color="#7A5038", vegan=False, allergens=["milk"], tags=["light-sweet"], note="Strong decoction"),
    dict(id="jamun", name="Jamun Sorbet", price=90, color="#6B2A6E", vegan=True, allergens=[], tags=["fruity", "refreshing", "light-sweet"], note="Tart, with black salt"),
    dict(id="peanut", name="Peanut Butter Fudge", price=100, color="#A8672F", vegan=False, allergens=["milk", "peanuts", "soy"], tags=["nutty", "chocolate", "sweet"], note="Fudge ripple"),
    dict(id="almond", name="Sugar-free Almond", price=110, color="#CDA98A", vegan=False, allergens=["milk", "tree nuts"], tags=["nutty", "light-sweet", "sugar-free"], note="No added sugar"),
    dict(id="rose", name="Rose Gulkand", price=90, color="#F08DB1", vegan=False, allergens=["milk"], tags=["classic", "refreshing", "kids"], note="Rose petals and gulkand", signature=True),
    dict(id="brownie", name="Choco Brownie Fudge", price=110, color="#5A3325", vegan=False, allergens=["milk", "egg", "gluten", "soy"], tags=["chocolate", "sweet", "kids"], note="Warm brownie chunks"),
    dict(id="cookies", name="Cookies and Cream", price=100, color="#B8B2AA", vegan=False, allergens=["milk", "gluten", "soy"], tags=["chocolate", "kids", "classic"], note="Crushed chocolate cookies"),
    dict(id="mint", name="Mint Choc Chip", price=90, color="#8FD6B4", vegan=False, allergens=["milk", "soy"], tags=["chocolate", "refreshing"], note="Cool mint, dark chips"),
    dict(id="blackcurrant", name="Black Currant", price=80, color="#7B3F86", vegan=False, allergens=["milk"], tags=["fruity", "kids"], note="Tangy purple berries"),
    dict(id="litchi", name="Litchi Sorbet", price=90, color="#F4C7C3", vegan=True, allergens=[], tags=["fruity", "refreshing", "light-sweet"], note="Dairy-free, floral", signature=True),
    dict(id="saltedcaramel", name="Salted Caramel", price=100, color="#C98A3E", vegan=False, allergens=["milk"], tags=["sweet", "classic"], note="Sea-salt swirl"),
    dict(id="chikoo", name="Chikoo", price=80, color="#C9A27A", vegan=False, allergens=["milk"], tags=["fruity", "classic"], note="Sapota, soft and honeyed"),
    dict(id="fig", name="Fig and Honey", price=120, color="#A36A6E", vegan=False, allergens=["milk", "tree nuts"], tags=["nutty", "light-sweet"], note="Anjeer, honey, walnuts", signature=True),
    dict(id="paan", name="Paan Delight", price=100, color="#6FA96B", vegan=False, allergens=["milk", "tree nuts"], tags=["classic"], note="Betel leaf, gulkand, fennel", signature=True),
    dict(id="chai", name="Masala Chai", price=90, color="#B98B5E", vegan=False, allergens=["milk"], tags=["light-sweet", "classic"], note="Cardamom and ginger"),
    dict(id="unicorn", name="Rainbow Unicorn", price=100, color="#C7A6FF", vegan=False, allergens=["milk", "gluten"], tags=["kids", "sweet"], note="Candy swirl, sprinkles inside", signature=True),
    dict(id="bubblegum", name="Bubble Gum Pop", price=90, color="#FF8FD0", vegan=False, allergens=["milk"], tags=["kids", "sweet"], note="Pink and playful"),
    dict(id="guava", name="Pink Guava Sorbet", price=90, color="#F27C8B", vegan=True, allergens=[], tags=["fruity", "refreshing"], note="Dairy-free, with a pinch of chilli"),
    dict(id="walnut", name="Walnut Fudge", price=110, color="#8A6A4F", vegan=False, allergens=["milk", "tree nuts", "soy"], tags=["nutty", "chocolate"], note="Fudge and crunchy walnut"),
    dict(id="oatmilk", name="Oat Milk Vanilla", price=110, color="#EAD9A6", vegan=True, allergens=[], tags=["classic", "light-sweet"], note="Plant-based, gluten-free base"),
]
CONTAINERS = {
    "cup": dict(name="Cup", price=0, allergens=[]),
    "cone": dict(name="Sugar cone", price=10, allergens=["gluten"]),
    "waffle": dict(name="Waffle cone", price=40, allergens=["gluten", "soy"]),
    "choco": dict(name="Chocolate-dipped cone", price=60, allergens=["gluten", "milk", "soy"]),
    "kidscup": dict(name="Kids cup with spoon toy", price=20, allergens=[]),
}
NAMES_HI = {'dark': 'बेल्जियन डार्क चॉकलेट', 'hazelnut': 'भुना हेज़लनट', 'kesarpista': 'केसर पिस्ता', 'mango': 'अल्फांसो आम', 'coconut': 'टेंडर कोकोनट', 'strawberry': 'स्ट्रॉबेरी', 'vanilla': 'वनीला', 'butterscotch': 'बटरस्कॉच क्रंच', 'coffee': 'फ़िल्टर कॉफ़ी', 'jamun': 'जामुन सॉर्बे', 'peanut': 'पीनट बटर फ़ज', 'almond': 'शुगर-फ़्री बादाम'}
NAMES_HI.update({'rose': 'रोज़ गुलकंद', 'brownie': 'चॉको ब्राउनी फ़ज', 'cookies': 'कुकीज़ एंड क्रीम', 'mint': 'मिंट चॉको चिप', 'blackcurrant': 'ब्लैक करंट', 'litchi': 'लीची सॉर्बे', 'saltedcaramel': 'सॉल्टेड कैरेमल', 'chikoo': 'चीकू', 'fig': 'अंजीर और शहद', 'paan': 'पान डिलाइट', 'chai': 'मसाला चाय', 'unicorn': 'रेनबो यूनिकॉर्न', 'bubblegum': 'बबल गम पॉप', 'guava': 'पिंक अमरूद सॉर्बे', 'walnut': 'अखरोट फ़ज', 'oatmilk': 'ओट मिल्क वनीला'})
TOPPINGS = {
    "sprinkles": dict(name="Rainbow sprinkles", name_hi="रेनबो स्प्रिंकल्स", price=15, allergens=[], aliases=["sprinkles", "sprinkle"]),
    "fudge": dict(name="Hot fudge", name_hi="हॉट फ़ज", price=25, allergens=["milk", "soy"], aliases=["hot fudge", "fudge sauce", "fudge"]),
    "caramel": dict(name="Salted caramel", name_hi="कैरेमल", price=20, allergens=["milk"], aliases=["caramel"]),
    "crushed": dict(name="Crushed nuts", name_hi="क्रश्ड नट्स", price=20, allergens=["tree nuts"], aliases=["crushed nuts", "nut topping"]),
    "chips": dict(name="Chocolate chips", name_hi="चॉकलेट चिप्स", price=20, allergens=["milk", "soy"], aliases=["chocolate chips", "choco chips"]),
    "gems": dict(name="Colour gems", name_hi="कलर जेम्स", price=20, allergens=["soy"], aliases=["gems", "colour gems", "color gems"]),
    "cherry": dict(name="Cherry on top", name_hi="चेरी", price=10, allergens=[], aliases=["cherry", "cherries"]),
    "marshmallow": dict(name="Marshmallows", name_hi="मार्शमैलो", price=20, allergens=[], aliases=["marshmallow", "marshmallows"]),
    "honey": dict(name="Honey drizzle", name_hi="शहद", price=15, allergens=[], aliases=["honey"]),
    "brownie_bits": dict(name="Brownie bits", name_hi="ब्राउनी बिट्स", price=30, allergens=["milk", "egg", "gluten", "soy"], aliases=["brownie bits", "brownie pieces"]),
    "oreo": dict(name="Cookie crumble", name_hi="कुकी क्रम्ब", price=25, allergens=["gluten", "soy"], aliases=["cookie crumble", "cookie crumbs", "oreo crumble"]),
    "peanutcrunch": dict(name="Peanut crunch", name_hi="पीनट क्रंच", price=20, allergens=["peanuts"], aliases=["peanut crunch"]),
    "rose_e": dict(kind="essence", name="Rose essence", name_hi="रोज़ एसेंस", price=15, allergens=[], aliases=["rose essence", "rose syrup"]),
    "kesar_e": dict(kind="essence", name="Kesar essence", name_hi="केसर एसेंस", price=20, allergens=[], aliases=["kesar essence", "saffron essence", "saffron syrup"]),
    "mint_e": dict(kind="essence", name="Mint essence", name_hi="मिंट एसेंस", price=15, allergens=[], aliases=["mint essence", "mint syrup"]),
    "vanilla_e": dict(kind="essence", name="Vanilla essence", name_hi="वनीला एसेंस", price=15, allergens=[], aliases=["vanilla essence", "vanilla syrup"]),
    "coffee_e": dict(kind="essence", name="Coffee essence", name_hi="कॉफ़ी एसेंस", price=15, allergens=[], aliases=["coffee essence", "coffee syrup"]),
    "paan_e": dict(kind="essence", name="Paan essence", name_hi="पान एसेंस", price=15, allergens=[], aliases=["paan essence", "paan syrup"]),
}
BY_ID = {f["id"]: f for f in FLAVOURS}
ALIASES = {
    "dark": ["belgian dark", "dark chocolate", "belgian", "dark choc", "bitter chocolate"], "hazelnut": ["hazelnut", "hazel nut", "nutella"],
    "kesarpista": ["kesar pista", "kesar", "pista", "pistachio", "saffron"], "mango": ["mango", "mangoes", "alphonso", "aam"],
    "coconut": ["tender coconut", "coconut", "nariyal", "elaneer"], "strawberry": ["strawberry", "strawberries", "strawberri", "strawbs"],
    "vanilla": ["vanilla", "vanila", "vanilaa", "plain", "white one"],
    "butterscotch": ["butterscotch", "butter scotch", "butter school"], "coffee": ["filter coffee", "coffee", "kaapi", "mocha"],
    "jamun": ["jamun", "jaman", "black plum", "java plum"], "peanut": ["peanut butter fudge", "peanut butter", "peanut"], "almond": ["almond", "badam"],
    "rose": ["rose", "gulkand", "rose petal"], "brownie": ["brownie", "choco brownie", "brownies"],
    "cookies": ["cookies and cream", "cookies n cream", "cookies", "cookie", "oreo", "biscuit", "biscuits"], "mint": ["mint choc chip", "mint chocolate", "mint", "pudina", "choc chip"],
    "blackcurrant": ["black currant", "blackcurrant", "black current"], "litchi": ["litchi", "lychee", "leechi"], "saltedcaramel": ["salted caramel", "salty caramel"],
    "chikoo": ["chikoo", "chiku", "sapota", "sapodilla"], "fig": ["fig and honey", "fig", "anjeer", "figs"], "paan": ["paan", "pan", "betel"],
    "chai": ["masala chai", "chai", "tea"], "unicorn": ["unicorn", "rainbow"], "bubblegum": ["bubble gum", "bubblegum", "pink one"],
    "guava": ["guava", "pink guava", "peru", "amrud"], "walnut": ["walnut", "akhrot"], "oatmilk": ["oat milk", "oat", "oats"],
}


# Smart clusters: the kiosk groups the menu by what a customer is in the mood for, instead of one long list.
CLUSTERS = [
    ("trending", "Trending now", "🔥"), ("signature", "Only at Boomerang", "✨"), ("kids", "Kids' favourites", "🧸"),
    ("chocolate", "Chocolate lovers", "🍫"), ("fruity", "Fruity and fresh", "🍓"), ("nutty", "Nutty and rich", "🥜"),
    ("classic", "Creamy classics", "🍦"), ("light", "Light on sugar", "🌿"), ("dairyfree", "Dairy-free", "🌱"),
]


def clusters(popular=(), soldout=()) -> list[dict]:
    """Flavours grouped by mood. A flavour can sit in several groups. Trending comes only from real orders."""
    live = [f for f in FLAVOURS if f["id"] not in soldout]
    rules = {
        "trending": lambda f: f["id"] in popular, "signature": lambda f: f.get("signature"),
        "kids": lambda f: "kids" in f["tags"], "chocolate": lambda f: "chocolate" in f["tags"],
        "fruity": lambda f: {"fruity", "refreshing"} & set(f["tags"]), "nutty": lambda f: "nutty" in f["tags"],
        "classic": lambda f: "classic" in f["tags"], "light": lambda f: {"light-sweet", "sugar-free"} & set(f["tags"]),
        "dairyfree": lambda f: "milk" not in f["allergens"] and f.get("vegan"),
    }
    out = []
    for cid, title, emoji in CLUSTERS:
        ids = [f["id"] for f in live if rules[cid](f)]
        if cid == "trending":
            ids = [i for i in popular if i in ids]
        if ids:
            out.append(dict(id=cid, title=title, emoji=emoji, ids=ids))
    return out


def item_price(item: dict) -> int:
    tops = sum(TOPPINGS[t]["price"] for t in item.get("toppings", []))
    return sum(BY_ID[f]["price"] for f in item["flavours"]) + CONTAINERS[item["container"]]["price"] + tops


def item_label(item: dict) -> str:
    names = list(dict.fromkeys(BY_ID[f]["name"] for f in item["flavours"]))
    size = {1: "single", 2: "double", 3: "triple"}[len(item["flavours"])]
    tops = "".join(f" + {TOPPINGS[t]['name'].lower()}" for t in item.get("toppings", []))
    return f"{' + '.join(names)}, {size}, {CONTAINERS[item['container']]['name'].lower()}{tops}"


# ---- owner edits ----------------------------------------------------------------------------------------------
ALLERGENS = ["milk", "tree nuts", "peanuts", "gluten", "egg", "soy", "coconut"]   # the only allergens the voice can reason about
TAGS = ["chocolate", "nutty", "fruity", "refreshing", "kids", "light-sweet", "sugar-free", "classic", "sweet"]
_DEFAULT = copy.deepcopy(dict(flavours=FLAVOURS, toppings=TOPPINGS, containers=CONTAINERS, aliases=ALIASES, names_hi=NAMES_HI))
ARCHIVED: set[str] = set()


def default_ids() -> set[str]:
    return {f["id"] for f in _DEFAULT["flavours"]}


def _swap(target, new):
    if isinstance(target, list):
        target[:] = new
    else:
        target.clear()
        target.update(new)


def slug(name: str, taken) -> str:
    base = re.sub(r"[^a-z0-9]+", "", name.lower())[:20] or "flavour"
    out, n = base, 2
    while out in taken:
        out, n = f"{base}{n}", n + 1
    return out


def clean_flavour(raw: dict) -> dict:
    """One flavour, checked. Raises ValueError with a plain message."""
    name = str(raw.get("name", "")).strip()
    if not 2 <= len(name) <= 40:
        raise ValueError("Give the flavour a name of 2 to 40 characters")
    try:
        price = int(raw.get("price"))
    except (TypeError, ValueError):
        raise ValueError(f"{name}: price must be a whole number of rupees") from None
    if not 1 <= price <= 2000:
        raise ValueError(f"{name}: price must be between 1 and 2000 rupees")
    color = str(raw.get("color", "#cccccc"))
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
        raise ValueError(f"{name}: colour must look like #A1B2C3")
    allergens = list(dict.fromkeys(raw.get("allergens", [])))
    if not set(allergens) <= set(ALLERGENS):
        raise ValueError(f"{name}: allergen must be one of {', '.join(ALLERGENS)}")
    tags = [t for t in dict.fromkeys(raw.get("tags", [])) if t in TAGS]
    aliases = [a.strip().lower() for a in raw.get("aliases", []) if a.strip()][:6]
    vegan = bool(raw.get("vegan"))
    if vegan and {"milk", "egg"} & set(allergens):
        raise ValueError(f"{name}: a vegan flavour cannot contain milk or egg")
    per100 = int(raw.get("per100g") or 0)
    if not 0 <= per100 <= 3000:
        raise ValueError(f"{name}: price per 100 g must be 0 to 3000 rupees (0 uses the shop rate)")
    return dict(id=raw.get("id") or "", name=name, price=price, signature=bool(raw.get("signature")), per100g=per100, color=color, vegan=vegan, allergens=allergens, tags=tags,
                note=str(raw.get("note", "")).strip()[:60], aliases=aliases, active=bool(raw.get("active", True)))


def weight_price(flavours: list[str], grams: int, shop_per100: int) -> int:
    """Price of a tub sold by weight. A mix is charged at its dearest flavour's rate, never below the shop rate."""
    rates = [BY_ID[f].get("per100g") or shop_per100 for f in flavours]
    return max(1, int(max(rates) * grams / 100 + 0.5))


def clean(raw: dict) -> dict:
    """The full set of owner edits, checked. Unknown flavours, toppings and containers are rejected, never invented."""
    flavours, seen = [], set()
    for f in raw.get("flavours", []):
        c = clean_flavour(f)
        if not c["id"]:
            c["id"] = slug(c["name"], seen | default_ids())
        if c["id"] in seen or not re.fullmatch(r"[a-z0-9]{1,24}", c["id"]):
            raise ValueError("Two flavours share an id")
        seen.add(c["id"])
        flavours.append(c)
    if not any(f["active"] for f in flavours):
        raise ValueError("Keep at least one flavour on the menu")
    missing = default_ids() - seen
    if missing:   # a flavour that was ever on the menu stays in the list (hidden), so old bills keep their names
        raise ValueError("A flavour was dropped from the list. Hide it instead.")
    names = [f["name"].lower() for f in flavours if f["active"]]
    if len(names) != len(set(names)):
        raise ValueError("Two flavours have the same name")
    out = dict(flavours=flavours, toppings={}, containers={})
    for key, base in (("toppings", _DEFAULT["toppings"]), ("containers", _DEFAULT["containers"])):
        for k, v in raw.get(key, {}).items():
            if k not in base:
                raise ValueError(f"Unknown {key[:-1]}: {k}")
            price = int(v.get("price", base[k]["price"]))
            nm = str(v.get("name", base[k]["name"])).strip()
            if not 0 <= price <= 500 or not 2 <= len(nm) <= 30:
                raise ValueError(f"{nm or k}: price 0 to 500 rupees and a short name, please")
            out[key][k] = dict(price=price, name=nm)
    return out


def apply(custom: dict | None) -> tuple[set[str], set[str]]:
    """Reset to the built-in menu, then lay the owner's edits on top. Returns the ids of built-in flavours and toppings
    that were renamed, so their Hindi and regional names (which would now be wrong) can be dropped."""
    d = copy.deepcopy(_DEFAULT)
    BY_ALL.clear()
    renamed: set[str] = set()
    renamed_t: set[str] = set()
    flavours, aliases, archived = [], {}, set()
    if custom:
        base = {f["id"]: f for f in d["flavours"]}
        for f in custom["flavours"]:
            if f["id"] in base and f["name"] != base[f["id"]]["name"]:
                renamed.add(f["id"])
            keep = [a for a in (d["aliases"].get(f["id"], []) if f["id"] not in renamed else [])]
            names = [f["name"].lower()] + f.get("aliases", []) + keep
            aliases[f["id"]] = list(dict.fromkeys(names))
            row = {k: f.get(k, False if k == "signature" else 0 if k == "per100g" else None) for k in ("id", "name", "price", "color", "vegan", "allergens", "tags", "note", "signature", "per100g")}
            (flavours if f["active"] else []).append(row)
            if not f["active"]:
                archived.add(f["id"])
            BY_ALL[f["id"]] = row
        for key in ("toppings", "containers"):
            for k, v in custom.get(key, {}).items():
                d[key][k].update(v)
                if key == "toppings" and v["name"] != _DEFAULT["toppings"][k]["name"]:
                    renamed_t.add(k)
    else:
        flavours, aliases = d["flavours"], d["aliases"]
        for f in flavours:
            BY_ALL[f["id"]] = f
    for fid in renamed:
        d["names_hi"].pop(fid, None)
    ARCHIVED.clear()
    ARCHIVED.update(archived)
    _swap(FLAVOURS, flavours)
    _swap(TOPPINGS, d["toppings"])
    _swap(CONTAINERS, d["containers"])
    _swap(ALIASES, {k: v for k, v in aliases.items() if k not in archived})
    _swap(NAMES_HI, d["names_hi"])
    _swap(BY_ID, dict(BY_ALL))
    return renamed, renamed_t


BY_ALL: dict = {}


def editable(custom: dict | None) -> dict:
    """What the editor screen shows: the saved edits, or the built-in menu if nothing was edited yet."""
    if custom:
        return custom
    return dict(flavours=[{**f, "aliases": [], "active": True, "signature": f.get("signature", False), "per100g": 0} for f in _DEFAULT["flavours"]],
                toppings={k: dict(name=v["name"], price=v["price"]) for k, v in _DEFAULT["toppings"].items()},
                containers={k: dict(name=v["name"], price=v["price"]) for k, v in _DEFAULT["containers"].items()})


def allergen_rows() -> list[dict]:
    """Everything a customer could be served, with the allergens we currently claim for it. Signed off item by item."""
    rows = [dict(kind="flavour", id=f["id"], name=f["name"], allergens=sorted(f["allergens"]), vegan=bool(f.get("vegan"))) for f in FLAVOURS]
    rows += [dict(kind="topping", id=k, name=v["name"], allergens=sorted(v["allergens"]), vegan=None) for k, v in TOPPINGS.items()]
    rows += [dict(kind="container", id=k, name=v["name"], allergens=sorted(v["allergens"]), vegan=None) for k, v in CONTAINERS.items()]
    for r in rows:
        r["sig"] = "|".join(r["allergens"]) + f"#{r['vegan']}"   # any change to the claim makes the old sign-off void
    return rows
