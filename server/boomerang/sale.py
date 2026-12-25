"""The sale happening at the counter right now. It lives on the server so both screens always show the same thing.

Stages: open -> qr or cash -> done -> open. The price only ever comes from here, never from a browser."""
import secrets
from urllib.parse import quote

from . import billing
from .menu import Menu
from .settings import Settings

SCALE_QUIET_S = 3      # no word from the scale for this long means it is not connected
DONE_S = 20            # how long the thank-you stays up
MAX_MIX = 4


class Sale:
    def __init__(self, menu: Menu, settings: Settings, clock, save_bill, phone_url):
        self.menu, self.settings, self.clock, self.save_bill, self.phone_url = menu, settings, clock, save_bill, phone_url
        self.grams: int | None = None
        self.steady = False
        self.test_scale = False
        self.heard_at = -1e9
        self.clear_above: int | None = None    # set once a tub is counted; the pan must drop below this before the next one counts
        self._fresh()

    def _fresh(self):
        self.stage, self.flavours, self.typed, self.lines, self.bill, self.done_at, self.token = "open", [], None, [], None, 0.0, None

    # --- the scale ---
    @property
    def online(self) -> bool:
        return self.clock() - self.heard_at < SCALE_QUIET_S

    def reading(self, grams: int | None, steady: bool, test: bool):
        self.heard_at, self.grams, self.steady, self.test_scale = self.clock(), grams, steady and grams is not None, test
        if self.clear_above is not None and grams is not None and grams < self.clear_above:
            self.clear_above = None

    def _count_tub(self):
        """The tub on the pan has been counted. It must come off before the scale can price another."""
        if self.typed is None and self.grams:
            self.clear_above = max(self.settings.value["weight"]["tub_g"] + 10, int(self.grams * .3))

    # --- the tub being filled ---
    def tub(self) -> dict:
        """Weight and price of the current tub, and the one thing still missing, if any."""
        w = self.settings.value["weight"]
        gross, source = (self.typed, "typed") if self.typed is not None else (self.grams if self.online else None, "test" if self.test_scale else "scale")
        waiting = self.typed is None and self.clear_above is not None
        net = max(0, gross - w["tub_g"]) if gross is not None and not waiting else 0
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
        price = max(1, billing.half_up(rate * net / 100)) if net else 0
        return {"flavours": self.flavours, "grams": net, "rate": rate, "price": price, "source": source, "need": need}

    def _line(self) -> dict:
        t = self.tub()
        if t["need"]:
            raise ValueError({"take_off": "Take the last cup off the scale first", "scale": "The scale is not connected. Type the weight instead.",
                              "unreadable": "The scale can't be read. Type the weight instead.", "weight": "Put the cup on the scale",
                              "too_heavy": "That is more than the shop's largest weight", "flavour": "Pick a flavour first",
                              "settling": "Wait for the weight to settle"}[t["need"]])
        gone = [f for f in t["flavours"] if not self.menu.sellable(f)]
        if gone:
            raise ValueError(f"{self.menu.by_id[gone[0]]['name']} is sold out")
        names = [self.menu.by_id[f]["name"] for f in t["flavours"]]
        return {k: t[k] for k in ("flavours", "grams", "rate", "price", "source")} | {"names": names, "label": f"{', '.join(names)} {t['grams']} g"}

    # --- what staff do ---
    def _open(self):
        if self.stage == "done":
            self._fresh()
        if self.stage != "open":
            raise ValueError("A payment is waiting. Go back to change the order.")

    def pick(self, ids: list[str]):
        self._open()
        ids = list(dict.fromkeys(ids))
        if len(ids) > MAX_MIX:
            raise ValueError(f"A cup holds up to {MAX_MIX} flavours")
        bad = [i for i in ids if not self.menu.sellable(i)]
        if bad:
            raise ValueError("That flavour is not on sale")
        self.flavours = ids

    def type_weight(self, grams: int | None):
        self._open()
        self.typed = grams

    def add_tub(self):
        self._open()
        self.lines.append(self._line())
        self._count_tub()
        self.flavours, self.typed = [], None

    def remove(self, n: int):
        self._open()
        if not 0 <= n < len(self.lines):
            raise ValueError("That cup is not in this order")
        self.lines.pop(n)

    def change(self, n: int, ids: list[str]):
        """Corrects the flavours of a cup that is already weighed. Its weight stays, its price is worked out again."""
        self._open()
        if not 0 <= n < len(self.lines):
            raise ValueError("That cup is not in this order")
        ids = list(dict.fromkeys(ids))
        if not 1 <= len(ids) <= MAX_MIX:
            raise ValueError(f"A cup needs one to {MAX_MIX} flavours")
        if any(not self.menu.sellable(i) for i in ids if i not in self.lines[n]["flavours"]):
            raise ValueError("That flavour is not on sale")
        base, grams, names = self.settings.value["weight"]["per100g"], self.lines[n]["grams"], [self.menu.by_id[i]["name"] for i in ids]
        rate = max(self.menu.by_id[i]["per100g"] or base for i in ids)
        self.lines[n] = self.lines[n] | {"flavours": ids, "names": names, "rate": rate, "price": max(1, billing.half_up(rate * grams / 100)), "label": f"{', '.join(names)} {grams} g"}

    @property
    def total(self) -> int:
        return billing.compute(self.lines, self.settings.value["tax"])["total"]

    def ask(self, how: str):
        if self.stage in ("qr", "cash"):
            self.stage = "open"
        self._open()
        if self.lines and not self.flavours and self.tub()["need"] in ("flavour", "too_heavy"):
            raise ValueError(f"Pick the flavours for cup {len(self.lines) + 1}, or take it off the scale")   # never give a weighed cup away
        if self.flavours or not self.lines:
            self.add_tub()
        self.stage, self.token = how, self.token or secrets.token_urlsafe(9)

    def back(self):
        if self.stage in ("qr", "cash"):
            self.stage = "open"

    def scanned(self, token: str) -> bool:
        """A phone opened the bill. In a demo that completes the sale. A real UPI payment never completes this way."""
        if self.stage == "qr" and self.token and secrets.compare_digest(token.encode(), self.token.encode()) and self.settings.value["pay"]["demo"]:
            self.paid(None, None)
            return True
        return False

    def paid(self, staff_id: int | None, tendered: int | None) -> dict:
        if self.stage == "done" and self.bill:      # a second tap on the same button is not a second bill
            return self.bill
        if self.stage not in ("qr", "cash"):
            raise ValueError("Choose how the customer is paying first")
        if tendered is not None:
            if self.stage != "cash":
                raise ValueError("Cash received only applies to a cash payment")
            if tendered < self.total:
                raise ValueError(f"That is ₹{self.total - tendered} short")
        payment = "cash" if self.stage == "cash" else "demo" if self.settings.value["pay"]["demo"] else "upi"
        self.bill = self.save_bill(self.lines, payment, tendered, staff_id, self.token)
        self.stage, self.done_at = "done", self.clock()
        return self.bill

    def clear(self):
        self._fresh()

    def tick(self) -> bool:
        """Puts the thank-you away after a while. Returns whether anything changed."""
        if self.stage == "done" and self.clock() - self.done_at > DONE_S:
            self._fresh()
            return True
        return False

    # --- what the screens show ---
    def qr(self) -> str | None:
        """What the QR on the customer's screen says: a payment request, or the way to their own bill."""
        pay, shop = self.settings.value["pay"], self.settings.value["shop"]
        if self.stage == "qr" and not pay["demo"]:
            return f"upi://pay?pa={quote(pay['upi_id'], safe='@')}&pn={quote(pay['payee'] or shop['name'])}&am={self.total}.00&cu=INR&tn={quote(shop['name'][:40])}"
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
                "demo": self.settings.value["pay"]["demo"], "paid_by": self.bill["payment"] if self.bill else None, "change": self.bill["change_due"] if self.bill else None}

    def staff(self) -> dict:
        return {"stage": self.stage, "tub": self.tub(), "typed": self.typed, "lines": self.lines, "total": self.total if self.lines else 0, "demo": self.settings.value["pay"]["demo"],
                "bill": {k: self.bill[k] for k in ("id", "bill_no", "total", "payment", "tendered", "change_due")} if self.bill else None,
                "scale": {"online": self.online, "test": self.test_scale and self.online}}
