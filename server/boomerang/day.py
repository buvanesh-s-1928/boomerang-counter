"""One day at the shop, for the owner: what was sold, the cash count, and the log of odd things."""
import json

from .db import Db
from .menu import Menu


class Day:
    def __init__(self, db: Db, menu: Menu, clock):
        self.db, self.menu, self.clock = db, menu, clock

    # --- the log: written by the server only, and nothing here can change or delete a line ---
    def log(self, kind: str, staff_id: int | None, why: str | None = None, what: str | None = None, grams: int | None = None, value: int | None = None):
        self.db.ins("INSERT INTO log(ts,kind,staff_id,why,what,grams,value) VALUES(?,?,?,?,?,?,?)", self.clock(), kind, staff_id, why, what, grams, value)

    # --- cash ---
    def drawer(self) -> dict:
        """Cash that should be in the drawer: what the last count left there, plus cash sales, less cash given back for cancelled bills."""
        last = self.db.one("SELECT ts, left_in FROM closes ORDER BY id DESC LIMIT 1") or {"ts": 0, "left_in": 0}
        got = self.db.one("SELECT COALESCE(SUM(total),0) n, COUNT(*) bills FROM bills WHERE payment='cash' AND sample=0 AND ts>?", last["ts"])
        back = self.db.one("SELECT COALESCE(SUM(total),0) n FROM bills WHERE payment='cash' AND sample=0 AND status='void' AND void_ts>?", last["ts"])["n"]
        return {"since": last["ts"] or None, "expected": last["left_in"] + got["n"] - back, "bills": got["bills"]}

    def close(self, staff_id: int, counted: int, left_in: int) -> dict:
        if left_in > counted:
            raise ValueError("You can't leave more in the drawer than you counted")
        d = self.drawer()
        self.db.ins("INSERT INTO closes(ts,staff_id,expected,counted,left_in) VALUES(?,?,?,?,?)", self.clock(), staff_id, d["expected"], counted, left_in)
        return {"expected": d["expected"], "counted": counted, "diff": counted - d["expected"]}

    # --- the day itself ---
    def summary(self, a: float, z: float) -> dict:
        rows = [{**r, "items": json.loads(r["items"])} for r in self.db.q("SELECT items,grams,total,payment FROM bills WHERE status='paid' AND sample=0 AND ts>=? AND ts<?", a, z)]
        real, demo, sold = [r for r in rows if r["payment"] != "demo"], [r for r in rows if r["payment"] == "demo"], {}
        for r in rows:
            for i in r["items"]:
                for f in i["flavours"]:      # a mixed cup counts equally towards each flavour in it
                    sold[f] = sold.get(f, 0) + i["grams"] / len(i["flavours"])
        return {"total": sum(r["total"] for r in real), "bills": len(real), "demo": {"total": sum(r["total"] for r in demo), "bills": len(demo)}, "grams": sum(r["grams"] for r in rows),
                "by": {p: sum(r["total"] for r in real if r["payment"] == p) for p in ("cash", "upi")},
                "top": [{"id": f, "name": self.menu.by_id[f]["name"], "color": self.menu.by_id[f]["color"], "grams": round(g)} for f, g in sorted(sold.items(), key=lambda x: -x[1]) if f in self.menu.by_id][:5],
                "log": self.db.q("SELECT l.*, s.name staff FROM log l LEFT JOIN staff s ON s.id=l.staff_id WHERE l.ts>=? AND l.ts<? ORDER BY l.id DESC LIMIT 200", a, z),
                "closes": self.db.q("SELECT c.*, s.name staff FROM closes c LEFT JOIN staff s ON s.id=c.staff_id WHERE c.ts>=? AND c.ts<? ORDER BY c.id DESC", a, z),
                "phones": self.db.q("SELECT m.id, m.ts, s.name staff FROM moments m LEFT JOIN staff s ON s.id=m.staff_id WHERE m.kind='phone' AND m.ts>=? AND m.ts<? ORDER BY m.id DESC", a, z)}
