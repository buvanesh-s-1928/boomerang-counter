"""State and business logic. Synchronous; called only from the event loop thread."""
import base64
import binascii
import json
import random
import sqlite3
import time
from datetime import datetime, timedelta
from pathlib import Path

from . import billing, rules
from .menu import BY_ID, item_label, item_price
from .settings import DEFAULTS

SCHEMA = """
CREATE TABLE IF NOT EXISTS branches(id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT, address TEXT, is_primary INT DEFAULT 0, soldout TEXT DEFAULT '[]', created REAL);
CREATE TABLE IF NOT EXISTS branch_stock(branch_id INT, flavour_id TEXT, quantity INT DEFAULT 5, unit TEXT DEFAULT 'tubs', min_threshold INT DEFAULT 2, manual_unavailable INT DEFAULT 0, updated_ts REAL, PRIMARY KEY(branch_id, flavour_id));
CREATE TABLE IF NOT EXISTS cash_movements(id INTEGER PRIMARY KEY, branch_id INT DEFAULT 1, day TEXT, kind TEXT, amount INT, note TEXT, staff_id INT, ts REAL);
CREATE TABLE IF NOT EXISTS staff_activities(id INTEGER PRIMARY KEY, ts REAL, branch_id INT DEFAULT 1, staff_id INT, staff_name TEXT, category TEXT, title TEXT, detail TEXT, status TEXT DEFAULT 'completed', dedupe_key TEXT);
CREATE INDEX IF NOT EXISTS staff_act_ts ON staff_activities(ts);
CREATE INDEX IF NOT EXISTS staff_act_branch ON staff_activities(branch_id, ts);
CREATE TABLE IF NOT EXISTS checks(id INTEGER PRIMARY KEY, ts REAL, checkpoint TEXT, passed INT, value REAL, source TEXT, incident_id INT, staff_id INT, branch_id INT DEFAULT 1);
CREATE TABLE IF NOT EXISTS incidents(id INTEGER PRIMARY KEY, ts REAL, kind TEXT, checkpoint TEXT, severity TEXT, title TEXT, detail TEXT, snapshot INT DEFAULT 0, status TEXT DEFAULT 'open', source TEXT, amount INT DEFAULT 0, staff_id INT);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, ts REAL, items TEXT, total INT, offered INT, upsold INT, billed INT DEFAULT 0, source TEXT, status TEXT DEFAULT 'new', token INT, phone TEXT, flagged INT DEFAULT 0);
CREATE TABLE IF NOT EXISTS bills(id INTEGER PRIMARY KEY, ts REAL, order_id INT, label TEXT, total INT, handover_id INT, bill_no TEXT, fy TEXT, seq INT, items TEXT,
  subtotal_p INT, tax_p INT, cgst_p INT, sgst_p INT, round_p INT, payment TEXT, phone TEXT, staff_id INT, status TEXT DEFAULT 'paid', void_reason TEXT, void_ts REAL, void_by INT);
CREATE UNIQUE INDEX IF NOT EXISTS bills_seq ON bills(fy, seq);
CREATE TABLE IF NOT EXISTS handovers(id INTEGER PRIMARY KEY, ts REAL, label TEXT, est INT, due REAL, status TEXT, bill_id INT);
CREATE TABLE IF NOT EXISTS drawer(id INTEGER PRIMARY KEY, day TEXT, kind TEXT, amount INT, expected INT, diff INT, staff_id INT, ts REAL, note TEXT, UNIQUE(day, kind));
CREATE TABLE IF NOT EXISTS allergen_ok(kind TEXT, id TEXT, sig TEXT, by TEXT, ts REAL, PRIMARY KEY(kind, id));
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, name TEXT, kind TEXT);
CREATE TABLE IF NOT EXISTS staff(id INTEGER PRIMARY KEY, name TEXT, role TEXT, pin_hash TEXT, active INT DEFAULT 1, created REAL);
CREATE TABLE IF NOT EXISTS login_fails(staff_id INT, ts REAL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, staff_id INT, created REAL, expires REAL);
CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY, ts REAL, channel TEXT, recipient TEXT, kind TEXT, payload TEXT, status TEXT DEFAULT 'queued',
  attempts INT DEFAULT 0, next_at REAL, error TEXT, sent_ts REAL, dedupe TEXT);
CREATE TABLE IF NOT EXISTS report_log(kind TEXT, period TEXT, ts REAL, PRIMARY KEY(kind, period));
CREATE TABLE IF NOT EXISTS sop_events(id INTEGER PRIMARY KEY, ts REAL, staff_id INT, phrase TEXT);
CREATE TABLE IF NOT EXISTS sop_results(bill_id INTEGER PRIMARY KEY, ts REAL, staff_id INT, hits TEXT, score INT);
CREATE TABLE IF NOT EXISTS checklist_log(day TEXT, kind TEXT, item TEXT, staff_id INT, ts REAL, PRIMARY KEY(day, kind, item));
CREATE TABLE IF NOT EXISTS checklist_eval(day TEXT, kind TEXT, ts REAL, ok INT, PRIMARY KEY(day, kind));
CREATE INDEX IF NOT EXISTS checks_ts ON checks(ts);
CREATE INDEX IF NOT EXISTS bills_ts ON bills(ts);
CREATE INDEX IF NOT EXISTS outbox_due ON outbox(status, next_at);
CREATE INDEX IF NOT EXISTS sop_ts ON sop_events(ts);
"""
DEVICES = [("cabinet_01", "Dipping cabinet A", "cabinet"), ("cabinet_02", "Dipping cabinet B", "cabinet"),
           ("freezer_01", "Deep freezer", "freezer"), ("freezer_02", "Backup freezer", "freezer")]
ORDER_STALE_S = 20 * 60
ZONE_DEFAULT = {"x": 0.08, "y": 0.05, "w": 0.84, "h": 0.9}


