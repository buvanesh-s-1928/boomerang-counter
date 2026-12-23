"""Owner digests: end of day, weekly and monthly. Built from the database, rendered as text (WhatsApp, Telegram) and HTML (email)."""
import html
import json
from collections import Counter
from datetime import datetime, timedelta

from . import rules
from .menu import FLAVOURS

KIND_NAMES = {"eod": "Daily summary", "weekly": "Weekly summary", "monthly": "Monthly summary"}
ISSUE_NAMES = {"LATE_GREETING": "Late greetings", "STAFF_PHONE_VIOLATION": "Phone use at counter", "EMPTY_COUNTER": "Counter left empty",
               "UNBILLED_HANDOVER": "Items given without a bill", "THERMAL": "Freezer or cabinet too warm", "MISSED_SCRIPT": "Service script skipped",
               "CHECKLIST_MISSED": "Routine not finished", "BILL_VOID": "Voided bills", "LOW_HOSPITALITY": "Low service score", "MIC_OFFLINE": "Counter microphone off", "CASH_MISMATCH": "Cash drawer did not match"}
FLAVOUR_NAMES = {f["name"] for f in FLAVOURS}


def inr(n) -> str:
    """Indian digit grouping: 1,23,456."""
    n = int(round(n))
    s = str(abs(n))
    if len(s) > 3:
        head, tail, parts = s[:-3], s[-3:], []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        s = ",".join(([head] if head else []) + parts + [tail])
    return ("-" if n < 0 else "") + "₹" + s


def pct_change(now, before):
    return None if not before else round((now - before) / before * 100)


