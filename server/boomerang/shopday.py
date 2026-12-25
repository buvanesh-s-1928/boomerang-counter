"""Running the shop day by day: what is left in each tub, the daily routine, what a month of sales says, and a sample month to show it with."""
import json
import random
import secrets
from datetime import datetime, timedelta
from itertools import combinations

from . import billing
from .db import Db
from .menu import Menu

FULL_G = 4000
ROUTINE = {
    "opening": [("fridge", "Freezers at −18 °C or colder"), ("clean", "Counter, scoops and scale wiped down"), ("dip", "Fresh water in the scoop well"),
                ("scale", "Scale reads zero when empty"), ("cups", "Tubs, spoons and napkins filled up"), ("labels", "Flavour and allergen labels in place")],
    "closing": [("lids", "Lids on every tub"), ("wash", "Scoops and trays washed and dried"), ("floor", "Floor mopped and bins emptied"),
                ("cash", "Cash counted against the day’s bills"), ("doors", "Freezer doors shut tight"), ("lights", "Lights off and door locked")],
}
ITEMS = {i for part in ROUTINE.values() for i, _ in part}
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

    # --- routine ---
    def today(self) -> str:
        return f"{datetime.fromtimestamp(self.clock()):%Y-%m-%d}"

    def routine(self) -> dict:
        done = {r["item"]: r for r in self.db.q("SELECT c.item, c.ts, s.name staff FROM checks c LEFT JOIN staff s ON s.id=c.staff_id WHERE c.day=?", self.today())}
        return {"lists": {k: [{"id": i, "text": t, "done": done.get(i)} for i, t in v] for k, v in ROUTINE.items()},
                "temps": self.db.q("SELECT t.ts, t.celsius, s.name staff FROM temps t LEFT JOIN staff s ON s.id=t.staff_id ORDER BY t.ts DESC LIMIT 14")}

    def check(self, item: str, done: bool, staff_id: int):
        if item not in ITEMS:
            raise ValueError("That is not on the list")
        self.db.ins("DELETE FROM checks WHERE day=? AND item=?", self.today(), item)
        if done:
            self.db.ins("INSERT INTO checks(day,item,ts,staff_id) VALUES(?,?,?,?)", self.today(), item, self.clock(), staff_id)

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
                says.append({"flavour": a, "text": f"{name(a)} and {name(b)} go into the same tub most often, {pairs[(a, b)]} times. Put them side by side."})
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
