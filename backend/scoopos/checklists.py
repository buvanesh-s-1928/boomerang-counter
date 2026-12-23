"""Opening and closing routines with deadlines. Staff tick each item; the owner hears if a routine is late or missed."""
from datetime import datetime, timedelta

GRACE = {"opening": 20, "closing": 45}   # minutes after opening / closing time
REMIND = 10                               # minutes before the deadline


class Checklists:
    def __init__(self, store, settings, notify):
        self.store, self.settings, self.notify = store, settings, notify
        self.reminded: set[tuple[str, str]] = set()

    def day(self, ts=None) -> str:
        return datetime.fromtimestamp(ts or self.store.clock()).strftime("%Y-%m-%d")

    def times(self, day: str, kind: str) -> tuple[float, float]:
        """(opens at, deadline) for this routine on this date."""
        h = self.settings.get()["hours"]
        hh, mm = map(int, h["open" if kind == "opening" else "close"].split(":"))
        base = datetime.strptime(day, "%Y-%m-%d").replace(hour=hh, minute=mm)
        return base.timestamp(), (base + timedelta(minutes=GRACE[kind])).timestamp()

    def items(self, kind):
        return self.settings.get()["checklists"][kind]

    def status(self, day=None) -> dict:
        day = day or self.day()
        done = {(r["kind"], r["item"]): r for r in self.store.q(
            "SELECT l.kind,l.item,l.ts,s.name FROM checklist_log l LEFT JOIN staff s ON s.id=l.staff_id WHERE l.day=?", day)}
        out = {}
        for kind in ("opening", "closing"):
            _, due = self.times(day, kind)
            out[kind] = {"due": due, "items": [{"text": t, "done": (kind, t) in done, "by": done[(kind, t)]["name"] if (kind, t) in done else None,
                                                "ts": done[(kind, t)]["ts"] if (kind, t) in done else None} for t in self.items(kind)]}
            out[kind]["complete"] = all(i["done"] for i in out[kind]["items"])
        return out

    def tick_item(self, kind: str, item: str, staff_id: int, done=True) -> bool:
        if kind not in GRACE or item not in self.items(kind):
            raise ValueError("That item is not on the list")
        day = self.day()
        if done:
            self.store.ins("INSERT OR IGNORE INTO checklist_log(day,kind,item,staff_id,ts) VALUES(?,?,?,?,?)", day, kind, item, staff_id, self.store.clock())
        else:
            self.store.ins("DELETE FROM checklist_log WHERE day=? AND kind=? AND item=?", day, kind, item)
        self.store.publish("changed")
        return True

    def tick(self):
        """Run every few seconds: remind before the deadline, judge after it."""
        now, day = self.store.clock(), self.day()
        status = self.status(day)
        brand = self.settings.get()["brand"]["name"]
        for kind in ("opening", "closing"):
            start, due = self.times(day, kind)
            if now < start - 3600 or status[kind]["complete"] and self.store.q("SELECT 1 FROM checklist_eval WHERE day=? AND kind=?", day, kind):
                continue
            left = [i["text"] for i in status[kind]["items"] if not i["done"]]
            if self.store.q("SELECT 1 FROM checklist_eval WHERE day=? AND kind=?", day, kind):
                continue
            if due <= self.store.installed():   # the shop opened after this deadline: nothing to judge
                self.store.ins("INSERT INTO checklist_eval(day,kind,ts,ok) VALUES(?,?,?,-1)", day, kind, now)
            elif status[kind]["complete"]:
                self.store.ins("INSERT INTO checklist_eval(day,kind,ts,ok) VALUES(?,?,?,1)", day, kind, now)
                self.store.check("routine", True, "live")
                self.store.publish("changed")
            elif now >= due:
                self.store.ins("INSERT INTO checklist_eval(day,kind,ts,ok) VALUES(?,?,?,0)", day, kind, now)
                self.store.incident("CHECKLIST_MISSED", "routine", "warning", f"{kind.capitalize()} routine not finished",
                                    f"{len(left)} of {len(status[kind]['items'])} items still open: {'; '.join(left[:4])}.", "live")
                self.store.log_activity(
                    None,
                    "routines",
                    f"{kind.capitalize()} Routine left incomplete",
                    f"{len(left)} of {len(status[kind]['items'])} tasks remained open past deadline.",
                    "warning",
                    1,
                    f"routine-missed:{day}:{kind}",
                    86400,
                    staff_name="System Check",
                )
            elif now >= due - REMIND * 60 and (day, kind) not in self.reminded and now >= start:
                self.reminded.add((day, kind))
                c = self.settings.get()
                self.notify.to_owner("reminder", f"🟡 {brand}: {kind} routine due in {REMIND} minutes. {len(left)} item(s) open.",
                                     c["alerts"]["channels"] if c["alerts"]["instant"] else [], dedupe=f"routine:{day}:{kind}", cooldown=3600)
