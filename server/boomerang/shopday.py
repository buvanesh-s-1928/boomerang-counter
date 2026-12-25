"""Running the shop day by day: what is left in each tub, who was at the counter, what a month of sales says, and a sample month to show it with."""
import json
import random
import secrets
from datetime import datetime, timedelta
from itertools import combinations

from . import billing
from .db import Db
from .menu import Menu

FULL_G = 4000
SLOT_S = 300
WEEKDAYS = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"]


def weigh(g: float) -> str:
    return f"{g / 1000:.1f} kg" if g >= 1000 else f"{round(g)} g"


class ShopDay:
    def __init__(self, db: Db, menu: Menu, clock):
        self.db, self.menu, self.clock = db, menu, clock

    # --- stock ---
    def stock(self) -> dict[str, int]:
        return {r["flavour"]: r["left_g"] for r in self.db.q("SELECT flavour, left_g FROM stock")}

    def fill(self, fid: str, grams: int):
        self.db.ins("INSERT INTO stock(flavour,left_g) VALUES(?,?) ON CONFLICT(flavour) DO UPDATE SET left_g=excluded.left_g", fid, grams)

    def sold(self, lines: list[dict]):
        """A mixed tub takes an equal share from each flavour. Flavours nobody has counted yet are left alone."""
        for l in lines:
            for f in l["flavours"]:
                self.db.ins("UPDATE stock SET left_g=MAX(0, left_g-?) WHERE flavour=?", round(l["grams"] / len(l["flavours"])), f)

    # --- the team ---
    def watched(self, staff_id: int, here: float, phone: float, away: float):
        """What the team camera saw since its last report, in seconds, added to the five minutes it happened in."""
        self.db.ins("""INSERT INTO watched(slot,staff_id,here,phone,away) VALUES(?,?,?,?,?)
                       ON CONFLICT(slot,staff_id) DO UPDATE SET here=here+excluded.here, phone=phone+excluded.phone, away=away+excluded.away""",
                    int(self.clock() // SLOT_S), staff_id, here, phone, away)

    def team(self, a: float, z: float) -> dict:
        """One day: the counter in five-minute pieces, and each person who was signed in."""
        rows = self.db.q("SELECT * FROM watched WHERE slot>=? AND slot<? ORDER BY slot", int(a // SLOT_S), int(z // SLOT_S))
        slots, people = {}, {}
        for r in rows:
            for box in (slots.setdefault(r["slot"], {"ts": r["slot"] * SLOT_S, "here": 0, "phone": 0, "away": 0}), people.setdefault(r["staff_id"], {"here": 0, "phone": 0, "away": 0})):
                for k in ("here", "phone", "away"):
                    box[k] += r[k]
        for b in self.db.q("SELECT staff_id, COUNT(*) bills, SUM(total) total FROM bills WHERE status='paid' AND sample=0 AND ts>=? AND ts<? AND staff_id IS NOT NULL GROUP BY staff_id", a, z):
            people.setdefault(b["staff_id"], {"here": 0, "phone": 0, "away": 0}).update(bills=b["bills"], total=b["total"])
        names = {r["id"]: r["name"] for r in self.db.q("SELECT id, name FROM staff")}
        return {"slots": list(slots.values()), "people": [{"id": i, "name": names.get(i, "Someone"), "bills": 0, "total": 0, **p} for i, p in people.items()]}

    # --- a month of sales ---
    def month(self, days=30) -> dict:
        now = datetime.fromtimestamp(self.clock())
        first = (now - timedelta(days=days - 1)).replace(hour=0, minute=0, second=0, microsecond=0)
        rows = [{**r, "items": json.loads(r["items"]), "at": datetime.fromtimestamp(r["ts"])}
                for r in self.db.q("SELECT ts,items,grams,total,sample FROM bills WHERE status='paid' AND ts>=? AND ts<=? ORDER BY ts", first.timestamp(), self.clock())]
        per = {f"{first + timedelta(days=d):%Y-%m-%d}": 0 for d in range(days)}
        week, open_days, hours, sold, pairs = [0] * 7, [set() for _ in range(7)], [0] * 24, {}, {}
        for r in rows:
            d = f"{r['at']:%Y-%m-%d}"
            per[d] = per.get(d, 0) + r["total"]
            week[r["at"].weekday()] += r["total"]
            open_days[r["at"].weekday()].add(d)
            hours[r["at"].hour] += r["total"]
            for i in r["items"]:
                for f in i["flavours"]:
                    sold[f] = sold.get(f, 0) + i["grams"] / len(i["flavours"])
                for p in combinations(sorted(set(i["flavours"])), 2):
                    pairs[p] = pairs.get(p, 0) + 1
        name = lambda f: self.menu.by_id[f]["name"]
        sold = {f: g for f, g in sold.items() if f in self.menu.by_id}
        pairs = {p: n for p, n in pairs.items() if all(f in self.menu.by_id for f in p)}
        busy_days = sum(1 for v in per.values() if v)
        left = self.stock()
        ends = sorted(((left[f] / (g / busy_days), f) for f, g in sold.items() if f in left and g and busy_days), key=lambda x: x[0])
        says = []
        if busy_days >= 7:         # fewer days than this say nothing worth acting on
            avg = [week[d] / len(open_days[d]) if open_days[d] else 0 for d in range(7)]
            best = max(range(7), key=lambda d: avg[d])
            usual = sum(per.values()) / busy_days
            says.append({"flavour": None, "text": f"{WEEKDAYS[best]} bring in {round((avg[best] / usual - 1) * 100)}% more than a usual day. Put your quickest person on."})
            top = max(range(24), key=lambda h: hours[h])
            says.append({"flavour": None, "text": f"{(top - 1) % 12 + 1} {'am' if top < 12 else 'pm'} to {top % 12 + 1} {'am' if top + 1 < 12 else 'pm'} is your busiest hour, with {round(hours[top] / max(1, sum(hours)) * 100)}% of all sales."})
            if pairs and max(pairs.values()) >= 5:
                a, b = max(pairs, key=pairs.get)
                says.append({"flavour": a, "text": f"{name(a)} and {name(b)} go into the same cup most often, {pairs[(a, b)]} times. Put them side by side."})
            slow = min((f for f in (x["id"] for x in self.menu.all) if self.menu.sellable(f)), key=lambda f: sold.get(f, 0), default=None)
            if slow:
                says.append({"flavour": slow, "text": f"{name(slow)} sells least, {weigh(sold.get(slow, 0))} in {days} days. Try a new one in its place."})
        return {"days": [{"day": d, "total": t} for d, t in per.items()], "total": sum(per.values()), "bills": len(rows), "grams": sum(r["grams"] for r in rows),
                "top": [{"id": f, "name": name(f), "color": self.menu.by_id[f]["color"], "grams": round(g)} for f, g in sorted(sold.items(), key=lambda x: -x[1])[:8]],
                "ending": [{"id": f, "name": name(f), "color": self.menu.by_id[f]["color"], "left": left[f], "days": round(d, 1)} for d, f in ends if d < 3][:5],
                "says": says, "sample": any(r["sample"] for r in rows)}

    # --- the sample month ---
    def add_sample(self, rate: int, tax: dict):
        """Thirty made-up days ending yesterday, marked as samples everywhere they show. They never use up a real bill number."""
        self.drop_sample()
        r, now = random.Random(28), datetime.fromtimestamp(self.clock())
        on = [f["id"] for f in self.menu.all if self.menu.sellable(f["id"])]
        love = {f: r.uniform(.25, 1) * (2.6 if f in ("mango", "cookies", "strawberry", "dark", "kesarpista") else 1) for f in on}
        friends = [("mango", "coconut"), ("strawberry", "vanilla"), ("dark", "hazelnut"), ("kesarpista", "rose")]
        crowd = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 4, 5, 5, 6, 7, 8, 9, 11, 13, 12, 6, 0]
        seq = 0
        self.db.ins("BEGIN IMMEDIATE")
        try:
            for back in range(30, 0, -1):
                day = (now - timedelta(days=back)).replace(minute=0, second=0, microsecond=0)
                n = round(r.gauss(44, 6) * [.8, .82, .86, .92, 1.1, 1.5, 1.62][day.weekday()] * (1 + (30 - back) * .006))
                for at in sorted(day.replace(hour=r.choices(range(24), crowd)[0], minute=r.randrange(60), second=r.randrange(60)).timestamp() for _ in range(max(8, n))):
                    lines = []
                    for _ in range(r.choices((1, 2, 3), (75, 20, 5))[0]):
                        pair = r.choice(friends)
                        fl = list(pair) if r.random() < .28 and all(p in on for p in pair) else list(dict.fromkeys(r.choices(on, [love[f] for f in on], k=r.choices((1, 2, 3), (60, 30, 10))[0])))
                        g = max(60, round(r.gauss(105 + 45 * len(fl), 26)))
                        names = [self.menu.by_id[f]["name"] for f in fl]
                        lines.append({"flavours": fl, "names": names, "label": ", ".join(names), "grams": g, "rate": rate, "price": max(1, billing.half_up(g * rate / 100)), "source": "test"})
                    c, seq = billing.compute(lines, tax), seq + 1
                    self.db.ins("""INSERT INTO bills(ts,fy,seq,bill_no,items,grams,total,tax_rate,subtotal_p,tax_p,cgst_p,sgst_p,round_p,payment,staff_id,token,sample) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)""",
                                at, "sample", seq, f"SAMPLE/{seq:05d}", json.dumps(lines), sum(l["grams"] for l in lines), c["total"], tax["rate"], c["subtotal_p"], c["tax_p"], c["cgst_p"], c["sgst_p"], c["round_p"],
                                "demo", None, "sample-" + secrets.token_urlsafe(18))
            self.db.ins("COMMIT")
        except Exception:
            self.db.ins("ROLLBACK")
            raise

    def drop_sample(self):
        self.db.ins("DELETE FROM bills WHERE sample=1")