class Reports:
    def __init__(self, store, settings, notify):
        self.store, self.settings, self.notify = store, settings, notify
        self.installed = store.installed()

    # --- numbers ---
    def _sales(self, t0, t1):
        bills = self.store.q("SELECT * FROM bills WHERE ts>=? AND ts<? ORDER BY ts", t0, t1)
        paid = [b for b in bills if b["status"] == "paid"]
        void = [b for b in bills if b["status"] == "void"]
        flavours, by_pay, hours = Counter(), Counter(), Counter()
        for b in paid:
            by_pay[b["payment"]] += b["total"]
            hours[datetime.fromtimestamp(b["ts"]).hour] += b["total"]
            for it in json.loads(b["items"] or "[]"):
                for f in it.get("flavours", []):
                    flavours[f] += int(it.get("qty", 1))
        names = {f["id"]: f["name"] for f in FLAVOURS}
        return {"bills": len(paid), "sales": sum(b["total"] for b in paid), "tax": sum(b["tax_p"] for b in paid) / 100,
                "avg": round(sum(b["total"] for b in paid) / len(paid)) if paid else 0,
                "by_payment": dict(by_pay), "voids": len(void), "void_amount": sum(b["total"] for b in void),
                "top": [{"name": names.get(k, k), "count": n} for k, n in flavours.most_common(3)],
                "peak_hour": max(hours, key=hours.get) if hours else None}

    def _staff(self, t0, t1):
        rows = self.store.q("""SELECT s.id, s.name, COUNT(b.id) bills, COALESCE(SUM(b.total),0) sales FROM staff s
                               LEFT JOIN bills b ON b.staff_id=s.id AND b.status='paid' AND b.ts>=? AND b.ts<? WHERE s.active=1 AND s.role='staff' GROUP BY s.id""", t0, t1)
        for r in rows:
            sc = self.store.q("SELECT AVG(score) a, COUNT(*) n FROM sop_results WHERE staff_id=? AND ts>=? AND ts<?", r["id"], t0, t1)[0]
            r["script"] = round(sc["a"]) if sc["a"] is not None else None
            r["incidents"] = self.store.q("SELECT COUNT(*) n FROM incidents WHERE staff_id=? AND ts>=? AND ts<? AND status!='dismissed' AND kind!='BILL_VOID'", r["id"], t0, t1)[0]["n"]
        return sorted(rows, key=lambda r: -r["sales"])

    def _cash(self, t0, t1, kind):
        """What the till count said. A mismatch is anything over Rs 20, the same line the counter uses to alert."""
        d0, d1 = datetime.fromtimestamp(t0).strftime("%Y-%m-%d"), datetime.fromtimestamp(t1).strftime("%Y-%m-%d")
        rows = self.store.q("SELECT day, diff FROM drawer WHERE kind='close' AND day>=? AND day<? ORDER BY day", d0, d1)
        cash_sales = self.store.q("SELECT COALESCE(SUM(total),0) n FROM bills WHERE payment='cash' AND status='paid' AND ts>=? AND ts<?", t0, t1)[0]["n"]
        return {"counted": len(rows), "net": sum(r["diff"] or 0 for r in rows), "cash_sales": cash_sales,
                "off": [{"day": r["day"], "diff": r["diff"]} for r in rows if abs(r["diff"] or 0) > 20],
                "missing": kind == "eod" and cash_sales > 0 and not rows}

    def build(self, kind: str, t0: float, t1: float, label: str, partial=False) -> dict:
        span = t1 - t0
        sales = self._sales(t0, t1)
        before = self._sales(t0 - span, t0)
        score = self.store._score(datetime.fromtimestamp(t0), datetime.fromtimestamp(t1))
        incs = self.store.q("SELECT * FROM incidents WHERE ts>=? AND ts<? AND status!='dismissed' AND source!='sample' ORDER BY ts", t0, t1)
        kinds = Counter(i["kind"] for i in incs if i["kind"] != "BILL_VOID")
        orders = self.store.q("SELECT COUNT(*) n, COALESCE(SUM(offered),0) o, COALESCE(SUM(upsold),0) u FROM orders WHERE ts>=? AND ts<? AND status!='cancelled'", t0, t1)[0]
        ck = self.store.q("SELECT kind, ok FROM checklist_eval WHERE day>=? AND day<?", datetime.fromtimestamp(t0).strftime("%Y-%m-%d"), datetime.fromtimestamp(t1).strftime("%Y-%m-%d"))
        scored = self.store.q("SELECT COUNT(*) n FROM sop_results WHERE ts>=? AND ts<?", t0, t1)[0]["n"]
        return {"kind": kind, "title": KIND_NAMES[kind], "label": label, "partial": partial, "t0": t0, "t1": t1, "sales": sales,
                "sales_change": pct_change(sales["sales"], before["sales"]), "cash": self._cash(t0, t1, kind), "score": score["total"], "checkpoints": score["checkpoints"],
                "incidents": {"total": len(incs), "critical": sum(i["severity"] == "critical" for i in incs), "open": sum(i["status"] == "open" for i in incs),
                              "by_kind": [{"name": ISSUE_NAMES.get(k, k.replace("_", " ").title()), "count": n} for k, n in kinds.most_common()],
                              "at_risk": sum(i["amount"] for i in incs if i["kind"] == "UNBILLED_HANDOVER")},
                "orders": {"count": orders["n"], "upsell_pct": round(orders["u"] / orders["o"] * 100) if orders["o"] else None},
                "staff": self._staff(t0, t1), "routines": {"done": sum(r["ok"] == 1 for r in ck), "total": sum(r["ok"] >= 0 for r in ck)},
                "script_coverage": {"scored": scored, "bills": sales["bills"]},
                "outbox_failed": self.store.q("SELECT COUNT(*) n FROM outbox WHERE status='failed' AND ts>=? AND ts<?", t0, t1)[0]["n"]}

    # --- wording ---
    def headline(self, r) -> str:
        s, bits = r["sales"], []
        if s["bills"] == 0:
            return "No sales were billed."
        bits.append(f"{inr(s['sales'])} from {s['bills']} bills")
        if r["sales_change"] is not None:
            bits.append(f"{'up' if r['sales_change'] >= 0 else 'down'} {abs(r['sales_change'])}% on the {'day' if r['kind'] == 'eod' else 'period'} before")
        return ", ".join(bits) + "."

    def cash_lines(self, r) -> list[str]:
        c = r["cash"]
        if c["missing"]:
            return [f"⚠ The cash drawer was not counted at closing. Cash sales were {inr(c['cash_sales'])}."]
        if not c["counted"]:
            return []
        if r["kind"] == "eod":
            d = c["off"][0]["diff"] if c["off"] else (c["net"] if c["net"] else 0)
            return ["Cash drawer matched the bills." if not c["off"] and abs(d) <= 20 else f"⚠ Cash drawer was {inr(abs(d))} {'short' if d < 0 else 'over'}."]
        bad = [f"{x['day']} {inr(abs(x['diff']))} {'short' if x['diff'] < 0 else 'over'}" for x in c["off"]]
        return [f"Cash drawer counted on {c['counted']} day(s)" + (f"; off on {', '.join(bad)}." if bad else ", all matched.")]

    def text(self, r) -> str:
        brand = self.settings.get()["brand"]["name"]
        s, inc = r["sales"], r["incidents"]
        L = [f"📊 {brand}", f"{r['title']}: {r['label']}" + (" (so far)" if r["partial"] else ""), "", self.headline(r)]
        if s["bills"]:
            pay = ", ".join(f"{k.upper()} {inr(v)}" for k, v in s["by_payment"].items())
            L.append(f"Average bill {inr(s['avg'])}. {pay}.")
            if s["top"]:
                L.append("Best sellers: " + ", ".join(f"{t['name']} ({t['count']})" for t in s["top"]) + ".")
        if r["score"] is not None:
            weak = min((c for c in r["checkpoints"] if c["score"] is not None), key=lambda c: c["score"], default=None)
            L += ["", f"SOP score {r['score']} out of 100." + (f" Weakest: {weak['name']} at {weak['score']}." if weak and weak["score"] < 90 else " All checkpoints are healthy.")]
        L.append("")
        if inc["total"]:
            L.append(f"Alerts: {inc['total']}" + (f", {inc['critical']} critical" if inc["critical"] else "") + (f", {inc['open']} not reviewed yet" if inc["open"] else "") + ".")
            for k in inc["by_kind"][:5]:
                L.append(f"  • {k['name']}: {k['count']}")
            if inc["at_risk"]:
                L.append(f"Items given without a bill were worth {inr(inc['at_risk'])}.")
        else:
            L.append("No alerts. A clean run.")
        L += self.cash_lines(r)
        if s["voids"]:
            L.append(f"Voided bills: {s['voids']} ({inr(s['void_amount'])}).")
        ranked = [x for x in r["staff"] if x["bills"]]
        if ranked and r["kind"] != "eod":
            L += ["", "Team:"] + [f"  • {x['name']}: {inr(x['sales'])}, {x['bills']} bills" + (f", script {x['script']}%" if x["script"] is not None else "") for x in ranked[:5]]
        if r["routines"]["total"]:
            L.append(f"Opening and closing routines done on time: {r['routines']['done']} of {r['routines']['total']}.")
        if r["outbox_failed"]:
            L.append(f"⚠ {r['outbox_failed']} message(s) could not be delivered. Check Settings.")
        return "\n".join(L)

    def html(self, r) -> str:
        e, s = html.escape, r["sales"]
        rows = "".join(f"<tr><td>{e(c['name'])}</td><td align=right><b>{'-' if c['score'] is None else c['score']}</b></td></tr>" for c in r["checkpoints"])
        return f"""<div style="font:15px/1.5 -apple-system,Segoe UI,sans-serif;max-width:560px;margin:auto;color:#0b1b33">
<h2 style="margin:0">{e(self.settings.get()['brand']['name'])}</h2><p style="margin:0 0 16px;color:#5b6b82">{e(r['title'])}: {e(r['label'])}</p>
<p style="font-size:22px;margin:0"><b>{e(self.headline(r))}</b></p>
<p>SOP score <b>{r['score'] if r['score'] is not None else '-'}</b> out of 100.</p><table width=100% cellpadding=6 style="border-top:1px solid #dde3ec">{rows}</table>
<pre style="font:14px/1.5 -apple-system,Segoe UI,sans-serif;white-space:pre-wrap;background:#f4f7fb;padding:12px;border-radius:8px">{e(self.text(r))}</pre></div>"""

    def wa_params(self, r) -> list[str]:
        s, inc = r["sales"], r["incidents"]
        return [r["title"] + ": " + r["label"], self.headline(r), f"SOP score {r['score'] if r['score'] is not None else 'n/a'}",
                f"{inc['total']} alerts" + (f", {inc['critical']} critical" if inc["critical"] else ""), f"Average bill {inr(s['avg'])}"]

    # --- periods and schedule ---
    @staticmethod
    def day_span(d: datetime):
        a = d.replace(hour=0, minute=0, second=0, microsecond=0)
        return a, a + timedelta(days=1)

    def periods(self, now: datetime):
        """Digests that should exist by now: (kind, key, due time, start, end, label)."""
        c = self.settings.get()["reports"]
        out = []
        if c["eod"]:
            hh, mm = map(int, c["eod_time"].split(":"))
            for back in (0, 1):
                d = now - timedelta(days=back)
                a, b = self.day_span(d)
                out.append(("eod", a.strftime("%Y-%m-%d"), a.replace(hour=hh, minute=mm), a, b, a.strftime("%A %d %B")))
        if c["weekly"]:
            hh, mm = map(int, c["weekly_time"].split(":"))
            this_week = self.day_span(now)[0] - timedelta(days=now.weekday())
            for back in (0, 1):
                start = this_week - timedelta(weeks=back + 1)
                due = (start + timedelta(weeks=1) + timedelta(days=c["weekly_day"])).replace(hour=hh, minute=mm)
                end = start + timedelta(weeks=1)
                iso = start.isocalendar()
                out.append(("weekly", f"{iso[0]}-W{iso[1]:02d}", due, start, end, f"{start.strftime('%d %b')} to {(end - timedelta(days=1)).strftime('%d %b')}"))
        if c["monthly"]:
            hh, mm = map(int, c["monthly_time"].split(":"))
            first = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
            for back in (0, 1):
                end = first
                for _ in range(back):
                    end = (end - timedelta(days=1)).replace(day=1)
                start = (end - timedelta(days=1)).replace(day=1)
                out.append(("monthly", start.strftime("%Y-%m"), end.replace(hour=hh, minute=mm), start, end, start.strftime("%B %Y")))
        return out

    def run_due(self) -> list[str]:
        sent, now = [], datetime.fromtimestamp(self.store.clock())
        for kind, key, due, a, b, label in self.periods(now):
            if due.timestamp() > now.timestamp() or b.timestamp() <= self.installed:
                continue
            if self.store.q("SELECT 1 FROM report_log WHERE kind=? AND period=?", kind, key):
                continue
            if not any(self.notify.configured().values()):
                return sent   # nothing to send through yet; try again once a channel is set up
            if self.deliver(self.build(kind, a.timestamp(), min(b.timestamp(), self.store.clock()), label), key):
                sent.append(f"{kind}:{key}")
        return sent

    def deliver(self, r, key=None) -> bool:
        c = self.settings.get()
        used = self.notify.to_owner("report", self.text(r), c["reports"]["channels"], subject=f"{c['brand']['name']}: {r['title']}, {r['label']}",
                                    html=self.html(r), template=c["whatsapp"]["report_template"] or None, params=self.wa_params(r))
        if key and used:
            self.store.ins("INSERT OR IGNORE INTO report_log VALUES(?,?,?)", r["kind"], key, self.store.clock())
        return bool(used)

    def today(self) -> dict:
        now = datetime.fromtimestamp(self.store.clock())
        a, b = self.day_span(now)
        return self.build("eod", a.timestamp(), b.timestamp(), a.strftime("%A %d %B"), partial=True)

    def send_now(self) -> bool:
        return self.deliver(self.today())
