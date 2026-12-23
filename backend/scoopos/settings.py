"""Shop settings (JSON in the database) and secrets (a private file that no API ever returns)."""
import copy
import re
import json
import os
from pathlib import Path

DEFAULTS = {
    "brand": {"name": "Boomerang Ice Creams", "tagline": "Made fresh. Worth coming back for.", "address": "", "phone": "",
              "gstin": "", "fssai": "", "invoice_prefix": "BM"},
    # Ice cream is taxed at different rates depending on how it is sold. The owner or CA must confirm this.
    "tax": {"rate": 5.0, "inclusive": True, "confirmed": False},
    "hours": {"open": "10:00", "close": "23:00"},
    "owner": {"name": "", "whatsapp": "", "telegram_chat": "", "email": ""},
    "whatsapp": {"phone_number_id": "", "bill_template": "bill_receipt", "report_template": "", "alert_template": "", "lang": "en", "country_code": "91"},
    "telegram": {"enabled": False},
    "smtp": {"host": "", "port": 587, "user": "", "sender": "", "tls": "starttls"},
    "reports": {"eod": True, "weekly": True, "monthly": True, "eod_time": "23:30", "weekly_day": 0,
                "weekly_time": "09:00", "monthly_time": "09:00", "channels": ["whatsapp", "email", "telegram"]},
    "alerts": {"instant": True, "min_severity": "warning", "channels": ["whatsapp", "telegram", "email"], "cooldown_s": 600},
    "voice": {"voice": "af_heart", "voice_hi": "hf_alpha", "speed": 1.0, "languages": ["en", "hi", "ta", "te", "kn", "ml"], "default_lang": "en", "wake_phrase": "hey boomerang", "hands_free": True},
    "camera": {"source": "webcam"},
    "payment": {"upi_id": "", "payee": ""},
    "menu": {"soldout": []},
    # Selling by weight: a tub filled and weighed at the counter. Rates are per 100 g; the tub's own weight is taken off.
    "weight": {"enabled": True, "per100g": 140, "min_g": 50, "max_g": 2000, "tare_g": 0},
    # Cash handling for the counter and the kiosk's "pay at counter" path.
    "cash": {"big_note": 500, "senior_mode": True},
    "hq": {"enabled": False, "url": ""},   # head office for chains: the key lives with the other secrets
    "onboarding": {"done": False},
    "loyalty": {"every": 10, "reward": "A free scoop"},
    "sop": {"listen": True, "notice_acknowledged": False, "window_before_s": 240, "window_after_s": 25},
    "receipt": {"footer": "Thank you! See you again soon.", "send_whatsapp": True},
    "checklists": {
        "opening": ["Cash float counted", "Camera view clear", "Menu board and prices checked"],
        "closing": ["Cash counted and noted", "Counters sanitised", "Bins emptied", "Billing day closed"],
    },
    "staff_notice": "Counter audio is checked for service phrases only. Nothing is recorded or stored.",
}
SECRET_KEYS = ("whatsapp_token", "telegram_token", "smtp_password", "rtsp_url", "hq_key")


