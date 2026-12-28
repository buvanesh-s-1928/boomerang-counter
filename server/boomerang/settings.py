"""What the owner can change, with the checks that keep a typing slip off a customer's bill."""
import copy
import re

from .db import Db

DEFAULTS = {
    "shop": {"name": "Boomerang Ice Creams", "address": "", "phone": "", "gstin": "", "fssai": "", "prefix": "BM", "footer": "Thank you. Come back soon."},
    # The owner or their CA must confirm the GST rate: it depends on how the ice cream is sold.
    "tax": {"rate": 5.0, "inclusive": True},
    "weight": {"per100g": 140, "min_g": 20, "max_g": 3000, "tub_g": 0},
    # Demo: the QR opens the bill on the customer's phone and no money moves. Off: it is a real UPI QR for the exact amount.
    "pay": {"demo": True, "upi_id": "", "payee": ""},
    # Where a customer's phone can reach this computer. Empty means this computer's address on the shop Wi-Fi.
    "phone": {"url": ""},
    "mail": {"host": "smtp.gmail.com", "port": 587, "user": "", "sender": ""},
    "camera": {"empty_s": 60},
}
UPI = re.compile(r"^[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9.-]{1,63}$")
LIMITS = {("tax", "rate"): (0, 28), ("weight", "per100g"): (1, 5000), ("weight", "min_g"): (1, 1000), ("weight", "max_g"): (100, 20000),
          ("weight", "tub_g"): (0, 1000), ("camera", "empty_s"): (10, 3600), ("mail", "port"): (1, 65535)}


class Settings:
    def __init__(self, db: Db):
        self.db = db
        self.value = merge(DEFAULTS, db.get("shop", {}))

    def update(self, patch: dict) -> dict:
        new = merge(self.value, patch)
        for (a, b), (lo, hi) in LIMITS.items():
            if not lo <= new[a][b] <= hi:
                raise ValueError(f"{b.replace('_g', '').replace('per100g', 'price per 100 g')} must be between {lo} and {hi}".capitalize())
        if new["weight"]["min_g"] >= new["weight"]["max_g"]:
            raise ValueError("The smallest weight must be below the largest")
        if not new["shop"]["name"]:
            raise ValueError("The shop needs a name")
        if not re.fullmatch(r"[A-Z0-9]{1,6}", new["shop"]["prefix"]):
            raise ValueError("The bill prefix is 1 to 6 capital letters or digits")
        if new["pay"]["upi_id"] and not UPI.match(new["pay"]["upi_id"]):
            raise ValueError("A UPI ID looks like name@bank")
        if not new["pay"]["demo"] and not new["pay"]["upi_id"]:
            raise ValueError("Add the shop's UPI ID before taking real payments")
        if not new["pay"]["demo"] and not new["weight"]["tub_g"]:
            raise ValueError("Weigh an empty cup first, in Price and weight. Without it, customers pay for the cup too.")
        new["phone"]["url"] = new["phone"]["url"].rstrip("/")
        if new["phone"]["url"] and not re.fullmatch(r"https?://[A-Za-z0-9.-]+(:\d{1,5})?", new["phone"]["url"]):
            raise ValueError("The phone address looks like https://bills.example.com")
        self.value = new
        self.db.put("shop", new)
        return new


def merge(base: dict, patch: dict) -> dict:
    """Lays known keys of the right type over the base. Anything else is refused, not stored."""
    out = copy.deepcopy(base)
    for group, values in patch.items():
        if group not in out or not isinstance(values, dict):
            raise ValueError(f"Unknown setting: {group}")
        for k, v in values.items():
            if k not in out[group]:
                raise ValueError(f"Unknown setting: {k}")
            was = out[group][k]
            if isinstance(was, bool):
                ok = isinstance(v, bool)
            elif isinstance(was, float):
                ok = isinstance(v, (int, float)) and not isinstance(v, bool)
                v = float(v) if ok else v
            elif isinstance(was, int):
                ok = isinstance(v, int) and not isinstance(v, bool)
            else:
                ok = isinstance(v, str) and len(v) <= 200
                v = v.strip() if ok else v
            if not ok:
                raise ValueError(f"{k} has the wrong kind of value")
            out[group][k] = v
    return out
