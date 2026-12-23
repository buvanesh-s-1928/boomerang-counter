"""Messages to the owner and to customers. Every message goes through a database outbox, so nothing is lost
when the internet drops: it retries with growing waits and shows as failed if it never gets through."""
import asyncio
import json
import re
import smtplib
import ssl
from email.message import EmailMessage

import httpx

from . import billing

BACKOFF = [30, 120, 600, 1800, 7200]
RANK = {"warning": 1, "critical": 2}
CHANNELS = ("whatsapp", "telegram", "email")


def one_line(text, limit=900) -> str:
    """WhatsApp template values may not hold line breaks, tabs or long runs of spaces, or be empty."""
    t = re.sub(r"\s*[\r\n\t]+\s*", " | ", str(text)).strip()
    t = re.sub(r" {4,}", "   ", t)
    return (t[:limit] or "-")


class Permanent(Exception):
    """The provider said this message will never work, so retrying is pointless."""


class Notifier:
    def __init__(self, store, settings, http: httpx.AsyncClient | None = None, wa_base="https://graph.facebook.com/v21.0",
                 tg_base="https://api.telegram.org"):
        self.store, self.settings = store, settings
        self.http = http or httpx.AsyncClient(timeout=20)
        self.wa_base, self.tg_base = wa_base.rstrip("/"), tg_base.rstrip("/")

    # --- what is set up ---
    def configured(self) -> dict[str, bool]:
        c, s = self.settings.get(), self.settings.secrets()
        smtp = c["smtp"]
        return {
            "whatsapp": bool(s.get("whatsapp_token") and c["whatsapp"]["phone_number_id"]),
            "telegram": bool(s.get("telegram_token")),
            "email": bool(smtp["host"] and smtp["sender"]),
        }

    def owner_to(self, channel: str) -> str:
        o = self.settings.get()["owner"]
        return {"whatsapp": o["whatsapp"], "telegram": o["telegram_chat"], "email": o["email"]}[channel]

    # --- queueing ---
    def enqueue(self, channel, recipient, kind, payload, dedupe=None, cooldown=0, delay=0) -> int | None:
        if not recipient:
            return None
        now = self.store.clock()
        if dedupe and cooldown and self.store.q("SELECT 1 FROM outbox WHERE dedupe=? AND ts>? LIMIT 1", dedupe, now - cooldown):
            return None
        oid = self.store.ins("INSERT INTO outbox(ts,channel,recipient,kind,payload,next_at,dedupe) VALUES(?,?,?,?,?,?,?)",
                             now, channel, recipient, kind, json.dumps(payload), now + delay, dedupe)
        self.store.publish("outbox")
        return oid

    def to_owner(self, kind, text, channels, subject=None, html=None, photo=None, template=None, params=None, dedupe=None, cooldown=0) -> list[str]:
        """Queue a message on each chosen channel that is set up and has an owner address. Returns the channels used."""
        ready, used = self.configured(), []
        for ch in channels:
            if ch not in CHANNELS or not ready[ch]:
                continue
            payload = {"text": text, "subject": subject or text.split("\n")[0], "html": html, "photo": photo}
            if ch == "whatsapp" and template:
                payload = {"template": template, "params": [one_line(p) for p in (params or [text])], "text": text}
            if self.enqueue(ch, self.owner_to(ch), kind, payload, f"{dedupe}:{ch}" if dedupe else None, cooldown):
                used.append(ch)
        return used

    def alert(self, inc: dict):
        c = self.settings.get()
        a = c["alerts"]
        if not a["instant"] or inc.get("source") == "sample" or RANK.get(inc["severity"], 0) < RANK.get(a["min_severity"], 1):
            return []
        from datetime import datetime
        when = datetime.fromtimestamp(inc["ts"]).strftime("%I:%M %p").lstrip("0")
        name = c["brand"]["name"]
        icon = "🔴" if inc["severity"] == "critical" else "🟠"
        text = f"{icon} {name}: {inc['title']}\n{when}. {inc['detail']}"
        if inc["amount"]:
            text += f"\nAt risk: Rs {inc['amount']}"
        photo = self.store.snaps / f"{inc['id']}.jpg" if inc.get("snapshot") else None
        return self.to_owner("alert", text, a["channels"], subject=f"{inc['title']} - {name}",
                             photo=str(photo) if photo else None, template=c["whatsapp"]["alert_template"] or None,
                             params=[inc["title"], when, inc["detail"]], dedupe=f"{inc['kind']}:{inc['title']}:{inc['severity']}",
                             cooldown=a["cooldown_s"])

    def bill_to_customer(self, bill: dict) -> int | None:
        """WhatsApp receipt. Returns the outbox id, or None when WhatsApp is not set up or the customer left no number."""
        c = self.settings.get()
        if not (bill.get("phone") and c["receipt"]["send_whatsapp"] and self.configured()["whatsapp"]):
            return None
        text = billing.receipt_text(bill, c)
        items = ", ".join(i["label"] for i in bill["items"])
        payload = {"text": text, "template": c["whatsapp"]["bill_template"] or None,
                   "params": [one_line(c["brand"]["name"]), bill["bill_no"], str(bill["total"]), one_line(items, 300)]}
        if not payload["template"]:
            payload.pop("template")
        return self.enqueue("whatsapp", bill["phone"], "bill", payload, dedupe=f"bill:{bill['id']}", cooldown=86400)

    # --- sending ---
    async def pump(self):
        now = self.store.clock()
        for row in self.store.q("SELECT * FROM outbox WHERE status='queued' AND next_at<=? ORDER BY id LIMIT 10", now):
            await self.deliver(row)

    async def deliver(self, row: dict):
        payload = json.loads(row["payload"])
        try:
            await getattr(self, f"_{row['channel']}")(row["recipient"], payload)
        except Permanent as e:
            self.store.ins("UPDATE outbox SET status='failed', attempts=attempts+1, error=? WHERE id=?", str(e)[:300], row["id"])
        except Exception as e:  # network, timeout, 5xx, rate limit
            n = row["attempts"] + 1
            if n > len(BACKOFF):
                self.store.ins("UPDATE outbox SET status='failed', attempts=?, error=? WHERE id=?", n, str(e)[:300], row["id"])
            else:
                self.store.ins("UPDATE outbox SET attempts=?, next_at=?, error=? WHERE id=?", n, self.store.clock() + BACKOFF[n - 1], str(e)[:300], row["id"])
        else:
            self.store.ins("UPDATE outbox SET status='sent', attempts=attempts+1, sent_ts=?, error=NULL WHERE id=?", self.store.clock(), row["id"])
        self.store.publish("outbox")

    @staticmethod
    def _check(r: httpx.Response):
        if r.status_code < 300:
            return
        detail = r.text[:200]
        if r.status_code == 429 or r.status_code >= 500:
            raise RuntimeError(f"{r.status_code} {detail}")
        raise Permanent(f"{r.status_code} {detail}")

    async def _whatsapp(self, to, p):
        c, token = self.settings.get()["whatsapp"], self.settings.secret("whatsapp_token")
        if p.get("template"):
            body = {"messaging_product": "whatsapp", "to": to, "type": "template",
                    "template": {"name": p["template"], "language": {"code": c["lang"]},
                                 "components": [{"type": "body", "parameters": [{"type": "text", "text": one_line(x)} for x in p["params"]]}]}}
        else:  # only delivered inside WhatsApp's 24 hour window after the person last wrote to us
            body = {"messaging_product": "whatsapp", "to": to, "type": "text", "text": {"body": p["text"][:4000]}}
        self._check(await self.http.post(f"{self.wa_base}/{c['phone_number_id']}/messages", json=body, headers={"Authorization": f"Bearer {token}"}))

    async def _telegram(self, chat, p):
        base = f"{self.tg_base}/bot{self.settings.secret('telegram_token')}"
        if p.get("photo"):
            try:
                with open(p["photo"], "rb") as f:
                    data = f.read()
            except OSError:
                data = None
            if data:
                self._check(await self.http.post(f"{base}/sendPhoto", data={"chat_id": chat, "caption": p["text"][:1000]}, files={"photo": ("snapshot.jpg", data, "image/jpeg")}))
                return
        self._check(await self.http.post(f"{base}/sendMessage", json={"chat_id": chat, "text": p["text"][:4000]}))

    async def _email(self, to, p):
        await asyncio.to_thread(self._smtp, to, p)

    def _smtp(self, to, p):
        c, pw = self.settings.get()["smtp"], self.settings.secret("smtp_password")
        msg = EmailMessage()
        msg["From"], msg["To"], msg["Subject"] = c["sender"], to, p["subject"][:200]
        msg.set_content(p["text"])
        if p.get("html"):
            msg.add_alternative(p["html"], subtype="html")
        if p.get("photo"):
            try:
                with open(p["photo"], "rb") as f:
                    msg.add_attachment(f.read(), maintype="image", subtype="jpeg", filename="snapshot.jpg")
            except OSError:
                pass
        ctx = ssl.create_default_context()
        port = int(c["port"])
        smtp = smtplib.SMTP_SSL(c["host"], port, context=ctx, timeout=20) if c["tls"] == "ssl" else smtplib.SMTP(c["host"], port, timeout=20)
        with smtp:
            if c["tls"] == "starttls":
                smtp.starttls(context=ctx)
            if c["user"]:
                smtp.login(c["user"], pw)
            smtp.send_message(msg)

    def status(self) -> dict:
        rows = self.store.q("SELECT status, COUNT(*) n FROM outbox WHERE ts>? GROUP BY status", self.store.clock() - 7 * 86400)
        out = {"queued": 0, "sent": 0, "failed": 0, **{r["status"]: r["n"] for r in rows}}
        out["recent_failed"] = self.store.q("SELECT id,ts,channel,kind,error FROM outbox WHERE status='failed' ORDER BY id DESC LIMIT 5")
        return out

    def retry_failed(self) -> int:
        n = self.store.db.execute("UPDATE outbox SET status='queued', attempts=0, next_at=? WHERE status='failed'", (self.store.clock(),)).rowcount
        self.store.publish("outbox")
        return n