def merge(base: dict, patch: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in patch.items():
        if k in out and isinstance(out[k], dict) and isinstance(v, dict):
            out[k] = merge(out[k], v)
        elif k in out:
            out[k] = v
    return out


class Settings:
    def __init__(self, store, data_dir: Path):
        self.store, self.path = store, Path(data_dir) / "secrets.json"
        self._cache: dict | None = None

    def get(self) -> dict:
        if self._cache is None:
            row = self.store.q("SELECT v FROM settings WHERE k='config'")
            self._cache = merge(DEFAULTS, json.loads(row[0]["v"]) if row else {})
        return self._cache

    def update(self, patch: dict) -> dict:
        cfg = merge(self.get(), patch)
        validate(cfg)
        self.store.ins("INSERT INTO settings VALUES('config',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", json.dumps(cfg))
        self._cache = cfg
        self.store.publish("settings")
        return cfg

    def secrets(self) -> dict:
        try:
            return json.loads(self.path.read_text())
        except (OSError, ValueError):
            return {}

    def set_secrets(self, patch: dict):
        data = self.secrets()
        for k, v in patch.items():
            if k in SECRET_KEYS:
                if v:
                    data[k] = v
                else:
                    data.pop(k, None)
        tmp = self.path.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(data, f)
        os.replace(tmp, self.path)

    def secret(self, key: str) -> str:
        return self.secrets().get(key, "")

    def public(self) -> dict:
        s = self.secrets()
        return {**self.get(), "secrets_set": {k: bool(s.get(k)) for k in SECRET_KEYS}}


HHMM = __import__("re").compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def validate(cfg: dict):
    """Raise ValueError with a plain message for anything that would break the shop later."""
    t = cfg["tax"]
    upi = cfg["payment"]["upi_id"].strip()
    if upi and not re.fullmatch(r"[A-Za-z0-9.\-_]{2,64}@[A-Za-z][A-Za-z0-9]{1,30}", upi):
        raise ValueError("UPI ID must look like shopname@bank")
    if not isinstance(cfg["menu"]["soldout"], list) or any(not isinstance(x, str) for x in cfg["menu"]["soldout"]):
        raise ValueError("Sold-out list must be a list of flavours")
    if not set(cfg["voice"]["languages"]) <= {"en", "hi", "ta", "te", "kn", "ml"} or not cfg["voice"]["languages"]:
        raise ValueError("Pick English, Hindi or both")
    if cfg["hq"]["url"]:
        from .sync import valid_url
        cfg["hq"]["url"] = valid_url(cfg["hq"]["url"])
    w = cfg["weight"]
    if not 1 <= int(w["per100g"]) <= 3000 or not 10 <= int(w["min_g"]) < int(w["max_g"]) <= 10000 or not 0 <= int(w["tare_g"]) <= 2000:
        raise ValueError("Weight settings look wrong: rate 1 to 3000 per 100 g, smallest 10 g, tub weight 0 to 2000 g")
    if not 100 <= int(cfg["cash"]["big_note"]) <= 20000:
        raise ValueError("Large-note check must be between 100 and 20000 rupees")
    if not 2 <= int(cfg["loyalty"]["every"]) <= 50:
        raise ValueError("Loyalty reward must come every 2 to 50 visits")
    if not 0 <= float(t["rate"]) <= 28:
        raise ValueError("GST rate must be between 0 and 28")
    for key, label in (("hours", None), ("reports", None)):
        for k, v in cfg[key].items():
            if k.endswith("time") or k in ("open", "close"):
                if not HHMM.match(str(v)):
                    raise ValueError("Times must look like 09:30")
    if cfg["hours"]["open"] == cfg["hours"]["close"]:
        raise ValueError("Opening and closing time cannot be the same")
    if not 0 <= int(cfg["reports"]["weekly_day"]) <= 6:
        raise ValueError("Pick a weekday")
    for group in (cfg["reports"]["channels"], cfg["alerts"]["channels"]):
        if not set(group) <= {"whatsapp", "telegram", "email"}:
            raise ValueError("Unknown channel")
    if cfg["alerts"]["min_severity"] not in ("warning", "critical"):
        raise ValueError("Alert level must be warning or critical")
    if not 0.8 <= float(cfg["voice"]["speed"]) <= 1.3:
        raise ValueError("Voice speed must be between 0.8 and 1.3")
    if cfg["smtp"]["tls"] not in ("starttls", "ssl", "none"):
        raise ValueError("Pick a mail security mode")
    int(cfg["smtp"]["port"])
    if not cfg["brand"]["name"].strip() or len(cfg["brand"]["name"]) > 60:
        raise ValueError("Shop name is needed")
    gst = cfg["brand"]["gstin"].strip().upper()
    if gst and not __import__("re").fullmatch(r"\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]", gst):
        raise ValueError("That GSTIN does not look right. It has 15 letters and numbers.")
    cfg["brand"]["gstin"] = gst
    for k, v in list(cfg["checklists"].items()):
        cfg["checklists"][k] = [x.strip() for x in v if x.strip()][:12]
