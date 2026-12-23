"""Rule-based concierge in English and Hindi. Predictable, free, and needs no cloud model.

Allergy answers come only from menu data. An allergy we have no data for is never guessed.
Hindi (Devanagari, Urdu script or Hinglish) is first turned into English keywords by hindi.py, then handled by the same rules.
"""
import copy
import re
import time

from . import langs as regional
from . import phrases as P
from .hindi import is_indic, to_english
from .nlu import Edits, clean as nlu_clean
from .menu import ALIASES, BY_ID, CONTAINERS, FLAVOURS, NAMES_HI, TOPPINGS, item_label, item_price

_turn = [0]


def pick(options: list[str]) -> str:
    """Rotate through equivalent phrasings so the kiosk never says the same line twice in a row."""
    _turn[0] += 1
    return options[_turn[0] % len(options)]


ALLERGY_WORDS = {
    "milk": ["dairy", "milk", "lactose"],
    "tree nuts": ["nuts", "nut", "hazelnut", "hazelnuts", "almond", "almonds", "cashew", "cashews", "pistachio", "pistachios"],
    "peanuts": ["nuts", "nut", "peanut", "peanuts"], "gluten": ["gluten", "wheat"], "egg": ["egg", "eggs"],
    "soy": ["soy", "soya"], "coconut": ["coconut"],
}
KNOWN = {w for words in ALLERGY_WORDS.values() for w in words}
FREE = r"(?:no|without|avoid|avoiding|non|nothing (?:with|containing|that has|having|made with)|free (?:of|from)|can'?t (?:have|eat)|cannot (?:have|eat)|don'?t (?:want|eat)(?: any)?)"
ALLERGY = r"\b(?:allergy|allergies|allergic|intoleran\w*)\b"
TASTES = {"nutty": ["nutty"], "chocolate": ["chocolate", "chocolatey"], "fruity": ["fruity", "fruit"],
          "refreshing": ["refreshing", "cool", "light"], "kids": ["kid", "kids", "child", "son", "daughter"],
          "light-sweet": ["not too sweet", "less sweet", "not sweet", "not very sweet", "bitter"],
          "sugar-free": ["sugar free", "sugar-free", "diabetic", "no sugar"], "classic": ["classic"]}
TOPPING_ORDER = ["sprinkles", "fudge", "caramel", "crushed"]


def has(text: str, *words: str) -> bool:
    return any(re.search(rf"\b{re.escape(w)}\b", text) for w in words)


def find_flavours(text: str) -> list[str]:
    """Flavours named in the text. The longest name is matched first, so 'mango kulfi' is not also read as 'mango'."""
    hits = []
    pairs = sorted(((n, fid) for fid, names in ALIASES.items() for n in names), key=lambda p: -len(p[0]))
    for n, fid in pairs:
        m = re.search(rf"\b{re.escape(n)}", text)
        if m and not any(h[1] == fid for h in hits):
            hits.append((m.start(), fid))
            text = text[:m.start()] + " " * (m.end() - m.start()) + text[m.end():]
    return [fid for _, fid in sorted(hits)]


def find_toppings(text: str) -> tuple[list[str], str]:
    """Toppings named in the text, and the text with them removed (so 'hot fudge' is not read as the fudge flavour)."""
    found = []
    flavour_spans = [(m.start(), m.end()) for names in ALIASES.values() for n in names if len(n.split()) > 1 for m in re.finditer(rf"\b{re.escape(n)}", text)]
    for tid, t in TOPPINGS.items():
        for a in t["aliases"]:
            m = re.search(rf"\b{re.escape(a)}\b", text)
            if m and any(f0 <= m.start() and m.end() <= f1 for f0, f1 in flavour_spans):
                continue   # 'salted caramel' is a flavour, not the caramel topping
            if m:
                found.append(tid)
                text = re.sub(rf"\b{re.escape(a)}\b", " ", text)
    return found, re.sub(r"\s+", " ", text).strip()


def find_avoid(text: str) -> tuple[set[str], bool]:
    """Allergens to avoid, plus whether an allergy was named that we hold no data for."""
    avoid: set[str] = set()
    if has(text, "vegan"):
        avoid |= {"milk", "egg"}
    text = re.sub(r"\bnot allergic to [\w ]+", "", text)
    allergic = bool(re.search(ALLERGY, text))
    for allergen, words in ALLERGY_WORDS.items():
        for w in words:
            if re.search(rf"\b{FREE}\s+(?:any\s+)?{w}\b|\b{w}[- ]?free\b", text) or (allergic and has(text, w)):
                avoid.add(allergen)
    unknown = allergic and not avoid
    # "allergic to milk and sesame": one unknown part makes the whole answer unsafe.
    m = re.search(r"\b(?:allergic|intolerant) to ([\w ,']+)", text)
    if m and any(not (set(part.split()) & KNOWN) for part in re.split(r",| and | or ", m[1]) if part.strip()):
        unknown = True
    return avoid, unknown


