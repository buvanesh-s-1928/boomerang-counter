"""Understanding of how people really talk to a counter: fillers, synonyms, numbers, "instead of", "no sprinkles",
"the second one", "one more scoop", "what's in my order". It runs before the older keyword rules in voice.py and either
answers or steps aside (returns None). Allergy checks are never skipped: every change goes through the same guards.
"""
import re

from .menu import ALIASES, BY_ID, TOPPINGS

NUM = {"a": 1, "an": 1, "one": 1, "single": 1, "two": 2, "couple": 2, "pair": 2, "double": 2, "three": 3, "triple": 3, "four": 4, "five": 5, "six": 6}
ORD = {"first": 0, "1st": 0, "second": 1, "2nd": 1, "third": 2, "3rd": 2, "last": -1, "latest": -1, "final": -1}
FILLERS = r"(?:uh+|um+|er+|hmm+|ah+|oh+|well|so|like|okay so|ok so|please|kindly|just|actually|basically)"
LEAD = (r"^(?:(?:can|could|would|will) you (?:please )?(?:get|give|make|add|put|bring)(?: me)?|can i (?:please )?(?:get|have)|may i (?:please )?have|"
        r"i(?:'d| would) (?:like|love|want|take|have)(?: to (?:have|get|order|try))?|i(?:'ll| will) (?:have|take|go for|get)|i want|i need|"
        r"give me|gimme|get me|let me (?:have|get|try)|bring me|i(?:'m| am) (?:going|gonna) (?:to )?(?:have|take|get))\s+")
NEG = r"(?:no|not|without|hold|skip|drop|forget|remove|delete|take off|take out|cancel|leave out|minus|don'?t (?:want|need|add|like|put)|do not (?:want|add|put)|dont (?:want|need|add))"
SYNONYMS = [
    (r"\b(?:balls?|dollops?|portions?|servings? of|spoonfuls? of)\b", "scoop"), (r"\bscoops of\b", "scoops of"),
    (r"\b(?:wafer|sugar|plain) cone\b", "cone"), (r"\b(?:belgian |crispy |crisp |fresh )waffle(?: cone)?\b", "waffle"), (r"\bwaffle cone\b", "waffle"),
    (r"\b(?:bowl|dish|paper cup|plastic cup|tub cup)\b", "cup"), (r"\bkids? (?:cup|bowl)\b", "kids cup"),
    (r"\bcouple of\b", "two"), (r"\b(?:a )?(?:few|couple)\b", "two"),
    (r"\b(?:extra|more) toppings?\b", "topping"), (r"\bhot fudge\b", "fudge"), (r"\bchoc(?:o)?\b", "choco"),
    (r"\b(?:i'?m )?(?:done|finished|that'?s everything|that will be all|that'?ll be all|nothing else|thats? it)\b", "that's all"),
    (r"\b(?:scratch that|take that back|never ?mind that|forget (?:that|it))\b", "undo"),
    (r"\b(?:what|how)(?:'s| is| are) (?:in )?(?:my |the )?(?:cart|order|basket|bill)\b", "what is in my order"),
    (r"\b(?:read|say|tell) (?:me )?(?:my |the )?(?:order|cart)(?: back)?\b", "what is in my order"),
    (r"\bwhat (?:did i|have i) (?:order|ordered|get|got|pick|picked|choose|chosen)\b", "what is in my order"),
    (r"\bhow much (?:is|are|does|do) (?:it|everything|all of it|that|this) (?:cost|come to|total)?\b", "total"),
    (r"\bwhat'?s? the (?:total|price|bill)\b", "total"), (r"\bhow much (?:will it be|have i got|do i owe)\b", "total"),
]


