"""Emails a bill. Mail waits in the database, so a dropped connection only delays it."""
import json
import re
import smtplib
import ssl
from email.message import EmailMessage
from pathlib import Path

from .db import Db
from .settings import Settings

ADDRESS = re.compile(r"^[^@\s<>\",;]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$")
WAITS = (10, 60, 600, 3600)
KEEP_ADDRESS_S = 30 * 86400
AN_HOUR = 60           # one counter never needs more, and more would get the shop's address blocked as spam
LINK_S = 2 * 86400     # a bill can be emailed from its page for two days


class Mail:
    def __init__(self, db: Db, settings: Settings, folder: Path, send=None):
        self.db, self.settings, self.path, self.send = db, settings, Path(folder) / "secrets.json", send or self._smtp

    def password(self) -> str:
        return json.loads(self.path.read_text())["mail"] if self.path.exists() else ""

    def set_password(self, value: str):
        self.path.write_text(json.dumps({"mail": value}))
        try:
            self.path.chmod(0o600)
        except OSError:
            pass

    @property
    def ready(self) -> bool:
        return bool(self.settings.value["mail"]["user"] and self.password())

    def queue(self, bill_id: int, address: str):
        address = address.strip()
        if len(address) > 120 or not ADDRESS.match(address):
            raise ValueError("Check that email address")
        if self.db.one("SELECT COUNT(*) n FROM mail WHERE bill_id=?", bill_id)["n"] >= 3:
            raise ValueError("This bill has already been sent three times")
        if (self.db.one("SELECT ts FROM bills WHERE id=?", bill_id) or {"ts": 0})["ts"] < self.db.clock() - LINK_S:
            raise ValueError("This bill is too old to email from here. Ask at the counter.")
        if self.db.one("SELECT COUNT(*) n FROM mail WHERE ts>?", self.db.clock() - 3600)["n"] >= AN_HOUR:
            raise ValueError("Too many bills were emailed in the last hour. Try again later.")
        self.db.ins("INSERT INTO mail(ts,bill_id,address) VALUES(?,?,?)", self.db.clock(), bill_id, address)

    def due(self) -> dict | None:
        self.db.ins("UPDATE mail SET address=NULL WHERE address IS NOT NULL AND ts<?", self.db.clock() - KEEP_ADDRESS_S)
        return self.db.one("SELECT * FROM mail WHERE status='waiting' AND address IS NOT NULL AND next_at<=? ORDER BY id LIMIT 1", self.db.clock()) if self.ready else None

    def sent(self, row: dict, error: str | None):
        if error is None:
            self.db.ins("UPDATE mail SET status='sent', error=NULL WHERE id=?", row["id"])
        elif row["tries"] >= len(WAITS):
            self.db.ins("UPDATE mail SET status='failed', error=? WHERE id=?", error[:200], row["id"])
        else:
            self.db.ins("UPDATE mail SET tries=tries+1, next_at=?, error=? WHERE id=?", self.db.clock() + WAITS[row["tries"]], error[:200], row["id"])

    def _smtp(self, to: str, subject: str, text: str, html: str):
        c = self.settings.value["mail"]
        m = EmailMessage()
        m["From"], m["To"], m["Subject"] = f"{self.settings.value['shop']['name'].replace(chr(10), ' ')} <{c['sender'] or c['user']}>", to, subject
        m.set_content(text)
        m.add_alternative(html, subtype="html")
        if c["port"] == 465:
            box = smtplib.SMTP_SSL(c["host"], c["port"], timeout=15, context=ssl.create_default_context())
        else:
            box = smtplib.SMTP(c["host"], c["port"], timeout=15)
            box.starttls(context=ssl.create_default_context())
        with box:
            box.login(c["user"], self.password())
            box.send_message(m)