class Session:
    def __init__(self, lang: str = "en") -> None:
        self.cart: list[dict] = []
        self.avoid: set[str] = set()
        self.suggested: list[str] = []
        self.pending: str | None = None   # recommend | cone | topping
        self.offered = False
        self.upsold = False
        self.lang = lang
        self.history: list[list[dict]] = []
        self.topping_asked = False
        self.top_offer: str | None = None
        self.dislikes: set[str] = set()   # flavours the customer said they don't want
        self.want: dict = {}              # container and scoops said before a flavour was chosen

    def conflicts(self, flavours: list[str], container: str = "cup", toppings: list[str] = ()) -> set[str]:
        found = set(CONTAINERS[container]["allergens"])
        for f in flavours:
            found |= set(BY_ID[f]["allergens"])
        for t in toppings:
            found |= set(TOPPINGS[t]["allergens"])
        return found & self.avoid

    def item_conflicts(self, item: dict) -> set[str]:
        return self.conflicts(item["flavours"], item["container"], item.get("toppings", []))

    def view(self) -> dict:
        items = [{**i, "toppings": i.get("toppings", []), "label": item_label(i), "price": item_price(i)} for i in self.cart]
        return {"items": items, "total": sum(i["price"] for i in items), "avoid": sorted(self.avoid), "lang": self.lang, "can_undo": bool(self.history)}

    def snap(self) -> None:
        self.history.append(copy.deepcopy(self.cart))
        del self.history[:-10]