class Store:
    def __init__(self, data_dir: Path, publish=lambda kind, data=None: None, clock=time.time, billing_window=8.0, demo=False):
        self.dir = Path(data_dir)
        self.snaps = self.dir / "snapshots"
        self.snaps.mkdir(parents=True, exist_ok=True)
        self.publish, self.clock, self.billing_window, self.demo = publish, clock, billing_window, demo
        self.config = lambda: DEFAULTS
        self.db = sqlite3.connect(self.dir / "scoopos.db", isolation_level=None, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("PRAGMA journal_mode=WAL;" + SCHEMA)
        have = {r["name"] for r in self.db.execute("PRAGMA table_info(bills)")}
        for col in ("tendered INT", "change_due INT"):   # older databases get the cash columns on first start
            if col.split()[0] not in have:
                self.db.execute(f"ALTER TABLE bills ADD COLUMN {col}")
        self._ensure_branch_columns()
        self._clear_memory()
        if demo and not self.q("SELECT 1 FROM devices LIMIT 1"):
            self.reset()

    def _ensure_branch_columns(self):
        for tbl in ("checks", "incidents", "bills", "checklist_log", "checklist_eval", "sop_events", "sop_results"):
            cols = {r["name"] for r in self.db.execute(f"PRAGMA table_info({tbl})")}
            if "branch_id" not in cols:
                self.db.execute(f"ALTER TABLE {tbl} ADD COLUMN branch_id INT DEFAULT 1")
        row_sql = self.q("SELECT sql FROM sqlite_master WHERE type='table' AND name='drawer'")
        if row_sql and "branch_id" not in (row_sql[0]["sql"] or ""):
            self.db.executescript("""
            BEGIN;
            CREATE TABLE drawer_new(id INTEGER PRIMARY KEY, branch_id INT DEFAULT 1, day TEXT, kind TEXT, amount INT, expected INT, diff INT, staff_id INT, ts REAL, note TEXT, UNIQUE(branch_id, day, kind));
            INSERT INTO drawer_new(id, branch_id, day, kind, amount, expected, diff, staff_id, ts, note)
              SELECT id, 1, day, kind, amount, expected, diff, staff_id, ts, note FROM drawer;
            DROP TABLE drawer;
            ALTER TABLE drawer_new RENAME TO drawer;
            COMMIT;
            """)
        if not self.q("SELECT 1 FROM branches WHERE id=1"):
            cfg = self.config() if self.config else DEFAULTS
            brand = (cfg.get("brand") or {}).get("name") or "Boomerang"
            addr = (cfg.get("brand") or {}).get("address") or "Main Parlour"
            soldout = json.dumps((cfg.get("menu") or {}).get("soldout") or [])
            self.ins("INSERT OR IGNORE INTO branches(id,code,name,address,is_primary,soldout,created) VALUES(1,?,?,?,?,?,?)",
                     "BR-01", f"{brand} — Branch 01", addr, 1, soldout, self.clock())
        self._backfill_activities()

    def _backfill_activities(self):
        if self.q("SELECT 1 FROM staff_activities LIMIT 1"):
            return
        for b in self.q("SELECT b.id, b.ts, b.bill_no, b.total, b.payment, b.status, COALESCE(b.branch_id,1) bid, b.staff_id, s.name staff FROM bills b LEFT JOIN staff s ON s.id=b.staff_id ORDER BY b.id"):
            st = b["staff"] or "Staff"
            if b["status"] == "void":
                self.ins("INSERT INTO staff_activities(ts,branch_id,staff_id,staff_name,category,title,detail,status,dedupe_key) VALUES(?,?,?,?,?,?,?,?,?)",
                         b["ts"], b["bid"], b["staff_id"], st, "billing", f"Bill {b['bill_no']} voided", f"Amount ₹{b['total']}", "warning", f"void:{b['id']}")
            else:
                self.ins("INSERT INTO staff_activities(ts,branch_id,staff_id,staff_name,category,title,detail,status,dedupe_key) VALUES(?,?,?,?,?,?,?,?,?)",
                         b["ts"], b["bid"], b["staff_id"], st, "billing", f"Bill {b['bill_no']} generated", f"Amount ₹{b['total']} · {b['payment'].upper()} · Paid", "completed", f"bill:{b['id']}")
                if b["payment"] == "cash":
                    self.ins("INSERT INTO staff_activities(ts,branch_id,staff_id,staff_name,category,title,detail,status,dedupe_key) VALUES(?,?,?,?,?,?,?,?,?)",
                             b["ts"], b["bid"], b["staff_id"], st, "cash_drawer", f"Cash transaction recorded · {b['bill_no']}", f"Cash received ₹{b['total']}", "completed", f"cash-tx:{b['id']}")
        for d in self.q("SELECT d.id, d.ts, d.day, d.kind, d.amount, d.expected, d.diff, COALESCE(d.branch_id,1) bid, d.staff_id, s.name staff FROM drawer d LEFT JOIN staff s ON s.id=d.staff_id ORDER BY d.id"):
            st = d["staff"] or "Staff"
            if d["kind"] == "open":
                self.ins("INSERT INTO staff_activities(ts,branch_id,staff_id,staff_name,category,title,detail,status,dedupe_key) VALUES(?,?,?,?,?,?,?,?,?)",
                         d["ts"], d["bid"], d["staff_id"], st, "cash_drawer", "Opening Cash recorded", f"Opening float saved: ₹{d['amount']}", "completed", f"drawer-open:{d['day']}:{d['bid']}")
            else:
                status = "warning" if (d["diff"] and abs(d["diff"]) > 20) else "completed"
                self.ins("INSERT INTO staff_activities(ts,branch_id,staff_id,staff_name,category,title,detail,status,dedupe_key) VALUES(?,?,?,?,?,?,?,?,?)",
                         d["ts"], d["bid"], d["staff_id"], st, "cash_drawer", "Closing Cash counted", f"Counted ₹{d['amount']} (Expected ₹{d['expected']})", status, f"drawer-close:{d['day']}:{d['bid']}")
        for l in self.q("SELECT l.day, l.kind, l.item, l.ts, COALESCE(l.branch_id,1) bid, l.staff_id, s.name staff FROM checklist_log l LEFT JOIN staff s ON s.id=l.staff_id ORDER BY l.ts"):
            rname = "Opening Routine" if l["kind"] == "opening" else "Closing Routine"
            self.ins("INSERT INTO staff_activities(ts,branch_id,staff_id,staff_name,category,title,detail,status,dedupe_key) VALUES(?,?,?,?,?,?,?,?,?)",
                     l["ts"], l["bid"], l["staff_id"], l["staff"] or "Staff", "routines", f"{rname}: {l['item']}", f"{rname} task completed.", "completed", f"ck:{l['day']}:{l['kind']}:{l['item']}:{l['bid']}")

    def log_activity(
        self,
        staff_id: int | None,
        category: str,
        title: str,
        detail: str = "",
        status: str = "completed",
        branch_id: int = 1,
        dedupe_key: str | None = None,
        cooldown_s: float = 8.0,
        staff_name: str | None = None,
        ts: float | None = None,
    ) -> dict | None:
        now = ts or self.clock()
        if dedupe_key:
            prev = self.q(
                "SELECT ts FROM staff_activities WHERE COALESCE(branch_id,1)=? AND dedupe_key=? ORDER BY id DESC LIMIT 1",
                branch_id, dedupe_key,
            )
            if prev and now - prev[0]["ts"] < cooldown_s:
                return None
        if not staff_name and staff_id is not None:
            row = self.q("SELECT name FROM staff WHERE id=?", staff_id)
            staff_name = row[0]["name"] if row else None
        aid = self.ins(
            "INSERT INTO staff_activities(ts,branch_id,staff_id,staff_name,category,title,detail,status,dedupe_key) VALUES(?,?,?,?,?,?,?,?,?)",
            now, branch_id, staff_id, staff_name, category, title[:120], detail[:240], status, dedupe_key,
        )
        row = self.q("SELECT id, ts, COALESCE(branch_id,1) branch_id, staff_id, staff_name, category, title, detail, status FROM staff_activities WHERE id=?", aid)[0]
        self.publish("activity", row)
        return row

    def _clear_memory(self):
        self.entries: list[dict] = []
        self.temps: dict[str, dict] = {}
        self.last_phone = -1e9
        self.last_cold_check: dict[str, float] = {}

    def q(self, sql, *a):
        return [dict(r) for r in self.db.execute(sql, a)]

    def ins(self, sql, *a) -> int:
        return self.db.execute(sql, a).lastrowid

    # --- checks and incidents ---
    def check(self, checkpoint, passed, source, value=None, incident_id=None, ts=None, staff_id=None):
        self.ins("INSERT INTO checks(ts,checkpoint,passed,value,source,incident_id,staff_id) VALUES(?,?,?,?,?,?,?)",
                 ts or self.clock(), checkpoint, int(passed), value, source, incident_id, staff_id)

    def incident(self, kind, checkpoint, severity, title, detail, source, amount=0, snapshot=None, ts=None, status="open", staff_id=None, counts=True):
        iid = self.ins("INSERT INTO incidents(ts,kind,checkpoint,severity,title,detail,source,amount,status,staff_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
                       ts or self.clock(), kind, checkpoint, severity, title, detail, source, amount, status, staff_id)
        if snapshot:
            (self.snaps / f"{iid}.jpg").write_bytes(snapshot)
            self.ins("UPDATE incidents SET snapshot=1 WHERE id=?", iid)
        if counts:
            self.check(checkpoint, False, source, incident_id=iid, ts=ts, staff_id=staff_id)
        if ts is None:
            self.publish("alert", self.q("SELECT * FROM incidents WHERE id=?", iid)[0])
        return iid

    def review(self, iid: int, status: str) -> bool:
        ok = self.db.execute("UPDATE incidents SET status=? WHERE id=?", (status, iid)).rowcount > 0
        if ok:
            self.publish("changed")
        return ok

    # --- customer and staff events ---
    def enter(self, source="simulated"):
        self.entries.append({"ts": self.clock(), "source": source})
        self.publish("entry")

    def greet(self):
        if not self.entries:
            return None
        e = self.entries.pop(0)
        took = self.clock() - e["ts"]
        if took <= rules.GREETING_SLA_S:
            self.check("greeting", True, e["source"], took)
            self.publish("greeted", {"seconds": round(took)})
        else:
            self._late_greeting(e)
        return took

    def _late_greeting(self, e):
        self.incident("LATE_GREETING", "greeting", "warning", "Customer not greeted in time",
                      f"No greeting within {rules.GREETING_SLA_S} seconds of entry.", e["source"])

    def hospitality(self, value: int, source="simulated"):
        if value >= rules.HOSPITALITY_PASS:
            self.check("hospitality", True, source, value)
            self.publish("changed")
        else:
            iid = self.incident("LOW_HOSPITALITY", "hospitality", "warning", "Service needs attention",
                                f"Hospitality review scored {value} out of 100.", source)
            self.ins("UPDATE checks SET value=? WHERE incident_id=?", value, iid)

    def phone(self, source, snapshot=None):
        now = self.clock()
        if now - self.last_phone < rules.PHONE_COOLDOWN_S:
            return None
        self.last_phone = now
        return self.incident("STAFF_PHONE_VIOLATION", "discipline", "warning", "Phone used behind the counter",
                             "A phone was in the staff area for 3 seconds or more.", source, snapshot=snapshot)

    def empty_counter(self, source):
        return self.incident("EMPTY_COUNTER", "discipline", "warning", "Counter left empty",
                             f"A customer waited over {rules.EMPTY_COUNTER_S} seconds with no staff.", source)

    # --- POS and billing ---
    @property
    def _src(self):
        return "simulated" if self.demo else "live"

    def place_order(self, items, total, offered=False, upsold=False, source="kiosk", phone=None):
        day0 = self._day().timestamp()
        token = self.q("SELECT COUNT(*) n FROM orders WHERE ts>=?", day0)[0]["n"] + 1
        oid = self.ins("INSERT INTO orders(ts,items,total,offered,upsold,source,token,phone) VALUES(?,?,?,?,?,?,?,?)",
                       self.clock(), json.dumps(items), total, int(offered), int(upsold), source, token, phone)
        self.check("ordering", offered, source)
        self.publish("order", {"id": oid, "total": total, "token": token})
        return {"id": oid, "total": total, "token": token}

    def visits(self, phone: str) -> int:
        """Paid bills this customer already has with us (the Boomerang Club stamp count)."""
        return self.q("SELECT COUNT(*) n FROM bills WHERE phone=? AND status='paid'", phone)[0]["n"]

    def set_order_phone(self, oid: int, phone: str | None) -> bool:
        ok = self.db.execute("UPDATE orders SET phone=? WHERE id=? AND status='new'", (phone, oid)).rowcount > 0
        if ok:
            self.publish("changed")
        return ok

    def cancel_order(self, oid: int) -> bool:
        ok = self.db.execute("UPDATE orders SET status='cancelled' WHERE id=? AND status='new'", (oid,)).rowcount > 0
        if ok:
            self.publish("changed")
        return ok

    def popular(self, days=14, minimum=8):
        """Flavours people really order, for the kiosk's "most ordered" badge. Empty until there is enough history."""
        from collections import Counter
        rows = self.q("SELECT items FROM bills WHERE status='paid' AND ts>?", self.clock() - days * 86400)
        if len(rows) < minimum:
            return []
        n = Counter(f for r in rows for it in json.loads(r["items"] or "[]") for f in it.get("flavours", []))
        return [k for k, _ in n.most_common(3)]

    def installed(self) -> float:
        """When this shop first started. Nothing before this moment is judged or reported."""
        row = self.q("SELECT v FROM settings WHERE k='installed'")
        if row:
            return json.loads(row[0]["v"])
        self.ins("INSERT INTO settings VALUES('installed',?)", json.dumps(self.clock()))
        return self.clock()

    def get_order(self, oid):
        r = self.q("SELECT * FROM orders WHERE id=?", oid)
        if r:
            r[0]["items"] = json.loads(r[0]["items"])
        return r[0] if r else None

    def create_bill(self, items, payment="cash", phone=None, staff_id=None, order_id=None, label=None, tendered=None):
        """One sequential, GST-split bill. Billing an order marks it billed; a bill may not be created twice for one order."""
        if payment not in billing.PAYMENTS:
            raise ValueError("Choose cash, UPI or card")
        if not items or any(i.get("price", -1) < 0 for i in items):
            raise ValueError("Add at least one item")
        if order_id is not None:
            order = self.get_order(order_id)
            if not order:
                raise KeyError("order")
            if order["status"] != "new":
                raise ValueError("That order is already billed or cancelled")
        cfg, now = self.config(), self.clock()
        calc = billing.compute(items, cfg["tax"]["rate"], cfg["tax"]["inclusive"])
        fy = billing.fy_of(now)
        seq = self.q("SELECT COALESCE(MAX(seq),0)+1 n FROM bills WHERE fy=?", fy)[0]["n"]
        no = billing.bill_no(cfg["brand"]["invoice_prefix"] or "BM", fy, seq)
        label = label or ", ".join(i["label"] for i in items)[:120]
        change = None
        if tendered is not None:
            if payment != "cash":
                raise ValueError("Cash given only applies to cash payments")
            if tendered < calc["total"]:
                raise ValueError(f"Cash given is Rs {calc['total'] - tendered} short of the bill")
            change = tendered - calc["total"]
        self.db.execute("BEGIN")
        try:
            bid = self.ins("""INSERT INTO bills(ts,order_id,label,total,bill_no,fy,seq,items,subtotal_p,tax_p,cgst_p,sgst_p,round_p,payment,phone,staff_id,tendered,change_due)
                              VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""", now, order_id, label, calc["total"], no, fy, seq, json.dumps(items),
                           calc["subtotal_p"], calc["tax_p"], calc["cgst_p"], calc["sgst_p"], calc["round_p"], payment, phone, staff_id, tendered, change)
            if order_id is not None:
                self.ins("UPDATE orders SET billed=1, status='billed' WHERE id=?", order_id)
            self.db.execute("COMMIT")
        except Exception:
            self.db.execute("ROLLBACK")
            raise
        # a Rs 1 bill must not clear a Rs 300 handover: the bill has to be at least half the item's value
        # every bill without a recent phone or empty-counter alert is a pass for discipline, so the score has real data
        recent_bad = self.q("SELECT 1 FROM incidents WHERE checkpoint='discipline' AND ts>? LIMIT 1", now - 600)
        self.check("discipline", not recent_bad, self._src)
        pending = self.q("SELECT id FROM handovers WHERE status='pending' AND due>=? AND est<=? ORDER BY ts LIMIT 1", now, calc["total"] * 2)
        if pending:
            self._match(pending[0]["id"], bid)
        self.publish("bill", {"id": bid, "total": calc["total"], "bill_no": no})
        return bid

    def bill(self, total: int, label="Counter sale", order_id=None, payment="upi"):
        """Simple form used by the pitch demo and by tests."""
        items = [{"label": label, "price": total}]
        if order_id is not None:
            order = self.get_order(order_id)
            if order and order["items"]:
                items = [{"label": i["label"], "price": i["price"]} for i in order["items"]]
        return self.create_bill(items, payment, order_id=order_id, label=label)

    def get_bill(self, bid: int):
        r = self.q("SELECT * FROM bills WHERE id=?", bid)
        if not r:
            return None
        r[0]["items"] = json.loads(r[0]["items"] or "[]")
        return r[0]

    def void_bill(self, bid: int, reason: str, staff_id: int) -> bool:
        reason = reason.strip()
        if len(reason) < 3:
            raise ValueError("Give a reason for the void")
        bill = self.get_bill(bid)
        if not bill:
            raise KeyError("bill")
        if bill["status"] == "void":
            return False
        self.ins("UPDATE bills SET status='void', void_reason=?, void_ts=?, void_by=? WHERE id=?", reason, self.clock(), staff_id, bid)
        if bill["order_id"]:
            self.ins("UPDATE orders SET status='cancelled', billed=1 WHERE id=?", bill["order_id"])
        # Voids are normal sometimes, but the owner should always know. This does not count against the score.
        self.incident("BILL_VOID", "billing", "warning", f"Bill {bill['bill_no']} was voided",
                      f"Rs {bill['total']} voided. Reason: {reason}", self._src, amount=bill["total"], staff_id=bill["staff_id"], counts=False)
        return True

    def handover(self, label="Item", est=100):
        """A bill may come just before or just after the handover. One bill matches one handover."""
        now = self.clock()
        hid = self.ins("INSERT INTO handovers(ts,label,est,due,status) VALUES(?,?,?,?,'pending')", now, label, est, now + self.billing_window)
        ready = self.q("SELECT id FROM bills WHERE handover_id IS NULL AND status='paid' AND ts>=? AND total*2>=? ORDER BY ts LIMIT 1", now - self.billing_window, est)
        if ready:
            self._match(hid, ready[0]["id"])
        self.publish("handover", {"id": hid})
        return hid

    def _match(self, hid, bid):
        self.ins("UPDATE handovers SET status='verified', bill_id=? WHERE id=?", bid, hid)
        self.ins("UPDATE bills SET handover_id=? WHERE id=?", hid, bid)
        self.check("billing", True, self._src)

    def tick(self):
        now = self.clock()
        for h in self.q("SELECT * FROM handovers WHERE status='pending' AND due<?", now):
            self.ins("UPDATE handovers SET status='unbilled' WHERE id=?", h["id"])
            self.incident("UNBILLED_HANDOVER", "billing", "critical", "Item handed over without a bill",
                          f"{h['label']}: no matching bill within {self.billing_window:.0f} seconds.", self._src, h["est"])
        for o in self.q("SELECT * FROM orders WHERE status='new' AND flagged=0 AND source='kiosk' AND ts<?", now - ORDER_STALE_S):
            self.ins("UPDATE orders SET flagged=1 WHERE id=?", o["id"])
            self.incident("ORDER_UNBILLED", "billing", "warning", f"Order {o['token']} was never billed",
                          f"A kiosk order of Rs {o['total']} has waited {ORDER_STALE_S // 60} minutes with no bill.", self._src, o["total"])
        late = [e for e in self.entries if now - e["ts"] > rules.GREETING_SLA_S]
        self.entries = [e for e in self.entries if e not in late]
        for e in late:
            self._late_greeting(e)

    # --- cold chain ---
    def add_device(self, did, name, kind):
        self.ins("INSERT INTO devices VALUES(?,?,?)", did, name, kind)
        self.publish("changed")

    def telemetry(self, did: str, temp: float, door_open=False, source="simulated"):
        dev = self.q("SELECT * FROM devices WHERE id=?", did)
        if not dev:
            raise KeyError(did)
        dev, now = dev[0], self.clock()
        level = rules.thermal_level(dev["kind"], temp)
        prev = self.temps.get(did, {})
        was = prev.get("level", "ideal")
        rank = rules.LEVEL_RANK
        history = (prev.get("history", []) + [round(temp, 2)])[-40:]
        self.temps[did] = {"temp_c": round(temp, 1), "door_open": door_open, "level": level, "ts": now, "history": history, "source": source}
        if rank[level] >= 2 and rank[level] > rank[was]:
            door = " The door is open." if door_open else ""
            self.incident("THERMAL", "cold_chain", level, f"{dev['name']} is too warm",
                          f"{temp:.1f}°C, {level} level.{door}", source)
            self.last_cold_check[did] = now
        elif now - self.last_cold_check.get(did, 0) >= 300:
            self.last_cold_check[did] = now
            self.check("cold_chain", rank[level] < 2, source)
        self.publish("temp", self.devices())
        return level

    def sensor_watch(self, grace=300):
        """A freezer sensor that goes quiet is as bad as one that reads warm: nobody would know."""
        now = self.clock()
        for did, t in self.temps.items():
            quiet = now - t["ts"] > grace
            if quiet and not t.get("flagged"):
                t["flagged"] = True
                name = next((d["name"] for d in self.q("SELECT name FROM devices WHERE id=?", did)), did)
                self.incident("SENSOR_OFFLINE", "cold_chain", "warning", f"{name} sensor has gone quiet",
                              f"No reading for {grace // 60} minutes. Check its power and Wi-Fi.", t.get("source", "live"))
            elif not quiet:
                t["flagged"] = False

    def devices(self):
        now, out = self.clock(), []
        for d in self.q("SELECT * FROM devices ORDER BY rowid"):
            t = self.temps.get(d["id"])
            out.append({**d, **(t or {}), "online": bool(t and now - t["ts"] < rules.SENSOR_OFFLINE_S)})
        return out

    def freshness(self, lang: str = "en") -> str:
        hi = lang == "hi"
        t = self.temps.get("cabinet_01")
        if not t or self.clock() - t["ts"] > rules.SENSOR_OFFLINE_S:
            return "अभी मैं कैबिनेट का तापमान नहीं पढ़ पा रही। स्टाफ आपके लिए देख लेंगे।" if hi else "I can't read the cabinet right now. Our staff can check for you."
        if rules.LEVEL_RANK[t["level"]] >= 2:
            return f"कैबिनेट गर्म हो रहा है, शून्य से {abs(t['temp_c'])} डिग्री नीचे। मैंने स्टाफ को बता दिया है।" if hi else f"The cabinet is warming up at {abs(t['temp_c'])} degrees below zero. I've told the staff."
        return f"हमारा कैबिनेट शून्य से {abs(t['temp_c'])} डिग्री नीचे है, जो स्कूप करने के लिए सही है।" if hi else f"Our cabinet is at {abs(t['temp_c'])} below zero, which is right for scooping."

    # --- settings and snapshots ---
    def zone(self):
        r = self.q("SELECT v FROM settings WHERE k='zone'")
        return json.loads(r[0]["v"]) if r else ZONE_DEFAULT

    def set_zone(self, z):
        self.ins("INSERT INTO settings VALUES('zone',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", json.dumps(z))
        self.publish("changed")

    @staticmethod
    def decode_jpeg(data_url: str | None) -> bytes | None:
        if not data_url:
            return None
        try:
            raw = base64.b64decode(data_url.split(",", 1)[-1], validate=True)
        except (binascii.Error, ValueError):
            raise ValueError("Snapshot is not valid base64")
        if not raw.startswith(b"\xff\xd8\xff") or len(raw) > 100_000:
            raise ValueError("Snapshot must be a JPEG under 100 KB")
        return raw

    def purge_snapshots(self):
        cutoff = self.clock() - rules.SNAPSHOT_DAYS * 86400
        for r in self.q("SELECT id FROM incidents WHERE snapshot=1 AND ts<?", cutoff):
            (self.snaps / f"{r['id']}.jpg").unlink(missing_ok=True)
            self.ins("UPDATE incidents SET snapshot=0 WHERE id=?", r["id"])

    # --- views ---
    # --- branches & cash drawer ---
    def list_branches(self) -> list[dict]:
        rows = self.q("SELECT id, code, name, address, is_primary, soldout, created FROM branches ORDER BY is_primary DESC, id ASC")
        for r in rows:
            try:
                r["soldout"] = json.loads(r.get("soldout") or "[]")
            except Exception:
                r["soldout"] = []
        return rows

    def create_branch(self, name: str, address: str, code: str = "") -> dict:
        clean_name = " ".join(name.split()).strip()[:60]
        clean_addr = " ".join(address.split()).strip()[:120]
        if len(clean_name) < 2:
            raise ValueError("Enter a branch name")
        if len(clean_addr) < 2:
            raise ValueError("Enter a branch location or address")
        clean_code = (code or "").strip().upper()[:16]
        if not clean_code:
            n = (self.q("SELECT COALESCE(MAX(id), 0) + 1 n FROM branches")[0]["n"])
            clean_code = f"BR-{n:02d}"
        if self.q("SELECT 1 FROM branches WHERE UPPER(code)=UPPER(?)", clean_code):
            raise ValueError(f"Branch code {clean_code} already exists")
        bid = self.ins(
            "INSERT INTO branches(code,name,address,is_primary,soldout,created) VALUES(?,?,?,0,'[]',?)",
            clean_code, clean_name, clean_addr, self.clock(),
        )
        self.publish("changed")
        row = self.q("SELECT id, code, name, address, is_primary, soldout, created FROM branches WHERE id=?", bid)[0]
        row["soldout"] = []
        return row

    # --- branch flavour stock ---
    def ensure_branch_stock(self, branch_id: int, flavour_ids: list[str], soldout_ids: set[str]):
        now = self.clock()
        have = {r["flavour_id"] for r in self.q("SELECT flavour_id FROM branch_stock WHERE branch_id=?", branch_id)}
        for fid in flavour_ids:
            if fid not in have:
                is_out = fid in soldout_ids
                self.ins(
                    "INSERT OR IGNORE INTO branch_stock(branch_id,flavour_id,quantity,unit,min_threshold,manual_unavailable,updated_ts) VALUES(?,?,?,?,?,?,?)",
                    branch_id, fid, 0 if is_out else 5, "tubs", 2, 1 if is_out else 0, now,
                )

    def get_branch_stock(self, branch_id: int, flavour_ids: list[str], soldout_ids: set[str]) -> dict[str, dict]:
        self.ensure_branch_stock(branch_id, flavour_ids, soldout_ids)
        rows = self.q("SELECT flavour_id, quantity, unit, min_threshold, manual_unavailable, updated_ts FROM branch_stock WHERE branch_id=?", branch_id)
        return {r["flavour_id"]: r for r in rows}

    def sync_soldout_to_stock(self, branch_id: int, flavour_ids: list[str], soldout_ids: set[str]):
        self.ensure_branch_stock(branch_id, flavour_ids, soldout_ids)
        now = self.clock()
        for fid in flavour_ids:
            out = 1 if fid in soldout_ids else 0
            self.ins(
                "UPDATE branch_stock SET manual_unavailable=?, quantity=CASE WHEN ?=0 AND quantity<=0 THEN MAX(1, min_threshold) ELSE quantity END, updated_ts=? WHERE branch_id=? AND flavour_id=?",
                out, out, now, branch_id, fid,
            )
        self.ins("UPDATE branches SET soldout=? WHERE id=?", json.dumps(sorted(soldout_ids)), branch_id)

    def update_branch_stock(
        self,
        branch_id: int,
        flavour_id: str,
        flavour_ids: list[str],
        current_soldout: set[str],
        quantity: int | None = None,
        min_threshold: int | None = None,
        manual_unavailable: bool | None = None,
        unit: str | None = None,
    ) -> tuple[dict, list[str]]:
        self.ensure_branch_stock(branch_id, flavour_ids, current_soldout)
        cur = self.q("SELECT * FROM branch_stock WHERE branch_id=? AND flavour_id=?", branch_id, flavour_id)[0]
        new_qty = cur["quantity"] if quantity is None else quantity
        new_min = cur["min_threshold"] if min_threshold is None else min_threshold
        new_unit = (unit or cur["unit"] or "tubs").strip()[:16]
        if new_unit not in ("tubs", "kg", "litres"):
            new_unit = "tubs"
        if new_qty < 0:
            raise ValueError("Stock quantity cannot be negative")
        if new_min < 0:
            raise ValueError("Minimum threshold cannot be negative")
        if manual_unavailable is False and new_qty <= 0:
            raise ValueError("Increase stock above 0 before marking available")
        new_manual = cur["manual_unavailable"] if manual_unavailable is None else (1 if manual_unavailable else 0)
        # Zero stock automatically makes the flavour unavailable; increasing stock from 0 when not explicitly forced off clears zero-stock lock
        if new_qty == 0:
            new_manual = 1
        elif cur["quantity"] == 0 and new_qty > 0 and manual_unavailable is None:
            new_manual = 0

        now = self.clock()
        self.ins(
            "UPDATE branch_stock SET quantity=?, unit=?, min_threshold=?, manual_unavailable=?, updated_ts=? WHERE branch_id=? AND flavour_id=?",
            new_qty, new_unit, new_min, new_manual, now, branch_id, flavour_id,
        )
        rows = self.q("SELECT flavour_id, quantity, manual_unavailable FROM branch_stock WHERE branch_id=?", branch_id)
        soldout_list = sorted(r["flavour_id"] for r in rows if r["flavour_id"] in flavour_ids and (r["manual_unavailable"] or r["quantity"] <= 0))
        self.ins("UPDATE branches SET soldout=? WHERE id=?", json.dumps(soldout_list), branch_id)
        updated = self.q("SELECT flavour_id, quantity, unit, min_threshold, manual_unavailable, updated_ts FROM branch_stock WHERE branch_id=? AND flavour_id=?", branch_id, flavour_id)[0]
        return updated, soldout_list

    # --- finance & cash movements ---
    def add_cash_movement(self, branch_id: int, day: str, kind: str, amount: int, note: str, staff_id: int) -> dict:
        if kind not in ("refund", "expense"):
            raise ValueError("Choose cash refund or cash expense")
        if amount <= 0:
            raise ValueError("Amount must be greater than zero")
        clean_note = " ".join((note or "").split()).strip()[:120]
        now = self.clock()
        mid = self.ins(
            "INSERT INTO cash_movements(branch_id,day,kind,amount,note,staff_id,ts) VALUES(?,?,?,?,?,?,?)",
            branch_id, day, kind, amount, clean_note, staff_id, now,
        )
        lbl = "Cash refund recorded" if kind == "refund" else "Cash expense recorded"
        self.log_activity(staff_id, "cash_drawer", lbl, f"₹{amount}" + (f" · {clean_note}" if clean_note else ""), "warning" if kind == "refund" else "info", branch_id, None, 0)
        self.publish("changed")
        return self.q("SELECT id, branch_id, day, kind, amount, note, staff_id, ts FROM cash_movements WHERE id=?", mid)[0]

    def cash_drawer_detail(self, branch_id: int | None, day: str) -> dict:
        d0 = datetime.strptime(day, "%Y-%m-%d")
        t0, t1 = d0.timestamp(), d0.timestamp() + 86400
        if branch_id is None:
            branches = self.list_branches()
            if not branches:
                return {"day": day, "opening_cash": None, "cash_sales": 0, "cash_refunds": 0, "cash_expenses": 0, "expected_closing": 0, "closing_counted": None, "diff": None, "movements": []}
            open_vals, close_vals = [], []
            sales_sum, refund_sum, exp_sum = 0, 0, 0
            movs = []
            for b in branches:
                sub = self.cash_drawer_detail(b["id"], day)
                if sub["opening_cash"] is not None:
                    open_vals.append(sub["opening_cash"])
                if sub["closing_counted"] is not None:
                    close_vals.append(sub["closing_counted"])
                sales_sum += sub["cash_sales"]
                refund_sum += sub["cash_refunds"]
                exp_sum += sub["cash_expenses"]
                for m in sub["movements"]:
                    movs.append({**m, "branch_code": b["code"]})
            open_total = sum(open_vals) if open_vals else None
            expected = (open_total or 0) + sales_sum - refund_sum - exp_sum
            counted_total = sum(close_vals) if close_vals else None
            movs.sort(key=lambda x: -x["ts"])
            return {
                "day": day,
                "opening_cash": open_total,
                "cash_sales": sales_sum,
                "cash_refunds": refund_sum,
                "cash_expenses": exp_sum,
                "expected_closing": expected,
                "closing_counted": counted_total,
                "diff": (counted_total - expected) if counted_total is not None else None,
                "movements": movs[:20],
            }
        rows = {r["kind"]: r for r in self.q("SELECT * FROM drawer WHERE day=? AND COALESCE(branch_id,1)=?", day, branch_id)}
        cash_sales = self.q("SELECT COALESCE(SUM(total),0) n FROM bills WHERE payment='cash' AND status='paid' AND ts>=? AND ts<? AND COALESCE(branch_id,1)=?", t0, t1, branch_id)[0]["n"]
        movs = self.q("SELECT m.id, m.branch_id, m.day, m.kind, m.amount, m.note, m.ts, s.name staff FROM cash_movements m LEFT JOIN staff s ON s.id=m.staff_id WHERE COALESCE(m.branch_id,1)=? AND m.day=? ORDER BY m.ts DESC", branch_id, day)
        refunds = sum(m["amount"] for m in movs if m["kind"] == "refund")
        expenses = sum(m["amount"] for m in movs if m["kind"] == "expense")
        opening = rows["open"]["amount"] if "open" in rows else None
        expected = (opening or 0) + cash_sales - refunds - expenses
        closing = rows["close"]["amount"] if "close" in rows else None
        return {
            "day": day,
            "opening_cash": opening,
            "cash_sales": cash_sales,
            "cash_refunds": refunds,
            "cash_expenses": expenses,
            "expected_closing": expected,
            "closing_counted": closing,
            "diff": (closing - expected) if closing is not None else None,
            "movements": movs,
        }

    def drawer(self, branch_id: int | None = 1) -> dict:
        """Today's opening float and closing count, with the cash the drawer should hold according to the bills."""
        day, t0 = self._day().strftime("%Y-%m-%d"), self._day().timestamp()
        if branch_id is None:
            branches = self.list_branches()
            if not branches:
                return {"open": None, "close": None, "cash_sales": 0, "expected": 0, "branches_open": 0, "branches_closed": 0}
            total_open, total_sales, total_expected = 0, 0, 0
            open_cnt, close_cnt, diff_sum = 0, 0, 0
            any_open, any_close = False, False
            for b in branches:
                d = self.drawer(b["id"])
                if d["open"]:
                    any_open = True
                    open_cnt += 1
                    total_open += d["open"]["amount"]
                if d["close"]:
                    any_close = True
                    close_cnt += 1
                    diff_sum += d["close"]["diff"] or 0
                total_sales += d["cash_sales"]
                total_expected += d["expected"]
            return {
                "open": {"amount": total_open} if any_open else None,
                "close": {"amount": total_expected + diff_sum, "diff": diff_sum} if any_close else None,
                "cash_sales": total_sales,
                "expected": total_expected,
                "branches_open": open_cnt,
                "branches_closed": close_cnt,
            }
        rows = {r["kind"]: r for r in self.q("SELECT * FROM drawer WHERE day=? AND COALESCE(branch_id,1)=?", day, branch_id)}
        sales = self.q("SELECT COALESCE(SUM(total),0) n FROM bills WHERE payment='cash' AND status='paid' AND ts>=? AND COALESCE(branch_id,1)=?", t0, branch_id)[0]["n"]
        float_ = rows["open"]["amount"] if "open" in rows else 0
        return {"open": rows.get("open"), "close": rows.get("close"), "cash_sales": sales, "expected": float_ + sales}

    def count_drawer(self, kind: str, amount: int, staff_id: int, note: str = "", branch_id: int = 1) -> dict:
        """One opening count and one closing count a day. A mismatch at close goes to the owner."""
        if kind not in ("open", "close") or amount < 0:
            raise ValueError("Enter the cash counted")
        d = self.drawer(branch_id)
        if d[kind]:
            raise ValueError("The drawer was already counted for " + ("opening" if kind == "open" else "closing") + " today")
        if kind == "close" and not d["open"]:
            raise ValueError("Count the opening float first")
        expected = d["expected"] if kind == "close" else None
        diff = amount - expected if kind == "close" else None
        day_str = self._day().strftime("%Y-%m-%d")
        self.ins("INSERT INTO drawer(branch_id,day,kind,amount,expected,diff,staff_id,ts,note) VALUES(?,?,?,?,?,?,?,?,?)",
                 branch_id, day_str, kind, amount, expected, diff, staff_id, self.clock(), note.strip()[:120])
        if kind == "open":
            self.log_activity(staff_id, "cash_drawer", "Opening Cash recorded", f"Opening float saved: ₹{amount}", "completed", branch_id, f"drawer-open:{day_str}:{branch_id}", 86400)
        else:
            st = "warning" if (diff and abs(diff) > 20) else "completed"
            diff_txt = f"Diff {diff:+d}" if diff else "Balanced"
            self.log_activity(staff_id, "cash_drawer", "Closing Cash counted", f"Counted ₹{amount} (Expected ₹{expected}, {diff_txt})", st, branch_id, f"drawer-close:{day_str}:{branch_id}", 86400)
        if diff and abs(diff) > 20:
            word = "short" if diff < 0 else "over"
            self.ins("INSERT INTO incidents(ts,kind,checkpoint,severity,title,detail,source,amount,status,staff_id,branch_id) VALUES(?,?,?,?,?,?,?,?,'open',?,?)",
                     self.clock(), "CASH_MISMATCH", "billing", "warning", f"Cash drawer is Rs {abs(diff)} {word}",
                     f"Counted Rs {amount}, bills say Rs {expected}. {note.strip()}", self._src, abs(diff), staff_id, branch_id)
        self.publish("changed")
        return self.drawer(branch_id)

    def _day(self):
        return datetime.fromtimestamp(self.clock()).replace(hour=0, minute=0, second=0, microsecond=0)

    def _score(self, start, end):
        # A dismissed incident is a false alarm: its failed check leaves the score.
        rows = self.q("""SELECT c.checkpoint k, SUM(c.passed) p, COUNT(*) n FROM checks c LEFT JOIN incidents i ON i.id=c.incident_id
                         WHERE c.ts>=? AND c.ts<? AND COALESCE(i.status,'')!='dismissed' GROUP BY 1""", start.timestamp(), end.timestamp())
        return rules.score({r["k"]: (r["p"], r["n"]) for r in rows})

    def report(self):
        day = self._day()
        t0, t1 = day.timestamp(), (day + timedelta(days=1)).timestamp()
        today = self._score(day, day + timedelta(days=1))
        trend = []
        for n in range(7, -1, -1):
            d = day - timedelta(days=n)
            trend.append({"date": d.strftime("%Y-%m-%d"), "label": "Today" if n == 0 else d.strftime("%a"),
                          "score": self._score(d, d + timedelta(days=1))["total"], "sample": n > 0})
        o = self.q("SELECT COUNT(*) n, COALESCE(SUM(upsold),0) u, COALESCE(SUM(offered),0) o FROM orders WHERE ts>=? AND status!='cancelled'", t0)[0]
        paid = self.q("SELECT COUNT(*) n, COALESCE(SUM(total),0) t FROM bills WHERE ts>=? AND status='paid'", t0)[0]
        hosp = self.q("""SELECT AVG(c.value) v FROM checks c LEFT JOIN incidents i ON i.id=c.incident_id
                         WHERE c.checkpoint='hospitality' AND c.ts>=? AND c.ts<? AND COALESCE(i.status,'')!='dismissed'""", t0, t1)[0]["v"]
        leak = self.q("SELECT COALESCE(SUM(amount),0) v FROM incidents WHERE ts>=? AND ts<? AND status!='dismissed'", t0, t1)[0]["v"]
        by = {c["key"]: c for c in today["checkpoints"]}
        return {"generated": self.clock(), **today, "trend": trend,
                "kpis": {"customers": by["greeting"]["checks"], "orders": paid["n"], "sales": paid["t"],
                         "upsell_pct": round(o["u"] / o["o"] * 100) if o["o"] else None,
                         "billing_match": by["billing"]["score"], "leakage": leak,
                         "cold_chain": by["cold_chain"]["score"] if "cold_chain" in by else None, "hospitality": round(hosp) if hosp is not None else None},
                "incidents": self.q("SELECT * FROM incidents WHERE ts>=? ORDER BY ts DESC LIMIT 60", (day - timedelta(days=7)).timestamp())}

    def state(self):
        queue = self.q("SELECT * FROM orders WHERE status='new' ORDER BY id LIMIT 30")
        every = int(self.config()["loyalty"]["every"]) if self.config else 10
        for o in queue:
            o["items"] = json.loads(o["items"])
            if o["phone"]:
                o["visits"] = self.visits(o["phone"]) + 1
                o["reward_due"] = o["visits"] % every == 0
        bills = self.q("SELECT id,ts,bill_no,total,payment,status,phone,staff_id,label FROM bills ORDER BY id DESC LIMIT 12")
        return {"now": self.clock(), "devices": self.devices(), "queue": queue, "bills": bills, "zone": self.zone(),
                "handovers": self.q("SELECT h.*, b.total bill_total FROM handovers h LEFT JOIN bills b ON b.id=h.bill_id ORDER BY h.id DESC LIMIT 8"),
                "inside": len(self.entries), "report": self.report()}

    # --- sample data ---
    def reset(self):
        assert self.demo, "reset is for the pitch demo only"
        for t in ("checks", "incidents", "orders", "bills", "handovers", "devices", "sop_events", "sop_results", "checklist_log", "checklist_eval", "outbox", "report_log"):
            self.db.execute(f"DELETE FROM {t}")
        for f in self.snaps.glob("*.jpg"):
            f.unlink()
        self._clear_memory()
        self._seed()
        self.publish("reset")

    def _seed(self):
        rnd, now, midnight = random.Random(42), self.clock(), self._day()
        base = {"greeting": .86, "ordering": .93, "discipline": .84, "hospitality": .88, "billing": .95}
        self.db.execute("BEGIN")
        for ago in range(7, 0, -1):
            d = (midnight - timedelta(days=ago)).timestamp()
            drift = rnd.uniform(-.07, .04) + (7 - ago) * .006
            for key, p in base.items():
                for _ in range(rnd.randint(30, 42)):
                    ok = rnd.random() < min(.99, p + drift)
                    v = (rnd.randint(72, 96) if ok else rnd.randint(48, 68)) if key == "hospitality" else None
                    self.check(key, ok, "sample", v, ts=d + rnd.uniform(11, 22.5) * 3600)
        # Today so far: never before midnight or in the future.
        span = min(now - midnight.timestamp(), 3 * 3600)

        def when():
            return now - rnd.uniform(.05, .95) * span

        for key, n in {"greeting": 8, "ordering": 6, "discipline": 5, "hospitality": 6, "billing": 6}.items():
            for i in range(n):
                v = rnd.randint(80, 95) if key == "hospitality" else None
                self.check(key, not (key == "greeting" and i == 0), "sample", v, ts=when())
        for _ in range(6):
            fl = [rnd.choice(list(BY_ID)) for _ in range(rnd.choice([1, 2]))]
            item = {"flavours": fl, "container": rnd.choice(["cup", "waffle", "waffle"])}
            item = {**item, "label": item_label(item), "price": item_price(item)}
            self.ins("INSERT INTO orders(ts,items,total,offered,upsold,billed,source,status) VALUES(?,?,?,1,?,1,'sample','billed')",
                     when(), json.dumps([item]), item["price"], int(item["container"] == "waffle"))
        past = [(1, "UNBILLED_HANDOVER", "billing", "critical", "Item handed over without a bill", "Kesar Pista, single: no matching bill.", 100),
                (2, "STAFF_PHONE_VIOLATION", "discipline", "warning", "Phone used behind the counter", "A phone was in the staff area for 3 seconds or more.", 0),
                (5, "LATE_GREETING", "greeting", "warning", "Customer not greeted in time", "No greeting within 10 seconds of entry.", 0)]
        for ago, kind, cp, sev, title, detail, amt in past:
            self.incident(kind, cp, sev, title, detail, "sample", amt,
                          ts=(midnight - timedelta(days=ago)).timestamp() + 17.4 * 3600, status="confirmed")
        self.db.execute("COMMIT")
