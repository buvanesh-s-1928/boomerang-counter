"""Sends this branch's daily summary to head office. Only totals leave the shop: no video, audio or customer phone numbers."""
import json
import re
from datetime import datetime, timedelta
from urllib.parse import urlsplit

LOCAL = re.compile(r"^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)")


def valid_url(url: str) -> str:
    u = urlsplit(url.strip())
    if u.scheme not in ("https", "http") or not u.hostname:
        raise ValueError("Head office address must look like https://hq.example.com")
    if u.scheme == "http" and not LOCAL.match(u.hostname):
        raise ValueError("Use https for a head office on the internet. Plain http is only for the same network.")
    return f"{u.scheme}://{u.netloc}"


class HqSync:
    def __init__(self, store, settings, reports, http):
        self.store, self.settings, self.reports, self.http = store, settings, reports, http
        self.last_ok: float | None = None
        self.last_error = ""

    def configured(self) -> bool:
        c = self.settings.get()["hq"]
        return bool(c["enabled"] and c["url"] and self.settings.secret("hq_key"))

    def snapshot(self, day: datetime) -> dict:
        t0, t1 = day.replace(hour=0, minute=0, second=0, microsecond=0), day.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)
        r = self.reports.build("eod", t0.timestamp(), t1.timestamp(), t0.strftime("%A %d %B"))
        s, st, ds = r["sales"], self.store, t0.strftime("%Y-%m-%d")
        o = st.q("SELECT COUNT(*) n, COALESCE(SUM(upsold),0) u FROM orders WHERE ts>=? AND ts<? AND status!='cancelled'", t0.timestamp(), t1.timestamp())[0]
        hours: dict[int, float] = {}
        for b in st.q("SELECT ts, total FROM bills WHERE status='paid' AND ts>=? AND ts<?", t0.timestamp(), t1.timestamp()):
            h = datetime.fromtimestamp(b["ts"]).hour
            hours[h] = hours.get(h, 0) + b["total"]
        close = st.q("SELECT diff FROM drawer WHERE kind='close' AND day=?", ds)
        past = t0.date() < datetime.fromtimestamp(st.clock()).date()
        diff = close[0]["diff"] if close else 0
        cash_sales = st.q("SELECT COALESCE(SUM(total),0) n FROM bills WHERE payment='cash' AND status='paid' AND ts>=? AND ts<?", t0.timestamp(), t1.timestamp())[0]["n"]
        return {"day": ds, "sales": s["sales"], "bills": s["bills"], "avg": s["avg"], "voids": s["voids"], "void_amount": s["void_amount"],
                "orders": o["n"], "addon_orders": o["u"], "upsell": r["orders"]["upsell_pct"], "sop": r["score"],
                "checkpoints": [{"key": c["key"], "name": c["name"], "score": c["score"]} for c in r["checkpoints"]],
                "alerts": r["incidents"]["total"], "critical": r["incidents"]["critical"], "at_risk": r["incidents"]["at_risk"],
                "routines_done": r["routines"]["done"], "routines_total": r["routines"]["total"],
                "cash": {"counted": 1 if close else 0, "diff": diff, "off": abs(diff or 0) > 20, "missing": bool(past and cash_sales > 0 and not close)},
                "hours": hours, "top": s["top"], "staff": [{"name": x["name"], "bills": x["bills"], "sales": x["sales"], "script": x["script"]} for x in r["staff"]]}

    async def push(self, days: int = 3) -> dict:
        """Sends the last few days (late bills and retries are then picked up). Safe to call again: HQ replaces the same day."""
        if not self.configured():
            return {"ok": False, "error": "Head office is not set up"}
        now = datetime.fromtimestamp(self.store.clock())
        body = {"days": [self.snapshot(now - timedelta(days=i)) for i in range(days)]}
        try:
            r = await self.http.post(self.settings.get()["hq"]["url"] + "/api/ingest", content=json.dumps(body), timeout=15,
                                     headers={"Authorization": "Bearer " + self.settings.secret("hq_key"), "Content-Type": "application/json"})
            if r.status_code != 200:
                raise RuntimeError("Head office said: " + (r.json().get("detail", "error") if r.headers.get("content-type", "").startswith("application/json") else str(r.status_code)))
            self.last_ok, self.last_error = self.store.clock(), ""
        except Exception as e:   # the shop keeps working offline; we try again in a few minutes
            self.last_error = str(e)[:200] or e.__class__.__name__
            return {"ok": False, "error": self.last_error}
        return {"ok": True}

    def status(self) -> dict:
        return {"configured": self.configured(), "last_ok": self.last_ok, "error": self.last_error}