def clean(text: str) -> str:
    """Lower-cased text with fillers, polite lead-ins and spelled-out variants removed or unified."""
    t = re.sub(r"[?!;]", " ", text.lower())
    t = re.sub(r"\b(?:i mean|sorry|my bad)\b[,: ]*", "", t)
    t = re.sub(r"^(?:no[, ]+)?(?:wait|hold on|hang on|actually)\b[,: ]*", "", t.strip())
    t = re.sub(rf"\b{FILLERS}\b[,]?\s*", " ", t)
    t = re.sub(r"\s+", " ", t).strip(" ,.")
    t = re.sub(LEAD, "", t)
    for pat, rep in SYNONYMS:
        t = re.sub(pat, rep, t)
    t = re.sub(r"\b(\d+)\s*(?=(?:scoops?|of)\b)", lambda m: next((w for w, n in NUM.items() if n == int(m[1]) and w not in ("a", "an", "single", "double", "triple", "couple", "pair")), m[1]) + " ", t)
    return re.sub(r"\s+", " ", t).strip(" ,.")


def count_before(clause: str, start: int) -> int | None:
    m = re.search(r"(\d+|one|two|three|four|five|six|a|an|single|double|triple)\s+(?:scoops? of\s+|scoop\s+)?(?:\w+\s+){0,1}$", clause[:start])
    if not m:
        return None
    w = m[1]
    return int(w) if w.isdigit() else NUM.get(w)


def ordinal(text: str) -> int | None:
    m = re.search(r"\b(first|1st|second|2nd|third|3rd|last|latest|final)(?: one| item| order)?\b", text)
    return ORD[m[1]] if m else None


