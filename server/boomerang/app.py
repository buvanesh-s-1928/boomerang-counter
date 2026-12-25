"""The counter's web server: sign-in, the live sale, bills, the owner's pages, and the one page a customer's phone can open."""
import asyncio
import base64
import contextlib
import csv
import io
import json
import os
import re
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import auth as authmod, billing, phone, voice
from .db import Db
from .mail import Mail
from .menu import Menu
from .sale import Sale
from .settings import Settings
from .shopday import ShopDay

ROOT = Path(__file__).resolve().parents[2]
LOCAL = {"localhost", "127.0.0.1", "testserver"}
LOOPBACK = {"127.0.0.1", "::1", "testclient"}
# Pages may only talk to this server, so nothing from the shop's camera can leave the machine.
CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
       "worker-src 'self' blob:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'")
MOMENT_GAP_S = {"phone": 30, "empty": 120}
KEEP_MOMENTS_S = 7 * 86400


class First(BaseModel):
    shop: str = Field(min_length=2, max_length=60)
    name: str = Field(min_length=1, max_length=40)
    pin: str


class Login(BaseModel):
    staff_id: int
    pin: str = Field(max_length=8)


class Reading(BaseModel):
    grams: int | None = Field(None, ge=-20000, le=50000)
    steady: bool = False
    test: bool = False


class Pick(BaseModel):
    flavours: list[str] = Field(max_length=10)


class Typed(BaseModel):
    grams: int | None = Field(None, ge=0, le=20000)


class Ask(BaseModel):
    how: Literal["qr", "cash"]


class Paid(BaseModel):
    tendered: int | None = Field(None, ge=0, le=1_000_000)


class Void(BaseModel):
    reason: str = Field(min_length=3, max_length=120)


class NewFlavour(BaseModel):
    name: str
    color: str
    per100g: int | None = None


class EditFlavour(BaseModel):
    name: str | None = None
    color: str | None = None
    per100g: int | None = None
    sold_out: bool | None = None
    hidden: bool | None = None


class Fill(BaseModel):
    grams: int = Field(ge=0, le=50_000)


class Watched(BaseModel):
    """Seconds since the last report. The camera reports twice a minute."""
    here: float = Field(ge=0, le=120)
    phone: float = Field(ge=0, le=120)
    away: float = Field(ge=0, le=120)


class Colours(BaseModel):
    l: list[float] = Field(min_length=11, max_length=11)
    a: list[float] = Field(min_length=11, max_length=11)
    b: list[float] = Field(min_length=11, max_length=11)
    t: list[float] = Field(min_length=2, max_length=2)
    p: float


class Look(BaseModel):
    """What the camera made of one tub: numbers only, never the picture."""
    flavour: str
    sig: Colours
    e: str | None = Field(None, max_length=800, pattern=r"^[A-Za-z0-9+/=]+$")      # CLIP's 512 numbers, packed


class Person(BaseModel):
    name: str
    pin: str
    role: Literal["staff", "owner"] = "staff"


class NewPin(BaseModel):
    pin: str


class Secret(BaseModel):
    password: str = Field(max_length=200)


class Moment(BaseModel):
    kind: Literal["phone", "empty"]
    photo: str | None = Field(None, max_length=250_000)


class Address(BaseModel):
    address: str = Field(max_length=200)


