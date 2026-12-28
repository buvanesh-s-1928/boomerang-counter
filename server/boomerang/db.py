"""The shop's one database file. Everything is synchronous and runs on the event loop thread."""
import json
import sqlite3
import time
from datetime import datetime
from pathlib import Path

SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS flavours(id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, per100g INT, said TEXT NOT NULL DEFAULT '[]',
  sold_out INT NOT NULL DEFAULT 0, hidden INT NOT NULL DEFAULT 0, pos INT NOT NULL);
CREATE TABLE IF NOT EXISTS bills(id INTEGER PRIMARY KEY, ts REAL NOT NULL, fy TEXT NOT NULL, seq INT NOT NULL, bill_no TEXT NOT NULL,
  items TEXT NOT NULL, grams INT NOT NULL, total INT NOT NULL, tax_rate REAL NOT NULL, subtotal_p INT, tax_p INT, cgst_p INT, sgst_p INT, round_p INT,
  payment TEXT NOT NULL, tendered INT, change_due INT, staff_id INT, token TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'paid', void_reason TEXT, void_ts REAL, void_by INT,
  UNIQUE(fy, seq));
CREATE INDEX IF NOT EXISTS bills_ts ON bills(ts);
CREATE TABLE IF NOT EXISTS mail(id INTEGER PRIMARY KEY, ts REAL NOT NULL, bill_id INT NOT NULL, address TEXT, status TEXT NOT NULL DEFAULT 'waiting',
  tries INT NOT NULL DEFAULT 0, next_at REAL NOT NULL DEFAULT 0, error TEXT);
CREATE TABLE IF NOT EXISTS staff(id INTEGER PRIMARY KEY, name TEXT, role TEXT, pin_hash TEXT, active INT DEFAULT 1, created REAL);
CREATE TABLE IF NOT EXISTS login_fails(staff_id INT, ts REAL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, staff_id INT, created REAL, expires REAL);
CREATE TABLE IF NOT EXISTS moments(id INTEGER PRIMARY KEY, ts REAL NOT NULL, kind TEXT NOT NULL, staff_id INT, photo BLOB, seen INT NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS moments_ts ON moments(ts);
CREATE TABLE IF NOT EXISTS taught(id INTEGER PRIMARY KEY, ts REAL NOT NULL, flavour TEXT NOT NULL, sig TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS log(id INTEGER PRIMARY KEY, ts REAL NOT NULL, kind TEXT NOT NULL, staff_id INT, why TEXT, what TEXT, grams INT, value INT);
CREATE INDEX IF NOT EXISTS log_ts ON log(ts);
CREATE TRIGGER IF NOT EXISTS log_kept BEFORE DELETE ON log BEGIN SELECT RAISE(ABORT, 'The log is never deleted'); END;
CREATE TRIGGER IF NOT EXISTS log_fixed BEFORE UPDATE ON log BEGIN SELECT RAISE(ABORT, 'The log is never changed'); END;
CREATE TRIGGER IF NOT EXISTS bills_kept BEFORE DELETE ON bills WHEN OLD.fy<>'sample' BEGIN SELECT RAISE(ABORT, 'Bills are never deleted'); END;
CREATE TABLE IF NOT EXISTS closes(id INTEGER PRIMARY KEY, ts REAL NOT NULL, staff_id INT, expected INT NOT NULL, counted INT NOT NULL, left_in INT NOT NULL);
CREATE TABLE IF NOT EXISTS watched(slot INT NOT NULL, staff_id INT NOT NULL, here REAL NOT NULL, phone REAL NOT NULL, away REAL NOT NULL, PRIMARY KEY(slot, staff_id));
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
"""


class Db:
    def __init__(self, folder: Path, clock=time.time):
        self.folder, self.clock = Path(folder), clock
        self.folder.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.folder / "boomerang.db", isolation_level=None, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)
        for table, col, kind in (("bills", "sample", "INT NOT NULL DEFAULT 0"), ("bills", "ref", "TEXT"), ("sessions", "seen", "REAL")):      # a shop file from an earlier version
            if col not in {r["name"] for r in self.q(f"PRAGMA table_info({table})")}:
                self.db.execute(f"ALTER TABLE {table} ADD COLUMN {col} {kind}")

    def q(self, sql, *a) -> list[dict]:
        return [dict(r) for r in self.db.execute(sql, a)]

    def one(self, sql, *a) -> dict | None:
        r = self.db.execute(sql, a).fetchone()
        return dict(r) if r else None

    def ins(self, sql, *a) -> int:
        return self.db.execute(sql, a).lastrowid

    def get(self, key, default=None):
        r = self.one("SELECT v FROM settings WHERE k=?", key)
        return json.loads(r["v"]) if r else default

    def put(self, key, value):
        self.ins("INSERT INTO settings VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", key, json.dumps(value))

    def backup(self, keep=48):
        """One checked copy an hour. The newest 48 are kept."""
        folder = self.folder / "backups"
        folder.mkdir(exist_ok=True)
        dest = folder / f"boomerang-{datetime.fromtimestamp(self.clock()):%Y%m%d-%H}.db"
        if dest.exists():
            return
        part = dest.with_suffix(".part")
        part.unlink(missing_ok=True)
        out = sqlite3.connect(part)
        try:
            self.db.backup(out)
            ok = out.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        finally:
            out.close()
        if not ok:
            part.unlink(missing_ok=True)
            raise RuntimeError("The backup copy failed its check")
        part.rename(dest)
        for old in sorted(folder.glob("boomerang-*.db"))[:-keep]:
            old.unlink(missing_ok=True)