class Edits:
    """The editing brain. `c` is the Concierge; this only reads and changes its session through the same helpers voice.py uses."""

    def __init__(self, c, find_flavours, find_toppings):
        self.c, self.ff, self.ft = c, find_flavours, find_toppings

    # ---- helpers
    def index(self, text: str) -> int:
        s = self.c.session
        o = ordinal(text)
        if o is None:
            return len(s.cart) - 1
        return len(s.cart) + o if o < 0 else o

    def tell(self, key, **kw):
        return self.c.t(key, **kw), [], None

    def container_in(self, text: str) -> str | None:
        return ("choco" if re.search(r"\bchoco(?:late)?[- ](?:dipped )?cone\b", text) else "waffle" if re.search(r"\bwaffle\b", text) else
                "kidscup" if re.search(r"\bkids cup\b", text) else "cone" if re.search(r"\bcone\b", text) else "cup" if re.search(r"\bcup\b", text) else None)

    # ---- main
    def run(self, text: str, tools: list[str]):
        c, s = self.c, self.c.session
        words = text.split()
        if not words:
            return None
        if re.fullmatch(r"(?:undo|oops|go back|undo that|undo it|undo the last(?: one| thing)?)", text):
            return c._undo()
        if text == "what is in my order":
            return self.readback()
        if re.fullmatch(r"(?:never ?mind|forget it|leave it|skip it|nothing|nothing else|not now)", text):
            s.pending = None
            return self.tell("after_no_cone", total=s.view()["total"]) if s.cart else self.tell("after_no_pick")
        r = self.ordinal_edit(text, tools)
        if r:
            return r
        r = self.questions(text, tools)
        if r:
            return r
        r = self.replace(text, tools)
        if r:
            return r
        r = self.negate(text, tools)
        if r:
            return r
        r = self.scoops(text, tools)
        if r:
            return r
        return self.several(text, tools)

    def ordinal_edit(self, text, tools):
        """'put sprinkles on the first one', 'make the second one a cone', 'two scoops for the last one'."""
        c, s = self.c, self.c.session
        if ordinal(text) is None or not s.cart or re.search(rf"\b{NEG}\b", text):
            return None
        i = self.index(text)
        if not 0 <= i < len(s.cart):
            return None
        tops, rest = self.ft(text)
        if tops and not self.ff(rest):
            return c._topping(tops[0], i, tools)
        cont = self.container_in(rest)
        if cont and not self.ff(rest):
            return c.set_container(i, cont)["reply"], [], None
        m = re.search(r"\b(single|double|triple|one|two|three)\b(?: scoops?)?", rest)
        if m and not self.ff(rest):
            return c.set_scoops(i, {"single": 1, "double": 2, "triple": 3, "one": 1, "two": 2, "three": 3}[m[1]])["reply"], [], None
        return None

    def strip_negated(self, text):
        """'mango cone, no sprinkles' orders the mango cone and remembers not to push sprinkles."""
        s = self.c.session
        tops, rest = self.ft(text)
        out = text
        for t in TOPPINGS.values():
            for a in t["aliases"]:
                out2 = re.sub(rf"[, ]*\b{NEG}\s+(?:the |any |extra )?{re.escape(a)}\b", " ", out)
                if out2 != out and self.ff(out2):
                    out = out2
                    s.topping_asked = True
        m = re.search(rf"[, ]*\b(?:no|without|hold|skip|don'?t want|leave out)\s+(?:the |a )?(?:cone|waffle|waffle cone)\b", out)
        if m and self.ff(out[:m.start()] + out[m.end():]):
            out = out[:m.start()] + out[m.end():] + " in a cup"
        return re.sub(r"\s+", " ", out).strip(" ,")

    # ---- answers
    def readback(self):
        c, s = self.c, self.c.session
        if not s.cart:
            return self.tell("empty")
        v = s.view()
        parts = [i["label"] for i in v["items"]]
        return self.tell("readback", items="; ".join(parts), total=v["total"])

    def questions(self, text, tools):
        c, s = self.c, self.c.session
        ask = re.search(r"\b(?:how much|price|cost|rate|what does .* cost|what is the price)\b", text)
        tops, rest = self.ft(text)
        fl = self.ff(rest)
        if ask and (fl or tops) and not re.search(r"\b(?:add|want|have|take|get)\b", text):
            tools.append("search_menu")
            if tops:
                return self.tell("price_topping", name=c.tn(tops[0]), price=TOPPINGS[tops[0]]["price"])
            if len(fl) > 1:
                return " ".join(c.t("price_flavour", name=c.nm(f), price=BY_ID[f]["price"]) for f in fl[:4]), fl[:4], None
            return self.tell("price_flavour", name=c.nm(fl[0]), price=BY_ID[fl[0]]["price"])
        if re.search(r"\b(?:cheapest|cheaper|least expensive|budget|lowest price|low price|economical|affordable)\b", text):
            tools.append("search_menu")
            safe = [f for f in c.safe_flavours()]
            safe.sort(key=lambda f: f["price"])
            top = safe[:3]
            if not top:
                return self.tell("none_fit")
            return self.tell("cheapest", names=", ".join(c.nm(f["id"]) for f in top), price=top[0]["price"])[0], [f["id"] for f in top], None
        if re.search(r"\b(?:most expensive|premium|priciest|luxury|fanciest|special(?:ity)?|signature)\b", text) and not fl:
            tools.append("search_menu")
            safe = [f for f in c.safe_flavours() if f.get("signature")] or c.safe_flavours()
            safe.sort(key=lambda f: -f["price"])
            top = safe[:3]
            if top:
                return self.tell("premium", names=", ".join(c.nm(f["id"]) for f in top))[0], [f["id"] for f in top], None
        return None

    # ---- "instead of", "change X to Y"
    def replace(self, text, tools):
        c, s = self.c, self.c.session
        a = b = None
        for pat, order in ((r"(.+?)\s+instead of\s+(.+)", "ba"), (r"instead of\s+(.+?)[, ]+(.+)", "ab"),
                           (r"(?:change|swap|replace|switch|turn)\s+(?:the |my )?(.+?)\s+(?:to|with|for|into|by)\s+(.+)", "ab"),
                           (r"(?:not|no)\s+(.+?)(?:,| but | rather)\s*(?:give me |make it |get me |with |i want )?(.+)", "ab"),
                           (r"(?:make|have) (?:it |that )?(.+?)\s+(?:not|rather than)\s+(.+)", "ba")):
            m = re.fullmatch(pat, text)
            if m:
                x, y = m[1], m[2]
                a, b = (x, y) if order == "ab" else (y, x)
                break
        if a is None:
            return None
        fa, fb = self.ff(a), self.ff(b)
        ca, cb = self.container_in(a), self.container_in(b)
        if ca and cb and ca != cb and s.cart:   # "cup instead of cone"
            return self.set_container(cb, text, tools)
        ta, _ = self.ft(a)
        tb, _ = self.ft(b)
        if ta and tb and s.cart:
            i = self.index(text)
            item = s.cart[i]
            if ta[0] in item.get("toppings", []):
                s.snap()
                item = {**item, "toppings": [t for t in item["toppings"] if t != ta[0]]}
                s.cart[i] = item
                return c._topping(tb[0], i, tools)
        if not fb:
            return None
        if not s.cart:
            return None   # nothing to replace: the normal rules will add the new flavour
        old = fa[0] if fa else None
        i = next((k for k in range(len(s.cart) - 1, -1, -1) if old in s.cart[k]["flavours"]), None) if old else len(s.cart) - 1
        if i is None:
            return None
        item = dict(s.cart[i])
        new = fb[0]
        item["flavours"] = [new if (old is None or f == old) else f for f in item["flavours"]]
        if new in c.soldout():
            return self.tell("unavailable", alt=c.nm(next((f["id"] for f in c.safe_flavours() if f["id"] != new), new)))
        bad = s.item_conflicts(item)
        if bad:
            return self.tell("refuse_change", what=c.nm(new), bad=c.bad(bad))
        tools.append("add_to_cart")
        s.snap()
        s.cart[i] = item
        s.pending = None
        return self.tell("swapped", old=c.nm(old) if old else "that", new=c.nm(new), total=s.view()["total"])

    def set_container(self, cont, text, tools):
        c, s = self.c, self.c.session
        if not s.cart:
            return self.tell("no_item")
        return c.set_container(self.index(text), cont)["reply"], [], None

    # ---- "no sprinkles", "without cone", "remove the second one", "I don't want mango"
    def negate(self, text, tools):
        c, s = self.c, self.c.session
        if not re.search(rf"\b{NEG}\b", text) or re.fullmatch(r"(?:no|nope|no thanks|no thank you|not now|nothing|nah)", text):
            return None
        if re.search(r"\b(?:start over|everything|all of it|the order|my order|my cart)\b", text) and re.search(r"\b(?:cancel|clear|remove|delete|forget)\b", text):
            return None
        if re.search(r"\b(?:allerg|intoleran|vegan|free)\w*", text):
            return None
        tops, rest = self.ft(text)
        fl = self.ff(rest)
        cont = self.container_in(rest)
        if tops:
            if s.pending == "topping":
                s.pending = None
                return self.tell("after_no_cone", total=s.view()["total"])
            if not s.cart:
                return self.tell("empty")
            idx = self.index(text)
            have = [k for k in ([idx] + list(range(len(s.cart) - 1, -1, -1))) if 0 <= k < len(s.cart) and tops[0] in s.cart[k].get("toppings", [])]
            if not have:
                return self.tell("topping_none", top=c.tn(tops[0]))
            return c.toggle_topping(have[0], tops[0])["reply"], [], None
        if cont and not fl:
            if s.pending == "cone":
                s.pending = None
                return self.tell("after_no_cone", total=s.view()["total"])
            if not s.cart:
                return self.tell("empty")
            target = "cup" if cont in ("cone", "waffle", "choco") else "cone"
            return self.set_container(target, text, tools)
        if fl:
            gone = [k for k in range(len(s.cart) - 1, -1, -1) if set(fl) & set(s.cart[k]["flavours"])]
            if gone:
                i = gone[0]
                item = s.cart[i]
                s.snap()
                left = [f for f in item["flavours"] if f not in fl]
                if left:
                    s.cart[i] = {**item, "flavours": left}
                else:
                    del s.cart[i]
                s.pending = None
                return self.tell("removed" if s.cart else "removed_empty", total=s.view()["total"])
            if re.search(r"\b(?:don'?t|do not|dont) (?:want|like|add|put)|\bnot\b|\bno\b|\bwithout\b|\bskip\b|\bforget\b", text):
                s.dislikes |= set(fl)
                s.pending = None
                return self.tell("skip_flavour", name=c.nm(fl[0]))
        if s.cart and re.search(r"\b(?:remove|delete|drop|cancel|take off|take out)\b", text) and ordinal(text) is not None:
            i = self.index(text)
            if 0 <= i < len(s.cart):
                return c.remove_item(i)["reply"], [], None
        return None

    # ---- "one more scoop", "make it a single", "2 scoops"
    def scoops(self, text, tools):
        c, s = self.c, self.c.session
        if not s.cart:
            return None
        i = self.index(text)
        if not 0 <= i < len(s.cart):
            return None
        n = len(s.cart[i]["flavours"])
        if re.search(r"\b(?:(?:one|another|an|1) (?:more|extra|additional) scoop|(?:one|another|an|1) more|(?:extra|another|add(?: a| one)?(?: more)?) scoop)\b", text) and "scoop" in text:
            return self.bounded(i, n + 1)
        if re.search(r"\b(?:(?:one|a|1) (?:less|fewer) scoop|(?:less|fewer|smaller|lighter)|remove a scoop|take a scoop off)\b", text) and not self.ff(text):
            return self.bounded(i, n - 1)
        if re.fullmatch(r"(?:make (?:it|that) )?(?:a )?single(?: scoop)?", text):
            return self.bounded(i, 1)
        return None

    def bounded(self, i, n):
        c = self.c
        if n > 3:
            return self.tell("max_scoops")
        if n < 1:
            return c.remove_item(i)["reply"], [], None
        return c.set_scoops(i, n)["reply"], [], None

    # ---- "two vanilla and one strawberry in cups"
    def several(self, text, tools):
        c, s = self.c, self.c.session
        if re.search(r"\b(?:allerg|intoleran|vegan|contain|is there|safe)\w*", text):
            return None
        parts = [p for p in re.split(r",|\band\b|\bplus\b|\bthen\b|\balso\b|\bwith\b", text) if p.strip()]
        found = []
        for p in parts:
            tops, rest = self.ft(p)
            if tops:
                continue
            fl = self.ff(rest)
            for f in fl:
                m = re.search(r"\b(?:" + "|".join(re.escape(n) for n in ALIASES[f]) + ")", rest)
                n = count_before(rest, m.start()) if m else None
                scoopy = bool(re.search(r"\bscoops?\b", rest))
                found.append((f, n, scoopy, self.container_in(p)))
        explicit = [x for x in found if x[1] and x[1] > 1] or (len(found) > 1 and any(x[1] for x in found))
        if not explicit or (len(found) == 1 and found[0][2]):   # one flavour with 'two scoops' is one serving: the plain rules handle it
            return None
        tops_all, _ = self.ft(text)
        global_cont = self.container_in(text)
        added = 0
        for pos, (f, n, scoopy, cont) in enumerate(found):
            n = n or 1
            groups = [(f, n)] if scoopy else [(f, 1)] * min(n, 4)
            for fid, k in groups:
                if added >= 6:
                    break
                before = len(s.cart)
                r = c._add([fid] * (min(k, 3) if scoopy else 1), cont or global_cont, None, tools, tops_all if pos == len(found) - 1 else ())
                if len(s.cart) == before:   # refused (allergy) or sold out: say why and stop
                    return r
                added += 1
        s.pending = None if added > 1 else s.pending
        v = s.view()
        return self.tell("multi_added", n=added, total=v["total"])
