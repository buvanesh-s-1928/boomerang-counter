"""The sale happening at the counter right now. It lives on the server so both screens always show the same thing.

Stages: open -> qr or cash -> done -> open. The price only ever comes from here, never from a browser.
Ice cream that was weighed is either billed or written in the owner's log. Nothing weighed disappears quietly."""
import re
import secrets
from urllib.parse import quote

from . import billing
from .menu import Menu
from .settings import Settings

SCALE_QUIET_S = 3      # no word from the scale for this long means it is not connected
DONE_S = 20            # how long the thank-you stays up
LOOSE_S = 45           # a weighed cup that has been gone this long, with no bill, goes in the log
KEEP_S = 6 * 3600      # an unfinished order survives a restart for this long
MAX_MIX = 4
MAX_CUPS = 12
WHY = {"left": "Customer left", "mistake": "Rung up by mistake", "wasted": "Spilled or wasted", "test": "Just testing"}
SAY = {"take_off": "Take the last cup off the scale first", "scale": "The scale is not connected. Type the weight instead.", "unreadable": "The scale can't be read. Type the weight instead.",
       "weight": "Put the cup on the scale", "too_heavy": "That is more than the shop's largest weight", "flavour": "Pick a flavour first", "settling": "Wait for the weight to settle"}


class Sale:
    def __init__(self, menu: Menu, settings: Settings, clock, save_bill, phone_url, log):
        self.menu, self.settings, self.clock, self.save_bill, self.phone_url, self.log = menu, settings, clock, save_bill, phone_url, log
        self.grams: int | None = None
        self.steady = self.test_scale = False
        self.heard_at = -1e9
        self.clear_above: int | None = None    # set once a cup is counted; the pan must drop below this before the next one counts
        self.counted: int | None = None        # what the cup still standing on the pan was billed at
        self.loose: tuple[int, float] | None = None      # weighed but not billed yet: how much, and when it was last on the pan
        self.by: int | None = None             # who touched the till last
        self._fresh()

    def _fresh(self):
        self.stage, self.flavours, self.typed, self.lines, self.bill, self.done_at, self.token, self.asked_by, self.note = "open", [], None, [], None, 0.0, None, None, None

    # --- the scale ---
    @property
    def online(self) -> bool:
        return self.clock() - self.heard_at < SCALE_QUIET_S

    def _net(self, grams: int | None) -> int:
        return max(0, (grams or 0) - self.settings.value["weight"]["tub_g"])

    def reading(self, grams: int | None, steady: bool, test: bool):
        if test and self.online and not self.test_scale:
            return      # the practice scale never talks over the real one
        self.heard_at, self.grams, self.steady, self.test_scale = self.clock(), grams, steady and grams is not None, test
        if grams is None:
            return
        if self.clear_above is not None and grams < self.clear_above:
            self.clear_above = self.counted = None
        if not self.steady:
            return
        net = self._net(grams)
        if self.clear_above is not None:
            self._heavier(net)
        elif self.typed is None and net >= self.settings.value["weight"]["min_g"]:
            self.loose = (max(net, self.loose[0] if self.loose else 0), self.clock())

    def _heavier(self, net: int):
        """More went into a cup after it was priced. Before payment the price follows it; after payment the owner is told."""
        if self.counted is None or net <= self.counted + max(8, self.counted * .04):
            return
        more, self.counted = net - self.counted, net
        if self.stage == "done" or not self.lines:
            self.log("added_after", self.by, grams=more, value=self._price(self.settings.value["weight"]["per100g"], more))
            return
        self.lines[-1] = self._weighed(self.lines[-1], net)
        self.note = f"Cup {len(self.lines)} got heavier, so its price went up."
        if self.stage in ("qr", "cash"):
            self.stage, self.token = "open", None

    @staticmethod
    def _price(rate: int, grams: int) -> int:
        return max(1, billing.half_up(rate * grams / 100)) if grams else 0

    def _weighed(self, line: dict, grams: int) -> dict:
        return line | {"grams": grams, "price": self._price(line["rate"], grams), "label": f"{', '.join(line['names'])} {grams} g"}

    # --- the cup being filled ---
    def tub(self) -> dict:
        """Weight and price of the current cup, and the one thing still missing, if any."""
        w = self.settings.value["weight"]
        gross, source = (self.typed + w["tub_g"], "typed") if self.typed is not None else (self.grams if self.online else None, "test" if self.test_scale else "scale")
        waiting = self.typed is None and self.clear_above is not None
        net = self._net(gross) if not waiting else 0
        rate = max([self.menu.by_id[f]["per100g"] or w["per100g"] for f in self.flavours], default=w["per100g"])
        need = None
        if waiting:
            need = "take_off"
        elif gross is None:
            need = "scale" if not self.online else "unreadable"
        elif net < w["min_g"]:
            need = "weight"
        elif net > w["max_g"]:
            need = "too_heavy"
        elif not self.flavours:
            need = "flavour"
        elif self.typed is None and not self.steady:
            need = "settling"
        return {"flavours": self.flavours, "grams": net, "rate": rate, "price": self._price(rate, net), "source": source, "need": need}

    def _line(self) -> dict:
        t = self.tub()
        if t["need"]:
            raise ValueError(SAY[t["need"]])
        gone = [f for f in t["flavours"] if not self.menu.sellable(f)]
        if gone:
            raise ValueError(f"{self.menu.by_id[gone[0]]['name']} is sold out")
        names = [self.menu.by_id[f]["name"] for f in t["flavours"]]
        return {k: t[k] for k in ("flavours", "grams", "rate", "price", "source")} | {"names": names, "label": f"{', '.join(names)} {t['grams']} g"}

    # --- what staff do ---
    def _open(self):
        self.note = None
        if self.stage == "done":
            self._fresh()
        if self.stage != "open":
            raise ValueError("A payment is waiting. Go back to change the order.")

    def _mix(self, ids: list[str], had: list[str] = ()) -> list[str]:
        ids = list(dict.fromkeys(ids))
        if len(ids) > MAX_MIX:
            raise ValueError(f"A cup holds up to {MAX_MIX} flavours")
        if any(not self.menu.sellable(i) for i in ids if i not in had):
            raise ValueError("That flavour is not on sale")
        return ids

    def pick(self, ids: list[str]):
        self._open()
        self.flavours = self._mix(ids)

    def type_weight(self, grams: int | None, owner: bool = False):
        """The grams of ice cream, without the cup. While the scale works, only the owner may type over it."""
        self._open()
        if grams is not None and not owner and self.online and self.grams is not None and not self.test_scale:
            raise ValueError("The scale is working, so use its weight. Only the owner can type one now.")
        self.typed = grams

    def add_tub(self):
        self._open()
        if len(self.lines) >= MAX_CUPS:
            raise ValueError(f"One bill holds up to {MAX_CUPS} cups")
        line = self._line()
        self.lines.append(line)
        if line["source"] == "typed":
            self.log("typed", self.by, grams=line["grams"], value=line["price"])
        elif self.grams:      # it must come off before the scale can price another
            self.clear_above, self.counted = max(self.settings.value["weight"]["tub_g"] + 10, int(self.grams * .3)), line["grams"]
        self.flavours, self.typed, self.loose = [], None, None

    def _cup(self, n: int) -> dict:
        self._open()
        if not 0 <= n < len(self.lines):
            raise ValueError("That cup is not in this order")
        return self.lines[n]

    @staticmethod
    def _why(why: str | None) -> str:
        if why not in WHY:
            raise ValueError("Say why first")
        return WHY[why]

    def remove(self, n: int, why: str | None):
        l = self._cup(n)
        self.log("removed", self.by, why=self._why(why), what=l["label"], value=l["price"])
        self.lines.pop(n)
        if n == len(self.lines) and self.clear_above is not None:      # that cup is still on the pan, so it can be weighed again
            self.clear_above = self.counted = None

    def change(self, n: int, ids: list[str]):
        """Corrects the flavours of a cup that is already weighed. Its weight stays, its price is worked out again."""
        old, ids = self._cup(n), self._mix(ids, self._cup(n)["flavours"])
        if not ids:
            raise ValueError("A cup needs a flavour")
        base, names = self.settings.value["weight"]["per100g"], [self.menu.by_id[i]["name"] for i in ids]
        new = self._weighed(old | {"flavours": ids, "names": names, "rate": max(self.menu.by_id[i]["per100g"] or base for i in ids)}, old["grams"])
        if new["price"] < old["price"]:
            self.log("cheaper", self.by, what=f"{old['label']} became {', '.join(names)}", value=old["price"] - new["price"])
        self.lines[n] = new

    @property
    def total(self) -> int:
        return billing.compute(self.lines, self.settings.value["tax"])["total"]

    @property
    def demo(self) -> bool:
        return self.settings.value["pay"]["demo"]

    def ask(self, how: str):
        if self.stage in ("qr", "cash"):
            self.stage = "open"
        self._open()
        if self.lines and not self.flavours and self.tub()["need"] in ("flavour", "too_heavy"):
            raise ValueError(f"Pick the flavours for cup {len(self.lines) + 1}, or take it off the scale")   # never give a weighed cup away
        if self.flavours or not self.lines:
            self.add_tub()
        if not self.demo and any(l["source"] == "test" for l in self.lines):
            raise ValueError("This order has a practice weight in it. Clear it and weigh again.")
        self.stage, self.asked_by, self.token = how, self.by, self.token or secrets.token_urlsafe(12)

    def back(self):
        if self.stage in ("qr", "cash"):
            self.stage = "open"
            self.token = None if not self.demo else self.token      # a real payment request is for one amount only

    def scanned(self, token: str) -> bool:
        """A phone opened the bill. In a demo that completes the sale. A real UPI payment never completes this way."""
        if self.stage == "qr" and self.demo and self.token and secrets.compare_digest(token.encode(), self.token.encode()):
            self._save(None, None, self.asked_by)
            return True
        return False

    def paid(self, tendered: int | None = None, ref: str | None = None) -> dict:
        if self.stage == "done" and self.bill:      # a second tap on the same button is not a second bill
            return self.bill
        if self.stage == "cash":
            if tendered is None:
                raise ValueError("Enter how much cash they gave")
            if tendered < self.total:
                raise ValueError(f"That is ₹{self.total - tendered} short")
            ref = None
        elif self.stage == "qr":
            tendered = None
            if self.demo:
                ref = None
            elif not re.fullmatch(r"\d{4}", ref or ""):
                raise ValueError("Enter the last 4 digits of the UPI reference from the shop's own phone")
        else:
            raise ValueError("Choose how the customer is paying first")
        return self._save(tendered, ref, self.by)

    def _save(self, tendered, ref, by) -> dict:
        self.bill = self.save_bill(self.lines, "cash" if self.stage == "cash" else "demo" if self.demo else "upi", tendered, by, self.token, ref)
        self.stage, self.done_at, self.note = "done", self.clock(), None
        return self.bill

    def worth(self) -> int:
        """What clearing this order would write off."""
        if self.stage == "done":
            return 0
        t = self.tub()
        return sum(l["price"] for l in self.lines) + (t["price"] if t["need"] in (None, "flavour", "settling") else 0)

    def clear(self, why: str | None = None):
        if self.worth():
            t = self.tub()
            what = [l["label"] for l in self.lines] + ([f"{t['grams']} g on the scale"] if t["need"] in (None, "flavour", "settling") else [])
            self.log("cleared", self.by, why=self._why(why), what="; ".join(what), value=self.worth())
            if self.clear_above is None and self.grams and self.online:
                self.clear_above, self.counted = max(self.settings.value["weight"]["tub_g"] + 10, int(self.grams * .3)), self._net(self.grams)
            self.loose = None
        self._fresh()

    def tick(self) -> bool:
        """Puts the thank-you away after a while, and notices a weighed cup that left without a bill. Returns whether anything changed."""
        if self.loose and self.clock() - self.loose[1] > LOOSE_S:
            grams, self.loose = self.loose[0], None
            self.log("not_billed", self.by, grams=grams, value=self._price(self.settings.value["weight"]["per100g"], grams))
        if self.stage == "done" and self.clock() - self.done_at > DONE_S:
            self._fresh()
            return True
        return False

    # --- surviving a restart ---
    KEPT = ("stage", "flavours", "typed", "lines", "token", "asked_by", "clear_above", "counted")

    def draft(self) -> dict | None:
        return {k: getattr(self, k) for k in self.KEPT} | {"at": self.clock()} if self.stage != "done" and (self.lines or self.flavours) else None

    def restore(self, d: dict | None):
        if d and 0 <= self.clock() - d["at"] < KEEP_S and all(f in self.menu.by_id for f in [*d["flavours"], *(f for l in d["lines"] for f in l["flavours"])]):
            for k in self.KEPT:
                setattr(self, k, d[k])

    # --- what the screens show ---
    def qr(self) -> str | None:
        """What the QR on the customer's screen says: a payment request, or the way to their own bill."""
        pay, shop = self.settings.value["pay"], self.settings.value["shop"]
        if self.stage == "qr" and not self.demo:
            return f"upi://pay?pa={quote(pay['upi_id'], safe='@')}&pn={quote(pay['payee'] or shop['name'])}&am={self.total}.00&cu=INR&tr={re.sub(r'[^A-Za-z0-9]', '', self.token or '')}&tn={quote(shop['name'][:40])}"
        if self.stage in ("qr", "done") and self.token:
            return f"{self.phone_url()}/b/{self.token}"
        return None

    def customer(self) -> dict:
        """Everything the customer's screen may know. No staff names, no history."""
        look = lambda ids: [{"id": i, "name": self.menu.by_id[i]["name"], "color": self.menu.by_id[i]["color"]} for i in ids]
        tub = self.tub()
        return {"stage": self.stage, "shop": self.settings.value["shop"]["name"], "rate": self.settings.value["weight"]["per100g"],
                "tub": {"flavours": look(tub["flavours"]), "grams": tub["grams"], "price": tub["price"] if tub["flavours"] else 0, "rate": tub["rate"],
                        "settled": tub["need"] is None},
                "lines": [{"flavours": look(l["flavours"]), "grams": l["grams"], "price": l["price"]} for l in self.lines],
                "total": self.total if self.lines else 0, "qr": self.qr(),
                "demo": self.demo, "paid_by": self.bill["payment"] if self.bill else None, "change": self.bill["change_due"] if self.bill else None}

    def staff(self) -> dict:
        return {"stage": self.stage, "tub": self.tub(), "typed": self.typed, "lines": self.lines, "total": self.total if self.lines else 0, "demo": self.demo, "worth": self.worth(), "note": self.note,
                "bill": {k: self.bill[k] for k in ("id", "bill_no", "total", "payment", "tendered", "change_due")} if self.bill else None,
                "scale": {"online": self.online, "test": self.test_scale and self.online}}