def create_app(data_dir=None, clock=time.time, background=True, send_mail=None) -> FastAPI:
    folder = Path(data_dir or os.getenv("BOOMERANG_DATA", ROOT / "data"))
    db = Db(folder, clock)
    settings, menu = Settings(db), Menu(db)
    auth, mail = authmod.Auth(db), Mail(db, settings, folder, send_mail)
    ears = voice.Ears(ROOT / "models")
    link = phone.Link(settings, folder)
    days = ShopDay(db, menu, clock)
    screens: set[asyncio.Event] = set()
    rev = 0

    def save_bill(lines, payment, tendered, staff_id, token) -> dict:
        now, cfg = clock(), settings.value
        calc, fy = billing.compute(lines, cfg["tax"]), billing.fy_of(now)
        db.ins("BEGIN IMMEDIATE")
        try:
            seq = db.one("SELECT COALESCE(MAX(seq),0)+1 n FROM bills WHERE fy=?", fy)["n"]
            bid = db.ins("""INSERT INTO bills(ts,fy,seq,bill_no,items,grams,total,tax_rate,subtotal_p,tax_p,cgst_p,sgst_p,round_p,payment,tendered,change_due,staff_id,token)
                            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""", now, fy, seq, billing.bill_no(cfg["shop"]["prefix"], fy, seq), json.dumps(lines),
                         sum(l["grams"] for l in lines), calc["total"], cfg["tax"]["rate"], calc["subtotal_p"], calc["tax_p"], calc["cgst_p"], calc["sgst_p"], calc["round_p"],
                         payment, tendered, tendered - calc["total"] if tendered is not None else None, staff_id, token)
            days.sold(lines)
            db.ins("COMMIT")
        except Exception:
            db.ins("ROLLBACK")
            raise
        return bill(bid)

    def bill(bid: int) -> dict | None:
        b = db.one("SELECT b.*, s.name staff FROM bills b LEFT JOIN staff s ON s.id=b.staff_id WHERE b.id=?", bid)
        return {**b, "items": json.loads(b["items"])} if b else None

    sale = Sale(menu, settings, clock, save_bill, link.url)

    def changed(saved=False):
        nonlocal rev
        rev += saved
        for e in screens:
            e.set()

    # --- jobs that run by themselves ---
    async def every(seconds: float, job):
        while True:
            try:
                r = job()
                if asyncio.iscoroutine(r):
                    await r
            except Exception as e:
                print(f"{getattr(job, '__name__', 'job')} failed: {e!r}", flush=True)
            await asyncio.sleep(seconds)

    was_online = False

    def watch_sale():
        nonlocal was_online
        if sale.tick() or sale.online != was_online:
            was_online = sale.online
            changed()

    async def post_mail():
        row = mail.due()
        if not row:
            return
        b = bill(row["bill_id"])
        try:
            await asyncio.to_thread(mail.send, row["address"], *phone.email(b, settings.value["shop"], link.url(), menu))
            mail.sent(row, None)
        except Exception as e:
            mail.sent(row, f"{type(e).__name__}: {e}")

    def tidy():
        db.backup()
        db.ins("DELETE FROM moments WHERE ts<?", clock() - KEEP_MOMENTS_S)

    @contextlib.asynccontextmanager
    async def life(_):
        jobs = [asyncio.create_task(every(s, j)) for s, j in ((.5, watch_sale), (2, post_mail), (600, tidy))] if background else []
        yield
        for j in jobs:
            j.cancel()
        await asyncio.gather(*jobs, return_exceptions=True)
        db.db.close()

    app = FastAPI(title="Boomerang", lifespan=life, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.db, app.state.sale, app.state.settings, app.state.mail, app.state.post_mail = db, sale, settings, mail, post_mail

    def at_the_counter(c) -> bool:
        """True only for a browser on this very computer. Anything that came over Wi-Fi or through the public link is a customer's phone."""
        host = c.headers.get("host", "").rsplit(":", 1)[0]
        relayed = any(h in c.headers for h in ("x-forwarded-for", "x-forwarded-host", "forwarded", "cf-connecting-ip", "cf-ray", "x-real-ip"))
        return bool(c.client) and c.client.host in LOOPBACK and host in LOCAL and not relayed

    def own_page(c) -> bool:
        """Other websites open in the same browser must not drive this server."""
        origin = c.headers.get("origin")
        return not origin or re.sub(r"^\w+://", "", origin) == c.headers.get("host") or (at_the_counter(c) and bool(re.fullmatch(r"http://(localhost|127\.0\.0\.1)(:\d+)?", origin)))

    @app.middleware("http")
    async def door(request: Request, call_next):
        if not at_the_counter(request) and not request.url.path.startswith("/b/"):
            return PlainTextResponse("Not found", 404)
        if not own_page(request):
            return JSONResponse({"detail": "Not allowed"}, 403)
        r = await call_next(request)
        r.headers.update({"Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Permissions-Policy": "camera=(self), microphone=(self), geolocation=()"})
        return r

    @app.exception_handler(ValueError)
    async def plain_words(_, e: ValueError):
        return JSONResponse({"detail": str(e)}, 409)

    # --- who is asking ---
    def staff(request: Request) -> dict:
        u = auth.who(request.cookies.get(authmod.COOKIE))
        if not u:
            raise HTTPException(401, "Please sign in")
        return u

    def owner(u=Depends(staff)) -> dict:
        if u["role"] != "owner":
            raise HTTPException(403, "Only the owner can do this")
        return u

    def let_in(response: Response, request: Request, staff_id: int, pin: str) -> dict:
        try:
            token, who = auth.login(staff_id, pin, request.client.host)
        except PermissionError as e:
            raise HTTPException(429, str(e))
        except ValueError as e:
            raise HTTPException(401, str(e))
        response.set_cookie(authmod.COOKIE, token, max_age=authmod.SESSION_S, httponly=True, samesite="strict", path="/")
        return who

    @app.get("/api/health")
    async def health():
        db.one("SELECT 1")
        return {"ok": True}

    @app.get("/api/me")
    async def me(request: Request):
        u = auth.who(request.cookies.get(authmod.COOKIE))
        return {"shop": settings.value["shop"]["name"], "new": not auth.has_owner(), "user": u, "people": [] if u else auth.roster()}

    @app.post("/api/first", status_code=201)
    async def first(b: First, request: Request, response: Response):
        if auth.has_owner():
            raise HTTPException(409, "This shop is already set up")
        sid = auth.add_staff(b.name, b.pin, "owner")
        settings.update({"shop": {"name": b.shop.strip()}})
        return let_in(response, request, sid, b.pin)

    @app.post("/api/login")
    async def login(b: Login, request: Request, response: Response):
        return let_in(response, request, b.staff_id, b.pin)

    @app.post("/api/logout")
    async def logout(request: Request, response: Response):
        auth.logout(request.cookies.get(authmod.COOKIE))
        response.delete_cookie(authmod.COOKIE, path="/")
        return {"ok": True}

    # --- the scale and the live sale ---
    @app.post("/api/scale")
    async def scale(r: Reading):
        """From scale/weight_reader.py, several times a second. Only this computer can call it."""
        before = (sale.grams, sale.steady, sale.online, sale.clear_above)
        sale.reading(r.grams, r.steady, r.test)
        if before != (sale.grams, sale.steady, sale.online, sale.clear_above):
            changed()
        return {"ok": True}

    def did(fn, *a):
        fn(*a)
        changed()
        return sale.staff()

    @app.put("/api/sale/flavours")
    async def pick(b: Pick, _=Depends(staff)):
        return did(sale.pick, b.flavours)

    @app.put("/api/sale/weight")
    async def weight(b: Typed, _=Depends(staff)):
        return did(sale.type_weight, b.grams)

    @app.post("/api/sale/tubs")
    async def add_tub(_=Depends(staff)):
        return did(sale.add_tub)

    @app.put("/api/sale/tubs/{n}")
    async def change_tub(n: int, b: Pick, _=Depends(staff)):
        return did(sale.change, n, b.flavours)

    @app.delete("/api/sale/tubs/{n}")
    async def remove_tub(n: int, _=Depends(staff)):
        return did(sale.remove, n)

    @app.post("/api/sale/ask")
    async def ask(b: Ask, _=Depends(staff)):
        return did(sale.ask, b.how)

    @app.post("/api/sale/back")
    async def back(_=Depends(staff)):
        return did(sale.back)

    @app.post("/api/sale/paid")
    async def paid(b: Paid, u=Depends(staff)):
        return did(sale.paid, u["id"], b.tendered)

    @app.post("/api/sale/clear")
    async def clear(_=Depends(staff)):
        return did(sale.clear)

    @app.post("/api/voice")
    async def hear(request: Request, _=Depends(staff)):
        if not ears.ready:
            raise HTTPException(503, "The microphone is not set up. Run scripts/voice.sh")
        data = await request.body()
        if len(data) > 500_000:
            raise HTTPException(413, "That recording is too long")
        text = await asyncio.to_thread(ears.hear, data, "Ice cream flavours: " + ", ".join(f["name"] for f in menu.all if not f["hidden"]) + ". Next tub. Cash. QR.")
        return {"text": text, **voice.understand(text, menu.all)}

    # --- bills ---
    def day_of(day: str | None) -> tuple[float, float, str]:
        try:
            d = datetime.strptime(day, "%Y-%m-%d") if day else datetime.fromtimestamp(clock()).replace(hour=0, minute=0, second=0, microsecond=0)
        except ValueError:
            raise HTTPException(422, "That is not a date") from None
        return d.timestamp(), (d + timedelta(days=1)).timestamp(), d.strftime("%Y-%m-%d")

    def bill_or_404(bid: int) -> dict:
        b = bill(bid)
        if not b:
            raise HTTPException(404, "No such bill")
        return b

    @app.get("/api/bills")
    async def bills(day: str | None = None, _=Depends(staff)):
        a, z, d = day_of(day)
        rows = db.q("""SELECT b.id, b.ts, b.bill_no, b.items, b.grams, b.total, b.payment, b.status, b.tax_rate, b.subtotal_p, b.cgst_p, b.sgst_p, b.round_p, b.tendered, b.change_due, s.name staff,
                       (SELECT status FROM mail m WHERE m.bill_id=b.id ORDER BY m.id DESC LIMIT 1) mail
                       FROM bills b LEFT JOIN staff s ON s.id=b.staff_id WHERE b.ts>=? AND b.ts<? ORDER BY b.id DESC""", a, z)
        return {"day": d, "bills": [{**r, "items": json.loads(r["items"])} for r in rows]}

    @app.get("/api/bills/{bid}")
    async def one_bill(bid: int, _=Depends(staff)):
        return {k: v for k, v in bill_or_404(bid).items() if k != "token"}

    @app.get("/api/bills/{bid}/receipt", response_class=HTMLResponse)
    async def receipt(bid: int, _=Depends(staff)):
        return billing.receipt_html(bill_or_404(bid), settings.value["shop"])

    @app.post("/api/bills/{bid}/void")
    async def void(bid: int, v: Void, u=Depends(owner)):
        if bill_or_404(bid)["status"] == "void":
            raise ValueError("That bill is already cancelled")
        db.ins("UPDATE bills SET status='void', void_reason=?, void_ts=?, void_by=? WHERE id=?", v.reason.strip(), clock(), u["id"], bid)
        return {"ok": True}

    @app.get("/api/export.csv")
    async def export(month: str, _=Depends(owner)):
        try:
            a = datetime.strptime(month, "%Y-%m")
        except ValueError:
            raise HTTPException(422, "That is not a month") from None
        z = (a + timedelta(days=32)).replace(day=1)
        out = io.StringIO()
        w = csv.writer(out)
        w.writerow(["Bill", "Date", "Time", "Items", "Grams", "Taxable value", "CGST", "SGST", "Round off", "Total", "Paid by", "Status", "Staff"])
        safe = lambda t: "'" + t if t[:1] in "=+-@\t" else t     # a name must never run as a formula in a spreadsheet
        for b in db.q("SELECT b.*, s.name staff FROM bills b LEFT JOIN staff s ON s.id=b.staff_id WHERE b.sample=0 AND b.ts>=? AND b.ts<? ORDER BY b.id", a.timestamp(), z.timestamp()):
            t = datetime.fromtimestamp(b["ts"])
            w.writerow([b["bill_no"], f"{t:%Y-%m-%d}", f"{t:%H:%M}", safe("; ".join(i["label"] for i in json.loads(b["items"]))), b["grams"], *(f"{b[k] / 100:.2f}" for k in ("subtotal_p", "cgst_p", "sgst_p", "round_p")),
                        b["total"], b["payment"], "cancelled" if b["status"] == "void" else "paid", safe(b["staff"] or "")])
        return Response("\ufeff" + out.getvalue(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="boomerang-{month}.csv"'})

    # --- the owner ---
    @app.get("/api/day")
    async def day(day: str | None = None, _=Depends(owner)):
        a, z, d = day_of(day)
        rows = [{**r, "items": json.loads(r["items"])} for r in db.q("SELECT ts,items,grams,total,payment,sample FROM bills WHERE status='paid' AND ts>=? AND ts<?", a, z)]
        hours, sold = [0] * 24, {}
        for r in rows:
            hours[datetime.fromtimestamp(r["ts"]).hour] += r["total"]
            for i in r["items"]:
                for f in i["flavours"]:      # a mixed tub counts equally towards each flavour in it
                    sold[f] = sold.get(f, 0) + i["grams"] / len(i["flavours"])
        top = sorted(sold.items(), key=lambda x: -x[1])[:6]
        return {"day": d, "total": sum(r["total"] for r in rows), "bills": len(rows), "grams": sum(r["grams"] for r in rows), "hours": hours,
                "by": {p: sum(r["total"] for r in rows if r["payment"] == p) for p in ("cash", "upi", "demo")},
                "top": [{"id": f, "name": menu.by_id[f]["name"], "color": menu.by_id[f]["color"], "grams": round(g)} for f, g in top if f in menu.by_id],
                "sample": any(r["sample"] for r in rows), "moments": db.one("SELECT COUNT(*) n FROM moments WHERE seen=0")["n"]}

    @app.get("/api/menu")
    async def get_menu(u=Depends(staff)):
        left = days.stock()
        return {"flavours": [{**f, "left": left.get(f["id"])} for f in menu.all if u["role"] == "owner" or not f["hidden"]], "rate": settings.value["weight"]["per100g"], "voice": ears.ready, "camera": settings.value["camera"]}

    @app.post("/api/menu", status_code=201)
    async def add_flavour(b: NewFlavour, _=Depends(owner)):
        f = menu.add(b.name, b.color, b.per100g)
        changed(True)
        return f

    @app.patch("/api/menu/{fid}")
    async def edit_flavour(fid: str, b: EditFlavour, u=Depends(staff)):
        if fid not in menu.by_id:
            raise HTTPException(404, "No such flavour")
        patch = b.model_dump(exclude_unset=True)
        if any(v is None for k, v in patch.items() if k != "per100g"):
            raise HTTPException(422, "That value is missing")
        if u["role"] != "owner" and set(patch) - {"sold_out"}:
            raise HTTPException(403, "Only the owner can change the menu")
        f = menu.edit(fid, patch)
        if not menu.sellable(fid) and fid in sale.flavours:
            sale.flavours = [x for x in sale.flavours if x != fid]
        changed(True)
        return f

    @app.put("/api/stock/{fid}")
    async def fill(fid: str, b: Fill, _=Depends(staff)):
        if fid not in menu.by_id:
            raise HTTPException(404, "No such flavour")
        days.fill(fid, b.grams)
        changed(True)
        return {"ok": True}

    @app.get("/api/month")
    async def month(_=Depends(owner)):
        return days.month()

    @app.post("/api/sample", status_code=201)
    async def sample(_=Depends(owner)):
        days.add_sample(settings.value["weight"]["per100g"], settings.value["tax"])
        changed(True)
        return {"ok": True}

    @app.delete("/api/sample")
    async def no_sample(_=Depends(owner)):
        days.drop_sample()
        changed(True)
        return {"ok": True}

    @app.get("/api/eye")
    async def looks(_=Depends(staff)):
        return [{"id": r["flavour"], **json.loads(r["sig"]), "taught": True} for r in db.q("SELECT flavour, sig FROM taught")]

    @app.post("/api/eye", status_code=201)
    async def teach(b: Look, _=Depends(staff)):
        if b.flavour not in menu.by_id:
            raise HTTPException(404, "No such flavour")
        db.ins("INSERT INTO taught(ts,flavour,sig) VALUES(?,?,?)", clock(), b.flavour, json.dumps(b.model_dump(exclude={"flavour"})))
        db.ins("DELETE FROM taught WHERE flavour=? AND id NOT IN (SELECT id FROM taught WHERE flavour=? ORDER BY id DESC LIMIT 12)", b.flavour, b.flavour)
        return {"ok": True}

    @app.delete("/api/eye")
    async def forget_looks(_=Depends(owner)):
        db.ins("DELETE FROM taught")
        return {"ok": True}

    @app.get("/api/settings")
    async def get_settings(_=Depends(owner)):
        return {**settings.value, "ready": {"mail": mail.ready, "voice": ears.ready, "phone": link.status()}, "people": auth.roster()}

    @app.patch("/api/settings")
    async def set_settings(patch: dict, _=Depends(owner)):
        settings.update(patch)
        changed(True)
        return await get_settings(_)

    @app.put("/api/settings/mail-password")
    async def mail_password(b: Secret, _=Depends(owner)):
        mail.set_password(b.password.replace(" ", ""))
        return {"ready": mail.ready}

    @app.post("/api/people", status_code=201)
    async def add_person(b: Person, _=Depends(owner)):
        return {"id": auth.add_staff(b.name, b.pin, b.role)}

    @app.put("/api/people/{sid}/pin")
    async def new_pin(sid: int, b: NewPin, _=Depends(owner)):
        auth.set_pin(sid, b.pin)
        return {"ok": True}

    @app.delete("/api/people/{sid}")
    async def remove_person(sid: int, _=Depends(owner)):
        auth.deactivate(sid)
        return {"ok": True}

    # --- the team camera ---
    @app.post("/api/watched")
    async def watched(b: Watched, u=Depends(staff)):
        days.watched(u["id"], b.here, b.phone, b.away)
        return {"ok": True}

    @app.get("/api/team")
    async def team(day: str | None = None, _=Depends(owner)):
        a, z, d = day_of(day)
        return {"day": d, "from": a, **days.team(a, z), "moments": db.q("SELECT m.id, m.ts, m.kind, m.photo IS NOT NULL photo, s.name staff FROM moments m LEFT JOIN staff s ON s.id=m.staff_id WHERE m.ts>=? AND m.ts<? ORDER BY m.id DESC LIMIT 60", a, z)}

    @app.post("/api/moments", status_code=201)
    async def moment(b: Moment, u=Depends(staff)):
        last = db.one("SELECT MAX(ts) t FROM moments WHERE kind=?", b.kind)["t"] or -1e9
        if clock() - last < MOMENT_GAP_S[b.kind]:
            return {"saved": False}
        photo = None
        if b.photo:
            try:
                photo = base64.b64decode(b.photo.removeprefix("data:image/jpeg;base64,"), validate=True)
            except ValueError:
                photo = b""
            if not photo.startswith(b"\xff\xd8\xff"):
                raise HTTPException(422, "The photo must be a JPEG")
        db.ins("INSERT INTO moments(ts,kind,staff_id,photo) VALUES(?,?,?,?)", clock(), b.kind, u["id"], photo)
        return {"saved": True}

    @app.get("/api/moments")
    async def moments(_=Depends(owner)):
        return db.q("SELECT m.id, m.ts, m.kind, m.seen, m.photo IS NOT NULL photo, s.name staff FROM moments m LEFT JOIN staff s ON s.id=m.staff_id ORDER BY m.id DESC LIMIT 60")

    @app.post("/api/moments/seen")
    async def moments_seen(_=Depends(owner)):
        db.ins("UPDATE moments SET seen=1")
        return {"ok": True}

    @app.get("/api/moments/{mid}.jpg")
    async def moment_photo(mid: int, _=Depends(owner)):
        r = db.one("SELECT photo FROM moments WHERE id=?", mid)
        if not r or not r["photo"]:
            raise HTTPException(404)
        return Response(r["photo"], media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})

    @app.delete("/api/moments/{mid}")
    async def forget_moment(mid: int, _=Depends(owner)):
        db.ins("DELETE FROM moments WHERE id=?", mid)
        return {"ok": True}

    # --- live screens ---
    @app.websocket("/ws/{screen}")
    async def live(sock: WebSocket, screen: Literal["staff", "customer"]):
        ok = at_the_counter(sock) and own_page(sock) and (screen == "customer" or auth.who(sock.cookies.get(authmod.COOKIE)))
        if not ok:
            await sock.close(1008)
            return
        await sock.accept()
        wake = asyncio.Event()
        wake.set()
        screens.add(wake)

        async def tell():
            while True:
                await wake.wait()
                wake.clear()
                await sock.send_json(sale.customer() if screen == "customer" else {"sale": sale.staff(), "rev": rev})
                await asyncio.sleep(.05)      # a restless scale never floods the screens

        teller = asyncio.create_task(tell())
        try:
            while True:
                await sock.receive_text()
        except WebSocketDisconnect:
            pass
        finally:
            screens.discard(wake)
            teller.cancel()

    # --- the customer's phone: the only part anyone outside this computer can reach ---
    def by_token(token: str) -> dict | None:
        r = db.one("SELECT id FROM bills WHERE token=?", token)
        return bill(r["id"]) if r else None

    @app.get("/b/files/{name}")
    async def phone_file(name: Literal["bill.css", "bill.js", "anek.woff2", "rupee.woff2"]):
        return FileResponse(phone.FILES / name, headers={"Cache-Control": "public, max-age=3600"})

    @app.get("/b/tubs/{name}")
    async def phone_tub(name: str):
        if not re.fullmatch(r"[a-z0-9]{1,24}\.webp", name) or not (phone.TUBS / name).is_file():
            raise HTTPException(404)
        return FileResponse(phone.TUBS / name, headers={"Cache-Control": "public, max-age=86400"})

    @app.get("/b/{token}", response_class=HTMLResponse)
    async def phone_page(token: str):
        return HTMLResponse(phone.page(settings.value["shop"]["name"]), headers={"Cache-Control": "no-store"})

    @app.post("/b/{token}/open")
    async def phone_open(token: str):
        """The page calls this once it is on screen, so a link preview or a scanner's peek never completes a sale."""
        fresh = sale.scanned(token)
        if fresh:
            changed()
        b = by_token(token)
        if not b:
            raise HTTPException(404, "This bill link is no longer active. Ask at the counter for a new one.")
        return {**phone.view(b, settings.value["shop"], menu), "fresh": fresh, "mail": mail.ready}

    @app.post("/b/{token}/mail")
    async def phone_mail(token: str, a: Address):
        b = by_token(token)
        if not b:
            raise HTTPException(404, "No such bill")
        if not mail.ready:
            raise HTTPException(503, "Email is not set up at this counter")
        mail.queue(b["id"], a.address)
        return {"ok": True}

    # --- the built web app ---
    dist = ROOT / "web" / "dist"
    if dist.exists():
        for sub in ("assets", "mediapipe", "clip", "scoops", "tubs", "samples"):
            if (dist / sub).exists():
                app.mount(f"/{sub}", StaticFiles(directory=dist / sub), name=sub)

        @app.get("/{path:path}")
        async def pages(path: str):
            if path.startswith("api/"):
                raise HTTPException(404)
            return FileResponse(dist / "index.html", headers={"Cache-Control": "no-cache"})

    return app
