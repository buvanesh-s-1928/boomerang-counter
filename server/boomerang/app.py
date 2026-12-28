"""The counter's web server: sign-in, the live sale, bills, the owner's pages, and the one page a customer's phone can open."""
import asyncio
import base64
import contextlib
import csv
import io
import json
import os
import re
import secrets
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import auth as authmod, billing, phone
from .day import Day
from .db import Db
from .mail import Mail
from .menu import Menu
from .sale import Sale
from .settings import Settings

ROOT = Path(__file__).resolve().parents[2]
LOCAL = {"localhost", "127.0.0.1", "testserver"}
LOOPBACK = {"127.0.0.1", "::1", "testclient"}
# Pages may only talk to this server, so nothing from the shop's camera can leave the machine.
CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
       "worker-src 'self' blob:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'")
PHONE_GAP_S = 60               # one long call is one entry, not thirty
KEEP_MOMENTS_S = 7 * 86400     # phone photos are for checking, then they go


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


class Why(BaseModel):
    why: str | None = Field(None, max_length=20)


class Count(BaseModel):
    counted: int = Field(ge=0, le=10_000_000)
    left_in: int = Field(ge=0, le=10_000_000)


class Ask(BaseModel):
    how: Literal["qr", "cash"]


class Paid(BaseModel):
    tendered: int | None = Field(None, ge=0, le=1_000_000)
    ref: str | None = Field(None, max_length=4)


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


class Phone(BaseModel):
    photo: str = Field(max_length=400_000)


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


class Address(BaseModel):
    address: str = Field(max_length=200)