class Concierge:
    def __init__(self, place_order, freshness, soldout=lambda: set(), clock=time.time) -> None:
        self.place_order, self.freshness, self.soldout, self.clock = place_order, freshness, soldout, clock
        self.session = Session()
        self.edits = Edits(self, find_flavours, find_toppings)

    def safe_flavours(self) -> list[dict]:
        s, out = self.session, self.soldout()
        return [f for f in FLAVOURS if not s.conflicts([f["id"]]) and f["id"] not in out and f["id"] not in s.dislikes]

    def reset(self) -> None:
        self.session = Session(self.session.lang)

    # --- language helpers
    def t(self, key: str, **kw) -> str:
        table = P.TABLE[self.session.lang]
        return pick(table.get(key) or P.EN[key]).format(**kw)

    def nm(self, fid: str) -> str:
        return P.FLAVOUR_L.get(self.session.lang, {}).get(fid) or BY_ID[fid]["name"]

    def cn(self, cid: str) -> str:
        return P.CONTAINER_L.get(self.session.lang, {}).get(cid) or CONTAINERS[cid]["name"].lower()

    def tn(self, tid: str) -> str:
        return P.TOPPING_L.get(self.session.lang, {}).get(tid) or TOPPINGS[tid]["name"]

    def bad(self, found) -> str:
        names = P.ALLERGEN_L.get(self.session.lang, {})
        return ", ".join(names.get(a, a) for a in sorted(found))

    def greeting(self, lang: str | None = None) -> str:
        if lang in P.LANGS:
            self.session.lang = lang
        h = time.localtime(self.clock()).tm_hour
        key = "greet_morning" if 5 <= h < 12 else "greet_afternoon" if 12 <= h < 17 else "greet_evening" if 17 <= h < 22 else "greet_night"
        return self.t(key)

    # --- main entry
    def handle(self, raw: str, lang: str | None = None) -> dict:
        s = self.session
        if lang in P.LANGS:
            s.lang = lang
        text = raw.lower().replace("’", "'").strip()
        script = regional.detect(text)
        if script:
            s.lang = script
        elif is_indic(text):
            s.lang = "hi"
        if s.lang in regional.REGIONAL:
            text = regional.to_english(text, s.lang)
        elif s.lang == "hi" or is_indic(text):
            text = to_english(text)
        text = re.sub(r"^(hey|hi|ok|okay) (?:scoop|boomerang)\b[, ]*", "", text)
        text = re.sub(r"\s+", " ", text).rstrip(".!")
        text = nlu_clean(text)
        tools: list[str] = []
        reply, cards, order = self._reply(text, tools)
        return {"heard": raw, "reply": reply, "cards": cards, "tools": tools, "cart": self.session.view(), "order": order, "lang": self.session.lang}

    def result(self, reply: str, order=None) -> dict:
        return {"heard": "", "reply": reply, "cards": [], "tools": [], "cart": self.session.view(), "order": order, "lang": self.session.lang}

    def _reply(self, text: str, tools: list[str]):
        s = self.session
        words = text.split()
        sw = re.search(r"\b(english|hindi|tamil|telugu|kannada|malayalam)\b", text)
        if sw and len(words) <= 6 and not find_flavours(text):
            s.lang = {"english": "en", "hindi": "hi", "tamil": "ta", "telugu": "te", "kannada": "kn", "malayalam": "ml"}[sw[1]]
            return self.t("lang_set"), [], None
        avoid, unknown = find_avoid(text)
        s.avoid |= avoid
        if unknown:
            tools.append("check_allergens")
            s.pending = None
            return self.t("no_data"), [], None

        text = self.edits.strip_negated(text)
        done = self.edits.run(text, tools)
        if done:
            return done
        if has(text, "start over", "clear", "cancel everything", "cancel order", "cancel my order"):
            self.reset()
            return self.t("cleared"), [], None
        if has(text, "undo", "oops", "go back") and len(words) <= 4:
            return self._undo()
        if re.sub(r"[,]", "", text) in {"no", "no thanks", "no thank you", "nope"} and s.pending:
            was, s.pending = s.pending, None
            if was in ("cone", "topping"):
                return self.t("after_no_cone", total=s.view()["total"]), [], None
            return self.t("after_no_pick"), [], None
        tops, text_nt = find_toppings(text)
        flavours = [f for f in find_flavours(text_nt)]
        yes = has(text, "yes", "yeah", "sure", "please do", "add it", "add both", "ok", "okay", "sounds good")

        if s.pending == "topping" and yes and not flavours and s.cart:
            return self._topping(s.top_offer, len(s.cart) - 1, tools)
        if (has(text, "confirm", "place the order", "place order", "that's all", "that is all", "checkout")
                or (has(text, "yes", "yeah", "done", "sure", "ok", "okay") and not s.pending and s.cart and not flavours and not tops)):
            return self._confirm(tools)

        if flavours and (has(text, "contain", "contains", "is there", "safe", "allergens", "vegan") or text.startswith(("is ", "does ", "are ", "what "))):
            tools.append("check_allergens")
            f = BY_ID[flavours[0]]
            got = self.bad(f["allergens"]) or self.t("none_listed")
            lead = self.t("vegan_lead") if f["vegan"] else ""
            return self.t("info", name=self.nm(f["id"]), lead=lead, got=got, staff=self.t("staff")), [f["id"]], None
        if has(text, "temperature", "fresh", "cold", "how cold"):
            tools.append("check_freshness")
            return self.freshness(s.lang), [], None
        if has(text, "one more", "another") and s.cart and not flavours:
            return self.duplicate(len(s.cart) - 1)["reply"], [], None
        if has(text, "remove", "take off") and s.cart:
            s.snap()
            s.cart = [i for i in s.cart if not set(flavours) & set(i["flavours"])] if flavours else s.cart[:-1]
            s.pending = None
            return self.t("removed" if s.cart else "removed_empty", total=s.view()["total"]), [], None

        container = ("choco" if re.search(r"\b(?:choco|chocolate)[- ](?:dipped )?cone\b", text) else "waffle" if has(text, "waffle")
                     else "kidscup" if re.search(r"\bkids?[- ]cup\b", text) else "cone" if has(text, "cone") else "cup" if has(text, "cup") else None)
        scoops = 3 if has(text, "triple", "three scoops", "three") else 2 if has(text, "double", "two scoops", "two") else 1 if has(text, "single") else None

        if tops and not flavours and s.cart:
            return self._topping(tops[0], len(s.cart) - 1, tools)
        taste_text = re.sub(r"\b(?:choco|chocolate)[- ](?:dipped )?cone\b", " ", text)
        tastes = [t for t, ws in TASTES.items() if has(taste_text, *ws)]
        if s.pending == "cone" and (yes or container) and not flavours and not tastes:
            return self._change(container or "waffle", scoops, tools)
        if flavours and not avoid:
            return self._add(flavours, container, scoops, tools, tops)
        if s.pending == "recommend" and s.suggested and (yes or ((container or scoops) and not tastes)):
            want, s.want = s.want, {}
            return self._add(s.suggested, container or want.get("container"), scoops or want.get("scoops"), tools)
        if s.cart and (container or scoops) and not tastes:
            return self._change(container, scoops, tools)
        if tastes or avoid or has(text, "recommend", "suggest", "best", "popular", "something", "surprise"):
            if container or scoops:
                s.want = {"container": container, "scoops": scoops}
            return self._recommend(tastes, tools)
        if has(text, "menu", "flavours", "flavors", "what do you have", "options"):
            tools.append("search_menu")
            ids = [f["id"] for f in FLAVOURS if not s.conflicts([f["id"]]) and f["id"] not in self.soldout()]
            return self.t("menu", n=len(ids)), ids, None
        if has(text, "total", "how much", "price"):
            return self.t("total", total=s.view()["total"]), [], None
        if has(text, "hi", "hello", "hey", "namaste") or not text:
            return self.t("hello"), [], None
        return self.t("didnt_catch"), [], None

    # --- steps
    def _recommend(self, tastes: list[str], tools: list[str]):
        s = self.session
        tools += ["search_menu", "check_allergens", "recommend_pairing"]
        out = self.soldout()
        safe = [f for f in FLAVOURS if not s.conflicts([f["id"]]) and f["id"] not in out and f["id"] not in s.dislikes]
        if "sugar-free" in tastes:
            safe = [f for f in safe if "sugar-free" in f["tags"]]
        ranked = sorted(safe, key=lambda f: -sum(t in f["tags"] for t in tastes))
        if not ranked:
            s.suggested, s.pending = [], None
            return self.t("none_fit"), [], None
        first = ranked[0]
        # Dark chocolate is the house partner for hazelnut; both are light on sugar and dairy-free.
        partner = next((f for f in ranked[1:] if first["id"] == "hazelnut" and f["id"] == "dark"), None)
        picks = [partner, first] if partner else [first]
        s.suggested, s.pending = [p["id"] for p in picks], "recommend"
        names = P.JOINER[s.lang].join(self.nm(p["id"]) for p in picks)
        note = ""
        if s.avoid:
            avoid = self.bad(s.avoid)
            note = self.t("try_note", avoid=avoid, staff=self.t("staff")) if s.lang != "en" else \
                f" {'Both are' if partner else 'It is'} listed without {avoid}. {self.t('staff')}"
        return self.t("try", names=names, note=note, ask=self.t("ask_double" if partner else "ask_single")), s.suggested, None

    def _add(self, flavours, container, scoops, tools, tops=()):
        s = self.session
        tools.append("check_allergens")
        flavours = list(flavours)[:3]
        gone = [f for f in flavours if f in self.soldout()]
        if gone:
            alt = next((f for f in FLAVOURS if f["id"] not in self.soldout() and not s.conflicts([f["id"]]) and f["id"] not in gone), None)
            return self.t("unavailable", alt=self.nm(alt["id"]) if alt else "-"), [], None
        n = max(scoops or 1, len(flavours))
        flavours = [flavours[i % len(flavours)] for i in range(n)]
        bad = s.conflicts(flavours, container or "cup", list(tops))
        if bad:
            s.pending = None
            return self.t("refuse_add", bad=self.bad(bad)), [], None
        tools.append("add_to_cart")
        s.snap()
        s.cart.append({"flavours": flavours, "container": container or "cup", "toppings": list(tops)})
        s.suggested = []
        total = s.view()["total"]
        if container == "waffle" or s.conflicts([], "waffle"):
            s.pending, s.offered = None, True   # nothing left to offer for the container
            return self._with_topping("added", "added_short", total), [], None
        s.pending, s.offered = "cone", True
        return self.t("offer_cone"), [], None

    def _with_topping(self, full: str, short: str, total: int) -> str:
        """Once per order, after the container is settled, suggest the first topping this customer can safely have."""
        s = self.session
        reply = self.t(full, total=total)
        if s.topping_asked or not s.cart or s.cart[-1].get("toppings"):
            return reply
        for tid in TOPPING_ORDER:
            if not s.conflicts([], "cup", [tid]):
                s.topping_asked, s.top_offer, s.pending, s.offered = True, tid, "topping", True
                return f"{self.t(short, total=total)} {self.t('offer_topping', top=self.tn(tid), price=TOPPINGS[tid]['price'])}"
        return reply

    def _topping(self, tid, index, tools):
        s = self.session
        item = copy.deepcopy(s.cart[index])
        bad = s.conflicts([], "cup", [tid]) or s.item_conflicts({**item, "toppings": item.get("toppings", []) + [tid]})
        if bad:
            s.pending = None
            return self.t("topping_refuse", top=self.tn(tid), bad=self.bad(bad)), [], None
        tools.append("add_to_cart")
        s.snap()
        item["toppings"] = list(dict.fromkeys(item.get("toppings", []) + [tid]))
        s.cart[index] = item
        s.pending, s.upsold, s.topping_asked = None, True, True
        return self.t("topping_added", top=self.tn(tid), total=s.view()["total"]), [], None

    def _change(self, container, scoops, tools):
        s = self.session
        was_pending, s.pending = s.pending, None
        if not s.cart:
            return self.t("no_item"), [], None
        item = dict(s.cart[-1])
        item["container"] = container or item["container"]
        if scoops:
            base = list(dict.fromkeys(item["flavours"]))
            item["flavours"] = [base[i % len(base)] for i in range(max(scoops, len(base)))]
        bad = s.item_conflicts(item)
        if bad:
            what = CONTAINERS[item["container"]]["name"].lower()
            return self.t("refuse_change", what=self.cn(item["container"]) if s.lang != "en" else f"A {what}", bad=self.bad(bad)), [], None
        tools.append("add_to_cart")
        s.snap()
        s.cart[-1] = item
        if was_pending == "cone" and item["container"] == "waffle":
            s.upsold = True
        total = s.view()["total"]
        reply = self._with_topping("changed", "changed_short", total) if was_pending == "cone" else self.t("changed", total=total)
        return reply, [], None

    def _undo(self):
        s = self.session
        if not s.history:
            return self.t("nothing_undo"), [], None
        s.cart = s.history.pop()
        s.pending = None
        return self.t("undone", total=s.view()["total"]), [], None

    def _confirm(self, tools):
        s = self.session
        s.pending = None
        if not s.cart:
            return self.t("empty"), [], None
        tools.append("confirm_order")
        view = s.view()
        order = self.place_order(view["items"], view["total"], s.offered, s.upsold)
        reply = self.t("placed", id=order["token"], total=view["total"])
        self.reset()
        return reply, [], order

    # --- touch editing from the kiosk screen (same safety checks as voice)
    def _guard(self, i: int) -> bool:
        return 0 <= i < len(self.session.cart)

    def remove_item(self, i: int) -> dict:
        s = self.session
        if not self._guard(i):
            return self.result(self.t("empty"))
        s.snap()
        del s.cart[i]
        s.pending = None
        return self.result(self.t("removed" if s.cart else "removed_empty", total=s.view()["total"]))

    def duplicate(self, i: int) -> dict:
        s = self.session
        if not self._guard(i):
            return self.result(self.t("empty"))
        s.snap()
        s.cart.insert(i + 1, copy.deepcopy(s.cart[i]))
        return self.result(self.t("one_more", total=s.view()["total"]))

    def set_scoops(self, i: int, n: int) -> dict:
        s = self.session
        if not self._guard(i) or n not in (1, 2, 3):
            return self.result(self.t("empty"))
        item = copy.deepcopy(s.cart[i])
        base = list(dict.fromkeys(item["flavours"]))[:n]
        item["flavours"] = [base[k % len(base)] for k in range(n)]
        s.snap()
        s.cart[i] = item
        return self.result(self.t("scoops", n=n, total=s.view()["total"]))

    def set_container(self, i: int, c: str) -> dict:
        s = self.session
        if not self._guard(i) or c not in CONTAINERS:
            return self.result(self.t("empty"))
        item = {**copy.deepcopy(s.cart[i]), "container": c}
        bad = s.item_conflicts(item)
        if bad:
            return self.result(self.t("refuse_change", what=self.cn(c) if s.lang != "en" else f"A {CONTAINERS[c]['name'].lower()}", bad=self.bad(bad)))
        s.snap()
        s.cart[i] = item
        name = self.cn(c)
        return self.result(self.t("container", name=name, total=s.view()["total"]))

    def toggle_topping(self, i: int, tid: str) -> dict:
        s = self.session
        if not self._guard(i) or tid not in TOPPINGS:
            return self.result(self.t("empty"))
        item = copy.deepcopy(s.cart[i])
        tops = item.get("toppings", [])
        if tid in tops:
            s.snap()
            item["toppings"] = [t for t in tops if t != tid]
            s.cart[i] = item
            return self.result(self.t("topping_removed", total=s.view()["total"]))
        r, _, _ = self._topping(tid, i, [])
        return self.result(r)

    def undo(self) -> dict:
        return self.result(self._undo()[0])