def create_app(data_dir=None, clock=time.time, background=True, send_mail=None) -> FastAPI:
    folder = Path(data_dir or os.getenv("BOOMERANG_DATA", ROOT / "data"))
    db = Db(folder, clock)
    settings, menu = Settings(db), Menu(db)
    auth, mail = authmod.Auth(db), Mail(db, settings, folder, send_mail)
    link = phone.Link(settings, folder)
    days = Day(db, menu, clock)
    screens: set[asyncio.Event] = set()
    rev = 0

    key_file = folder / "scale.key"      # only the program that reads the scale knows this
    if not key_file.exists():
        key_file.write_text(secrets.token_urlsafe(24))
    scale_key = key_file.read_text().strip()

    def save_bill(lines, payment, tendered, staff_id, token, ref) -> dict:
        now, cfg = clock(), settings.value
        calc, fy = billing.compute(lines, cfg["tax"]), billing.DEMO_FY if payment == "demo" else billing.fy_of(now)
        last = db.one("SELECT MAX(ts) t FROM bills WHERE sample=0")["t"]
        if last and now < last - 120:
            raise ValueError("This computer's clock is behind the last bill. Set the date and time first.")
        twin = ref and db.one("SELECT bill_no FROM bills WHERE ref=? AND total=? AND ts>? AND status='paid'", ref, calc["total"], now - 86400)
        if twin:
            raise ValueError(f"That UPI reference is already on bill {twin['bill_no']}. Look at the shop's own phone, not the customer's.")
        db.ins("BEGIN IMMEDIATE")
        try:
            seq = db.one("SELECT COALESCE(MAX(seq),0)+1 n FROM bills WHERE fy=?", fy)["n"]
            bid = db.ins("""INSERT INTO bills(ts,fy,seq,bill_no,items,grams,total,tax_rate,subtotal_p,tax_p,cgst_p,sgst_p,round_p,payment,tendered,change_due,staff_id,token,ref)
                            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""", now, fy, seq, billing.bill_no(cfg["shop"]["prefix"], fy, seq), json.dumps(lines),
                         sum(l["grams"] for l in lines), calc["total"], cfg["tax"]["rate"], calc["subtotal_p"], calc["tax_p"], calc["cgst_p"], calc["sgst_p"], calc["round_p"],
                         payment, tendered, tendered - calc["total"] if tendered is not None else None, staff_id, token, ref)
            db.ins("COMMIT")
        except Exception:
            db.ins("ROLLBACK")
            raise
        return bill(bid)

    def bill(bid: int) -> dict | None:
        b = db.one("SELECT b.*, s.name staff FROM bills b LEFT JOIN staff s ON s.id=b.staff_id WHERE b.id=?", bid)
        return {**b, "items": json.loads(b["items"])} if b else None

    sale = Sale(menu, settings, clock, save_bill, link.url, days.log)
    sale.restore(db.get("draft"))

    kept = None

    def changed(saved=False):
        nonlocal rev, kept
        rev += saved
        d = sale.draft()
        now = json.dumps({k: v for k, v in d.items() if k != "at"}) if d else None
        if now != kept:      # the order on the till outlives a crash or a power cut
            kept = now
            db.put("draft", d)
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
    app.state.db, app.state.sale, app.state.settings, app.state.mail, app.state.post_mail, app.state.scale_key = db, sale, settings, mail, post_mail, scale_key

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
        r.headers.update({"Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Permissions-Policy": "camera=(self), microphone=(), geolocation=()"})
        return r

    @app.exception_handler(ValueError)
    async def plain_words(_, e: ValueError):
        return JSONResponse({"detail": str(e)}, 409)

    # --- who is asking ---
    def staff(request: Request) -> dict:
        u = auth.who(request.cookies.get(authmod.COOKIE))
        if not u:
            raise HTTPException(401, "Please sign in")
        sale.by = u["id"]
        return u

    def hand(request: Request, u=Depends(staff)) -> dict:
        """Someone pressed something, so the till stays unlocked."""
        auth.touch(request.cookies.get(authmod.COOKIE))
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

    @app.post("/api/touch")
    async def touch(_=Depends(hand)):
        return {"ok": True}

    @app.post("/api/logout")
    async def logout(request: Request, response: Response):
        auth.logout(request.cookies.get(authmod.COOKIE))
        response.delete_cookie(authmod.COOKIE, path="/")
        return {"ok": True}

    # --- the scale and the live sale ---
    @app.post("/api/scale")
    async def scale(r: Reading, request: Request):
        """From scale/weight_reader.py, several times a second, with the shop's key. The practice scale needs someone signed in, and demo mode."""
        if r.test:
            staff(request)
            if not sale.demo:
                raise HTTPException(403, "The practice scale only works in demo mode")
        elif not secrets.compare_digest(request.headers.get("x-scale-key", "").encode(), scale_key.encode()):
            raise HTTPException(403, "The scale's key is wrong")
        before = (sale.grams, sale.steady, sale.online, sale.clear_above, sale.total)
        sale.reading(r.grams, r.steady, r.test)
        if before != (sale.grams, sale.steady, sale.online, sale.clear_above, sale.total):
            changed()
        return {"ok": True}

    def did(fn, *a):
        fn(*a)
        changed()
        return sale.staff()

    @app.put("/api/sale/flavours")
    async def pick(b: Pick, _=Depends(hand)):
        return did(sale.pick, b.flavours)

    @app.put("/api/sale/weight")
    async def weight(b: Typed, u=Depends(hand)):
        return did(sale.type_weight, b.grams, u["role"] == "owner")

    @app.post("/api/sale/tubs")
    async def add_tub(_=Depends(hand)):
        return did(sale.add_tub)

    @app.put("/api/sale/tubs/{n}")
    async def change_tub(n: int, b: Pick, _=Depends(hand)):
        return did(sale.change, n, b.flavours)

    @app.delete("/api/sale/tubs/{n}")
    async def remove_tub(n: int, why: str | None = None, _=Depends(hand)):
        return did(sale.remove, n, why)

    @app.post("/api/sale/ask")
    async def ask(b: Ask, _=Depends(hand)):
        return did(sale.ask, b.how)

    @app.post("/api/sale/back")
    async def back(_=Depends(hand)):
        return did(sale.back)

    @app.post("/api/sale/paid")
    async def paid(b: Paid, _=Depends(hand)):
        return did(sale.paid, b.tendered, b.ref)

    @app.post("/api/sale/clear")
    async def clear(b: Why | None = None, _=Depends(hand)):
        return did(sale.clear, b.why if b else None)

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
        rows = db.q("""SELECT b.id, b.ts, b.bill_no, b.items, b.grams, b.total, b.payment, b.status, b.tax_rate, b.subtotal_p, b.cgst_p, b.sgst_p, b.round_p, b.tendered, b.change_due, b.ref, b.void_reason, s.name staff,
                       (SELECT status FROM mail m WHERE m.bill_id=b.id ORDER BY m.id DESC LIMIT 1) mail
                       FROM bills b LEFT JOIN staff s ON s.id=b.staff_id WHERE b.sample=0 AND b.ts>=? AND b.ts<? ORDER BY b.id DESC""", a, z)
        return {"day": d, "bills": [{**r, "items": json.loads(r["items"])} for r in rows]}

    @app.get("/api/bills/{bid}")
    async def one_bill(bid: int, _=Depends(staff)):
        return {k: v for k, v in bill_or_404(bid).items() if k != "token"}

    @app.get("/api/bills/{bid}/receipt", response_class=HTMLResponse)
    async def receipt(bid: int, _=Depends(staff)):
        return billing.receipt_html(bill_or_404(bid), settings.value["shop"])

    @app.post("/api/bills/{bid}/void")
    async def void(bid: int, v: Void, u=Depends(owner)):
        b = bill_or_404(bid)
        if b["status"] == "void":
            raise ValueError("That bill is already cancelled")
        db.ins("UPDATE bills SET status='void', void_reason=?, void_ts=?, void_by=? WHERE id=?", v.reason.strip(), clock(), u["id"], bid)
        days.log("cancelled", u["id"], why=v.reason.strip(), what=f"Bill {b['bill_no']}, {b['payment']}", value=b["total"])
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
        w.writerow(["Bill", "Date", "Time", "Items", "Grams", "Taxable value", "CGST", "SGST", "Round off", "Total", "Paid by", "UPI reference", "Status", "Staff"])
        safe = lambda t: "'" + t if t[:1] in "=+-@\t" else t     # a name must never run as a formula in a spreadsheet
        for b in db.q("SELECT b.*, s.name staff FROM bills b LEFT JOIN staff s ON s.id=b.staff_id WHERE b.sample=0 AND b.payment<>'demo' AND b.ts>=? AND b.ts<? ORDER BY b.id", a.timestamp(), z.timestamp()):
            t = datetime.fromtimestamp(b["ts"])
            w.writerow([b["bill_no"], f"{t:%Y-%m-%d}", f"{t:%H:%M}", safe("; ".join(i["label"] for i in json.loads(b["items"]))), b["grams"], *(f"{b[k] / 100:.2f}" for k in ("subtotal_p", "cgst_p", "sgst_p", "round_p")),
                        b["total"], b["payment"], b["ref"] or "", "cancelled" if b["status"] == "void" else "paid", safe(b["staff"] or "")])
        return Response("\ufeff" + out.getvalue(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="boomerang-{month}.csv"'})

    # --- the owner ---
    @app.get("/api/day")
    async def day(day: str | None = None, _=Depends(owner)):
        a, z, d = day_of(day)
        return {"day": d, "from": a, **days.summary(a, z), "drawer": days.drawer()}

    @app.post("/api/close")
    async def close(b: Count, u=Depends(hand)):
        """Staff count without being told what to expect, so the count is honest. The owner sees both."""
        if sale.stage in ("qr", "cash"):
            raise ValueError("Finish the payment that is waiting first")
        r = days.close(u["id"], b.counted, b.left_in)
        if r["diff"]:
            days.log("cash_off", u["id"], what=f"Counted ₹{r['counted']}, should be ₹{r['expected']}", value=r["diff"])
        return r if u["role"] == "owner" else {"counted": r["counted"]}

    @app.get("/api/menu")
    async def get_menu(u=Depends(staff)):
        return {"flavours": [f for f in menu.all if u["role"] == "owner" or not f["hidden"]], "rate": settings.value["weight"]["per100g"], "cup": settings.value["weight"]["tub_g"]}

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
        was, f = menu.by_id[fid], menu.edit(fid, patch)
        if f["per100g"] != was["per100g"]:
            days.log("price", u["id"], what=f"{f['name']}: ₹{was['per100g'] or settings.value['weight']['per100g']} to ₹{f['per100g'] or settings.value['weight']['per100g']} for 100 g")
        if not menu.sellable(fid) and fid in sale.flavours:
            sale.flavours = [x for x in sale.flavours if x != fid]
        changed(True)
        return f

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
        return {**settings.value, "ready": {"mail": mail.ready, "phone": link.status()}, "people": auth.roster()}

    @app.patch("/api/settings")
    async def set_settings(patch: dict, u=Depends(owner)):
        old, new = settings.value, None
        if sale.stage in ("qr", "cash") and set(patch) & {"pay", "tax", "weight"}:
            raise ValueError("A payment is waiting at the counter. Finish it first.")
        new = settings.update(patch)
        for part, k, name in (("weight", "per100g", "Price for 100 g"), ("weight", "tub_g", "Empty cup weight"), ("tax", "rate", "GST"), ("tax", "inclusive", "Prices include GST"), ("pay", "demo", "Demo mode"), ("pay", "upi_id", "UPI ID")):
            if old[part][k] != new[part][k]:
                days.log("setting", u["id"], what=f"{name}: {old[part][k]!s} to {new[part][k]!s}")
        changed(True)
        return await get_settings(u)

    @app.post("/api/settings/cup")
    async def weigh_cup(u=Depends(owner)):
        """The empty cup on the scale right now becomes the weight that is taken off every sale."""
        if not sale.online or not sale.steady or not sale.grams:
            raise ValueError("Put one empty cup on the scale and wait for it to settle")
        if sale.grams > 200:
            raise ValueError(f"{sale.grams} g is too heavy for an empty cup")
        return await set_settings({"weight": {"tub_g": sale.grams}}, u)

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

    # --- phone use at the counter ---
    @app.post("/api/phones", status_code=201)
    async def phone_seen(b: Phone, request: Request):
        """The camera saw a phone held for several seconds. It goes on while the till is locked, since that is when a phone is likeliest."""
        u = auth.who(request.cookies.get(authmod.COOKIE), locked=True)
        if not u:
            raise HTTPException(401, "Please sign in")
        last = db.one("SELECT MAX(ts) t FROM moments WHERE kind='phone'")["t"] or -1e9
        if clock() - last < PHONE_GAP_S or sale.stage == "qr":      # while a payment waits, staff check the shop's own phone
            return {"saved": False}
        try:
            photo = base64.b64decode(b.photo.removeprefix("data:image/jpeg;base64,"), validate=True)
        except ValueError:
            photo = b""
        if not photo.startswith(b"\xff\xd8\xff"):
            raise HTTPException(422, "The photo must be a JPEG")
        db.ins("INSERT INTO moments(ts,kind,staff_id,photo) VALUES(?,'phone',?,?)", clock(), u["id"], photo)
        return {"saved": True}

    @app.get("/api/phones/{mid}.jpg")
    async def phone_photo(mid: int, _=Depends(owner)):
        r = db.one("SELECT photo FROM moments WHERE id=? AND kind='phone'", mid)
        if not r or not r["photo"]:
            raise HTTPException(404)
        return Response(r["photo"], media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})

    @app.delete("/api/phones/{mid}")
    async def not_a_phone(mid: int, _=Depends(owner)):
        db.ins("DELETE FROM moments WHERE id=? AND kind='phone'", mid)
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
                if screen == "staff" and not auth.who(sock.cookies.get(authmod.COOKIE)):
                    await sock.close(1008)      # signed out or locked
                    return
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
