import asyncio
import contextlib
import csv
import io
import json
import os
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import auth as authmod, billing, cctv, sop as sopmod
from .checklists import Checklists
from .demo import Demo
from . import menu as menumod
from .menu import ALLERGENS, BY_ID, CONTAINERS, FLAVOURS, NAMES_HI, TAGS, TOPPINGS
from .notify import Notifier
from .reports import Reports
from .settings import Settings
from .langs import REGIONAL
from .speech import VOICES, Speech, wake
from .store import Store
from .sync import HqSync
from . import hindi, phrases as phrasesmod
from . import insights as insightsmod
from .voice import Concierge

ROOT = Path(__file__).resolve().parents[2]
LOCAL = {"localhost", "127.0.0.1", "testserver"}
# The page may only talk to this server. This also blocks MediaPipe's usage logging to Google,
# so nothing derived from the shop's camera leaves the machine.
CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self'; "
       "frame-ancestors 'none'; base-uri 'none'; form-action 'self'")


class Bus:
    def __init__(self):
        self.queues: set[asyncio.Queue] = set()

    def publish(self, kind, data=None):
        for q in self.queues:
            if q.full():
                q.get_nowait()
            q.put_nowait({"type": kind, "data": data})


# --- request bodies ---
class Setup(BaseModel):
    shop: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=40)
    pin: str


class Login(BaseModel):
    staff_id: int
    pin: str


class NewStaff(BaseModel):
    name: str
    pin: str
    role: Literal["staff", "owner"] = "staff"


class Pin(BaseModel):
    pin: str


class Line(BaseModel):
    label: str = Field(min_length=1, max_length=100)
    price: int = Field(ge=0, le=100_000)
    qty: int = Field(1, ge=1, le=50)
    flavours: list[str] = []
    grams: int | None = Field(None, ge=1, le=10_000)   # sold by weight: the price is worked out here, never taken from the screen


class NewBill(BaseModel):
    items: list[Line] = []
    order_id: int | None = None
    payment: Literal["cash", "upi", "card"]
    phone: str | None = Field(None, max_length=20)
    weights: dict[int, int] = {}   # grams on the scale for each kiosk tub in the order, by item position
    tendered: int | None = Field(None, ge=0, le=1_000_000)   # cash handed over, so change can be worked out and recorded
    client_ref: str | None = Field(None, max_length=64)


class Void(BaseModel):
    reason: str = Field(max_length=200)


class VisionEvent(BaseModel):
    kind: Literal["entry", "greeted", "phone", "empty_counter", "handover"]
    source: Literal["live", "simulated"] = "live"
    snapshot: str | None = Field(None, max_length=140_000)
    label: str = Field("Item", max_length=80)
    amount: int = Field(100, ge=0, le=100_000)


class Telemetry(BaseModel):
    device_id: str = Field(max_length=40)
    zone: str = ""
    temp_c: float = Field(ge=-60, le=60, allow_inf_nan=False)
    humidity_pct: float | None = None
    door_open: bool = False
    battery_v: float | None = None
    ts: str | None = None


class Device(BaseModel):
    id: str = Field(pattern=r"^[a-z0-9_]{3,32}$")
    name: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9 \-]+$")
    kind: Literal["cabinet", "freezer"]


Lang = Literal["en", "hi", "ta", "te", "kn", "ml"]


class Say(BaseModel):
    text: str = Field(min_length=1, max_length=300)
    lang: Lang | None = None


class Drawer(BaseModel):
    kind: Literal["open", "close"]
    amount: int = Field(ge=0, le=10_000_000)
    note: str = Field("", max_length=120)


class SoldOut(BaseModel):
    ids: list[str] = Field(max_length=40)


class CartEdit(BaseModel):
    op: Literal["remove", "duplicate", "scoops", "container", "topping", "undo", "clear"]
    index: int = Field(0, ge=0, le=50)
    value: str = Field("", max_length=20)


class Speak(BaseModel):
    text: str = Field(min_length=1, max_length=400)
    lang: Lang = "en"
    voice: str | None = None
    slow: bool = False   # kiosk "easy mode": slower speech for customers who need more time


class Speaking(BaseModel):
    seconds: float = Field(ge=0, le=30)


class Serve(BaseModel):
    order_id: int | None = None
    label: str = Field("Item", max_length=80)
    amount: int = Field(100, ge=0, le=100_000)


class Tub(BaseModel):
    flavours: list[str] = Field(min_length=1, max_length=4)
    size_g: Literal[250, 500, 1000]


class Phone(BaseModel):
    phone: str | None = Field(None, max_length=20)


class Review(BaseModel):
    status: Literal["open", "confirmed", "dismissed"]


class Zone(BaseModel):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(gt=0, le=1)
    h: float = Field(gt=0, le=1)


class Tick(BaseModel):
    kind: Literal["opening", "closing"]
    item: str
    done: bool = True


class Test(BaseModel):
    channel: Literal["whatsapp", "telegram", "email"]


def create_app(data_dir=None, speed=None, background=True, billing_window=None, demo=None, speech=None, http=None, bridge=None, clock=None) -> FastAPI:
    demo_mode = bool(int(os.getenv("SCOOPOS_DEMO", "0"))) if demo is None else demo
    speed = speed or float(os.getenv("DEMO_SPEED", "1"))
    window = billing_window or float(os.getenv("BILLING_WINDOW_S", "8" if demo_mode else "120"))
    allowed = LOCAL | {h.strip() for h in os.getenv("SCOOPOS_HOSTS", "").split(",") if h.strip()}
    data = Path(data_dir or os.getenv("SCOOPOS_DATA", ROOT / "data"))
    bus = Bus()
    holder: dict = {}

    def publish(kind, data=None):
        if kind == "alert" and "notify" in holder:
            holder["notify"].alert(data)
        if kind == "voice_reset" and "concierge" in holder:
            holder["concierge"].reset()
        bus.publish(kind, data)

    store = Store(data, publish, billing_window=window, demo=demo_mode, **({'clock': clock} if clock else {}))
    settings = Settings(store, data)

    def saved_menu():
        row = store.q("SELECT v FROM settings WHERE k='menu_custom'")
        return json.loads(row[0]["v"]) if row else None

    phrasesmod.sync_names(*menumod.apply(saved_menu()))   # this shop's own menu, not the sample one
    store.config = settings.get
    authn = authmod.Auth(store)
    notify = Notifier(store, settings, http, os.getenv("WHATSAPP_API_BASE", "https://graph.facebook.com/v21.0"), os.getenv("TELEGRAM_API_BASE", "https://api.telegram.org"))
    sop = sopmod.Sop(store, settings)
    lists = Checklists(store, settings, notify)
    reports = Reports(store, settings, notify)
    hqsync = HqSync(store, settings, reports, http)
    spk = speech or Speech(hint=lambda: f"{settings.get()['brand']['name']}. Flavours: " + ", ".join(f["name"] for f in FLAVOURS) + ". Scoops, waffle cone, UPI, cash, allergic, dairy, nuts.")
    cam = bridge or cctv.Bridge()
    concierge = Concierge(lambda items, total, offered, upsold: store.place_order(items, total, offered, upsold, "kiosk"), store.freshness,
                          soldout=lambda: set(settings.get()["menu"]["soldout"]), clock=lambda: store.clock())
    holder.update(notify=notify, concierge=concierge)

    def say(text, source="live", lang=None):
        result = concierge.handle(text, lang)
        bus.publish("voice", {**result, "source": source})
        return result

    demo_runner = Demo(store, say, publish, speed) if demo_mode else None
    if demo_mode and not authn.has_owner():   # the pitch demo ships with known PINs, shown on its sign-in screen
        authn.add_staff("Demo Owner", "1234", "owner")
        authn.add_staff("Asha", "1111", "staff")

    job_fails: dict[str, int] = {}

    async def job(name: str, fn):
        """Each background job runs on its own: one that keeps failing cannot stop the others, and the owner is told."""
        try:
            r = fn()
            if asyncio.iscoroutine(r):
                await r
            job_fails.pop(name, None)
        except Exception as e:
            job_fails[name] = job_fails.get(name, 0) + 1
            print(f"background job {name} failed:", repr(e), flush=True)
            if job_fails[name] == 5:
                store.incident("SYSTEM_JOB", "system", "warning", f"A background task keeps failing: {name}",
                               f"{e.__class__.__name__}: {str(e)[:120]}. Ask your technician to check the shop computer.", "system", counts=False)

    async def loop():
        n = 0
        while True:
            await job("tick", store.tick)
            if n % 2 == 0:
                await job("sop", sop.evaluate_due)
                await job("notify", notify.pump)
            if n % 6 == 0:
                if demo_runner:
                    await job("demo", demo_runner.publish_temps)
                await job("lists", lists.tick)
            if n % 60 == 0:
                await job("sensors", store.sensor_watch)
                await job("reports", reports.run_due)
            if n % 1200 == 0 and hqsync.configured():
                await job("head office", hqsync.push)
            if n % 7200 == 0:
                await job("cleanup", store.purge_snapshots)
                await job("cleanup2", sop.purge)
            if n % 7200 == 0:   # every hour
                await job("backup", lambda: backup(store, data))
            n += 1
            await asyncio.sleep(.5)

    @contextlib.asynccontextmanager
    async def lifespan(_):
        if demo_runner:
            demo_runner.publish_temps()
        task = asyncio.create_task(loop()) if background else None
        if background:
            asyncio.get_running_loop().run_in_executor(None, spk.warm)
        yield
        if demo_runner:
            await demo_runner.stop()
        if task:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        await notify.http.aclose()
        store.db.close()

    app = FastAPI(title="ScoopOS", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.store, app.state.settings, app.state.notify, app.state.reports, app.state.sop = store, settings, notify, reports, sop
    app.state.lists, app.state.auth, app.state.concierge, app.state.demo = lists, authn, concierge, demo_runner

    def local_origin(origin):
        return not origin or urlsplit(origin).hostname in allowed

    @app.middleware("http")
    async def same_origin(request: Request, call_next):
        # Other websites open in the same browser must not drive this server.
        if not local_origin(request.headers.get("origin")):
            return JSONResponse({"detail": "Not allowed"}, 403)
        response = await call_next(request)
        response.headers["Content-Security-Policy"] = CSP
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Permissions-Policy"] = "camera=(self), microphone=(self), geolocation=()"
        return response

    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(allowed))

    # --- who is asking ---
    def user(request: Request):
        return authn.who(request.cookies.get(authmod.COOKIE))

    def staff(u=Depends(user)):
        if not u:
            raise HTTPException(401, "Please sign in")
        return u

    def owner(u=Depends(staff)):
        if u["role"] != "owner":
            raise HTTPException(403, "Only the owner can do this")
        return u

    def public_info():
        c = settings.get()
        return {"brand": c["brand"]["name"], "tagline": c["brand"]["tagline"], "voice": c["voice"], "hours": c["hours"],
                "setup_needed": not authn.has_owner(), "demo": demo_mode, "tax": {"rate": c["tax"]["rate"], "inclusive": c["tax"]["inclusive"]},
                "sop": {"listen": c["sop"]["listen"], "notice": c["staff_notice"]},
                "payment": {"upi_id": c["payment"]["upi_id"].strip(), "payee": c["payment"]["payee"].strip() or c["brand"]["name"]},
                "languages": [l for l in c["voice"]["languages"] if l in ("en", "hi") or l in spk.regional_ready()], "ui": {c: i["ui"] for c, i in REGIONAL.items()}, "default_lang": c["voice"]["default_lang"], "soldout": c["menu"]["soldout"],
                "onboarding_done": c["onboarding"]["done"], "loyalty": c["loyalty"],
                "whatsapp_bills": bool(c["receipt"]["send_whatsapp"] and notify.configured()["whatsapp"])}

    @app.get("/api/health")
    async def health():
        try:
            store.q("SELECT 1")
            return {"ok": True, "db": "ok"}
        except Exception:
            return JSONResponse({"ok": False, "db": "error"}, status_code=503)

    hits: dict[str, list[float]] = {}

    def limit(name: str, n: int, per: float = 60):
        """A simple per-address rate limit for the endpoints that need no sign-in."""
        def dep(request: Request):
            key, now = f"{name}:{request.client.host if request.client else '?'}", store.clock()
            recent = [t for t in hits.get(key, []) if now - t < per]
            if len(recent) >= n:
                raise HTTPException(429, "Too many requests. Slow down.")
            recent.append(now)
            hits[key] = recent
        return Depends(dep)

    @app.get("/api/public")
    async def public(u=Depends(user)):
        return {**public_info(), "user": u, "roster": authn.roster() if not u else None, "speech": spk.status()}

    # --- sign in and first-time setup ---
    @app.post("/api/auth/setup", status_code=201)
    async def setup(b: Setup, response: Response, request: Request):
        if authn.has_owner():
            raise HTTPException(409, "This shop is already set up")
        host = request.client.host if request.client else ""
        if host not in ("127.0.0.1", "::1", "testclient") and not os.environ.get("SCOOPOS_REMOTE_SETUP"):
            raise HTTPException(403, "Set the shop up from the shop computer itself")
        try:
            sid = authn.add_staff(b.name, b.pin, "owner")
        except ValueError as e:
            raise HTTPException(422, str(e))
        settings.update({"brand": {"name": b.shop.strip()}})
        token, who = authn.login(sid, b.pin, request.client.host if request.client else "?")
        response.set_cookie(authmod.COOKIE, token, max_age=authmod.SESSION_S, httponly=True, samesite="strict", path="/")
        return who

    @app.post("/api/auth/login")
    async def login(b: Login, response: Response, request: Request):
        try:
            token, who = authn.login(b.staff_id, b.pin, request.client.host if request.client else "?")
        except PermissionError as e:
            raise HTTPException(429, str(e))
        except ValueError as e:
            raise HTTPException(401, str(e))
        response.set_cookie(authmod.COOKIE, token, max_age=authmod.SESSION_S, httponly=True, samesite="strict", path="/")
        if who.get("role") == "staff":
            store.log_activity(who["id"], "sessions", "Staff login", f"{who['name']} started an active counter session.", "info", 1, None, 0, who["name"])
        return who

    @app.post("/api/auth/logout")
    async def logout(request: Request, response: Response):
        tok = request.cookies.get(authmod.COOKIE)
        who = authn.who(tok)
        authn.logout(tok)
        if who and who.get("role") == "staff":
            store.log_activity(who["id"], "sessions", "Staff logout", f"{who['name']} ended counter session.", "info", 1, None, 0, who["name"])
        response.delete_cookie(authmod.COOKIE, path="/")
        return {"ok": True}

    # --- live state ---
    def full_state():
        st = store.state()
        st["checklists"] = lists.status()
        st["outbox"] = notify.status()
        st["channels"] = notify.configured()
        st["mic"] = sop.mic_alive()
        st["staff"] = authn.roster()
        st["camera"] = {"source": settings.get()["camera"]["source"], "connected": bool(settings.secret("rtsp_url"))}
        return {**st, "demo": demo_runner.status() if demo_runner else None, "cart": concierge.session.view()}

    @app.get("/api/state")
    async def state(_=Depends(staff)):
        return full_state()

    @app.get("/api/report")
    async def report(_=Depends(staff)):
        return store.report()

    img_dir = data / "menu_images"
    SNIFF = {b"\xff\xd8\xff": ("jpg", "image/jpeg"), b"\x89PNG\r\n\x1a\n": ("png", "image/png")}

    def sniff(raw: bytes):
        """Only real JPEG, PNG or WebP files. Never SVG: an SVG can carry script."""
        for magic, kind in SNIFF.items():
            if raw.startswith(magic):
                return kind
        return ("webp", "image/webp") if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP" else None

    def image_path(kind: str, key: str):
        ok = (kind == "flavour" and key in BY_ID) or (kind == "topping" and key in TOPPINGS) or (kind == "container" and key in CONTAINERS)
        if not ok:
            raise HTTPException(404, "No such menu item")
        return next(iter(sorted(img_dir.glob(f"{kind}-{key}.*"))), None)

    def with_images(rows, kind):
        """Adds the picture address to each item that has an uploaded photo. Items without one use the drawn scoop."""
        items = rows.items() if isinstance(rows, dict) else ((r["id"], r) for r in rows)
        out = []
        for key, r in items:
            f = next(iter(img_dir.glob(f"{kind}-{key}.*")), None) if img_dir.exists() else None
            out.append((key, {**r, "image": f"/api/menu/image/{kind}/{key}?v={int(f.stat().st_mtime)}" if f else None}))
        return out if not isinstance(rows, dict) else dict(out)

    @app.get("/api/menu/image/{kind}/{key}")
    async def menu_image(kind: str, key: str):
        f = image_path(kind, key)
        if not f:
            raise HTTPException(404, "No picture")
        return FileResponse(f, media_type={"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}[f.suffix[1:]],
                            headers={"Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff"})

    @app.put("/api/menu/image/{kind}/{key}")
    async def put_menu_image(kind: str, key: str, request: Request, _=Depends(owner)):
        """The owner uploads a photo for a flavour, topping or cone. The kiosk resizes it first; this checks it again."""
        image_path(kind, key)
        raw = await request.body()
        if not 100 < len(raw) <= 800_000:
            raise HTTPException(413, "Pictures must be under 800 KB. Try a smaller photo.")
        found = sniff(raw)
        if not found:
            raise HTTPException(415, "Use a JPEG, PNG or WebP picture")
        img_dir.mkdir(exist_ok=True)
        for old in img_dir.glob(f"{kind}-{key}.*"):
            old.unlink()
        tmp = img_dir / f"{kind}-{key}.tmp"
        tmp.write_bytes(raw)
        tmp.replace(img_dir / f"{kind}-{key}.{found[0]}")
        store.publish("changed")
        return {"ok": True}

    @app.delete("/api/menu/image/{kind}/{key}")
    async def delete_menu_image(kind: str, key: str, _=Depends(owner)):
        image_path(kind, key)
        for old in img_dir.glob(f"{kind}-{key}.*"):
            old.unlink()
        store.publish("changed")
        return {"ok": True}

    @app.get("/api/menu")
    async def menu():
        return {"flavours": [f for _, f in with_images(FLAVOURS, "flavour")], "containers": with_images(CONTAINERS, "container"), "toppings": with_images(TOPPINGS, "topping"), "names_hi": NAMES_HI, "popular": store.popular(),
                "soldout": settings.get()["menu"]["soldout"], "clusters": menumod.clusters(store.popular(), settings.get()["menu"]["soldout"]),
                "weight": settings.get()["weight"], "cash": settings.get()["cash"]}

    def allergen_status():
        signed = {(r["kind"], r["id"]): r for r in store.q("SELECT * FROM allergen_ok")}
        out = []
        for r in menumod.allergen_rows():
            ok = signed.get((r["kind"], r["id"]))
            good = bool(ok and ok["sig"] == r["sig"])
            out.append({**{k: v for k, v in r.items() if k != "sig"}, "verified": good, "by": ok["by"] if good else None, "ts": ok["ts"] if good else None})
        return out

    @app.get("/api/hq/status")
    async def hq_status(_=Depends(owner)):
        return hqsync.status()

    @app.post("/api/hq/sync")
    async def hq_sync_now(_=Depends(owner)):
        """Send the last few days to head office right now."""
        r = await hqsync.push()
        if not r["ok"]:
            raise HTTPException(409, r["error"])
        return hqsync.status()

    @app.get("/api/menu/allergens")
    async def menu_allergens(_=Depends(owner)):
        return allergen_status()

    @app.post("/api/menu/allergens/verify")
    async def verify_allergens(b: dict, u=Depends(owner)):
        """The owner confirms, item by item, that the allergens shown match the supplier label and the recipe."""
        want = {(i.get("kind"), i.get("id")) for i in b.get("items", []) if isinstance(i, dict)}
        rows = {(r["kind"], r["id"]): r for r in menumod.allergen_rows()}
        if not want or not want <= rows.keys():
            raise HTTPException(422, "Choose items from the menu")
        for k in want:
            store.ins("INSERT INTO allergen_ok VALUES(?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET sig=excluded.sig, by=excluded.by, ts=excluded.ts",
                      k[0], k[1], rows[k]["sig"], u["name"], store.clock())
        store.publish("changed")
        return allergen_status()

    @app.get("/api/menu/allergen-sheet", response_class=HTMLResponse)
    async def allergen_sheet(_=Depends(owner)):
        """A printable check-sheet: one line per item, a box to tick against the supplier label, and a signature line."""
        import html as h
        cfg, when = settings.get(), datetime.fromtimestamp(store.clock()).strftime("%d %b %Y")
        titles = {"flavour": "Flavours", "topping": "Toppings and essences", "container": "Cups and cones"}
        body = ""
        for kind, title in titles.items():
            rows = "".join(f"<tr><td>{h.escape(r['name'])}</td><td>{h.escape(', '.join(r['allergens']) or 'none')}</td><td>{'' if r['vegan'] is None else ('yes' if r['vegan'] else 'no')}</td>"
                           f"<td class=box>&#9744;</td><td class=note></td></tr>" for r in allergen_status() if r["kind"] == kind)
            body += f"<h2>{title}</h2><table><tr><th>Item</th><th>Contains</th><th>Vegan</th><th>Matches label</th><th>Notes</th></tr>{rows}</table>"
        return HTMLResponse(f"""<!doctype html><meta charset=utf-8><title>Allergen check-sheet</title>
<style>body{{font:14px/1.4 system-ui,sans-serif;margin:24px;color:#111}}table{{border-collapse:collapse;width:100%;margin-bottom:18px}}td,th{{border:1px solid #888;padding:6px 8px;text-align:left}}
.box{{text-align:center;font-size:20px;width:90px}}.note{{width:25%}}h1{{margin:0}}.sign{{display:flex;gap:40px;margin-top:30px}}.sign div{{flex:1;border-top:1px solid #111;padding-top:6px}}@media print{{button{{display:none}}}}</style>
<button onclick="print()">Print</button><h1>{h.escape(cfg['brand']['name'])}: allergen check-sheet</h1>
<p>Date {when}. For each line, read the supplier label and recipe, then tick the box only if the allergens listed are exactly right. If not, write the correct allergens in Notes and fix them in Owner &gt; Menu. Allergic customers rely on this list.</p>
{body}<div class=sign><div>Checked by (name)</div><div>Signature</div><div>Date</div></div>""")

    @app.get("/api/menu/editor")
    async def menu_editor(_=Depends(owner)):
        ed = menumod.editable(saved_menu())
        ed = {**ed, "flavours": [f for _, f in with_images(ed["flavours"], "flavour")], "toppings": with_images(ed["toppings"], "topping"), "containers": with_images(ed["containers"], "container")}
        return {**ed, "allergens": ALLERGENS, "tags": TAGS, "built_in": sorted(menumod.default_ids())}

    @app.put("/api/menu/editor")
    async def save_menu(b: dict, _=Depends(owner)):
        try:
            custom = menumod.clean(b)
        except (ValueError, TypeError, AttributeError) as e:
            raise HTTPException(422, str(e)) from None
        store.ins("INSERT INTO settings VALUES('menu_custom',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", json.dumps(custom))
        phrasesmod.sync_names(*menumod.apply(custom))
        gone = {i for i in settings.get()["menu"]["soldout"] if i in BY_ID and i not in {f["id"] for f in FLAVOURS}}
        if gone:   # a hidden flavour no longer needs a sold-out mark
            settings.update({"menu": {"soldout": sorted(set(settings.get()["menu"]["soldout"]) - gone)}})
        store.publish("changed")
        return menumod.editable(custom) | {"allergens": ALLERGENS, "tags": TAGS, "built_in": sorted(menumod.default_ids())}

    @app.put("/api/menu/soldout")
    async def set_soldout(b: SoldOut, u=Depends(staff)):
        bad = [i for i in b.ids if i not in BY_ID]
        if bad:
            raise HTTPException(422, "Unknown flavour")
        prev = set(settings.get()["menu"]["soldout"])
        nxt = set(b.ids)
        settings.update({"menu": {"soldout": sorted(nxt)}})
        store.sync_soldout_to_stock(1, [f["id"] for f in FLAVOURS], nxt)
        marked_out = [BY_ID[i]["name"] for i in sorted(nxt - prev) if i in BY_ID]
        restocked = [BY_ID[i]["name"] for i in sorted(prev - nxt) if i in BY_ID]
        if marked_out:
            store.log_activity(u["id"], "stock", "Flavour marked unavailable", ", ".join(marked_out), "warning", 1, f"stock-out:{','.join(sorted(nxt - prev))}", 4.0, u["name"])
        if restocked:
            store.log_activity(u["id"], "stock", "Flavour availability restored", ", ".join(restocked), "completed", 1, f"stock-in:{','.join(sorted(prev - nxt))}", 4.0, u["name"])
        store.publish("changed")
        return {"soldout": sorted(nxt)}

    # --- customer kiosk (no sign-in; can only browse the menu and place an order) ---
    @app.post("/api/kiosk/message", dependencies=[limit("kmsg", 90)])
    async def kiosk_message(m: Say):
        return say(m.text, lang=m.lang)

    @app.get("/api/kiosk/greeting")
    async def kiosk_greeting(lang: Lang = "en"):
        allowed = settings.get()["voice"]["languages"]
        concierge.session.lang = lang if lang in allowed else allowed[0]
        return {"text": concierge.greeting(), "lang": concierge.session.lang}

    @app.post("/api/kiosk/cart", dependencies=[limit("kcart", 120)])
    async def kiosk_cart(e: CartEdit):
        """Touch edits on the kiosk screen. They go through the same allergy checks as the voice."""
        c = concierge
        out = {"remove": lambda: c.remove_item(e.index), "duplicate": lambda: c.duplicate(e.index),
               "scoops": lambda: c.set_scoops(e.index, int(e.value) if e.value.isdigit() else 0),
               "container": lambda: c.set_container(e.index, e.value), "topping": lambda: c.toggle_topping(e.index, e.value),
               "undo": c.undo, "clear": lambda: (c.reset(), c.result(c.t("cleared")))[1]}[e.op]()
        bus.publish("voice", {**out, "source": "touch"})
        return out

    @app.post("/api/kiosk/tub")
    async def kiosk_tub(t: Tub):
        """A customer asks for a tub by weight. The price shown is an estimate; staff weigh the tub and the bill uses the real weight."""
        cfg = settings.get()
        if not cfg["weight"]["enabled"]:
            raise HTTPException(409, "Tubs by weight are not available today")
        fl = list(dict.fromkeys(t.flavours))
        gone = [f for f in fl if f not in BY_ID or f in menumod.ARCHIVED or f in cfg["menu"]["soldout"]]
        if gone:
            raise HTTPException(409, "One of those flavours is not available right now")
        clash = concierge.session.conflicts(fl)
        if clash:   # the customer told us about an allergy earlier: the same check as the voice
            raise HTTPException(409, "That tub has " + ", ".join(sorted(clash)) + ", which you asked to avoid")
        est = menumod.weight_price(fl, t.size_g, int(cfg["weight"]["per100g"]))
        names = " + ".join(BY_ID[f]["name"] for f in fl)
        item = {"label": f"{names}, tub by weight (about {t.size_g} g)", "price": est, "flavours": fl, "weigh": True, "est_g": t.size_g}
        return store.place_order([item], est, False, False, "kiosk")

    @app.post("/api/kiosk/speaking", dependencies=[limit("speaking", 30)])
    async def kiosk_speaking(b: Speaking):
        """The kiosk is talking: the counter microphone must not mistake it for staff."""
        sop.mute(b.seconds)
        return {"ok": True}

    helps: dict[int, dict] = {}

    @app.get("/api/drawer")
    async def get_drawer(_=Depends(staff)):
        return store.drawer()

    @app.post("/api/drawer")
    async def count_drawer(b: Drawer, u=Depends(staff)):
        try:
            return store.count_drawer(b.kind, b.amount, u["id"], b.note)
        except ValueError as e:
            raise HTTPException(409, str(e))

    @app.post("/api/kiosk/help")
    async def kiosk_help(request: Request):
        """A customer taps 'Call staff'. It shows on the counter until someone answers; it is not sent to the owner's phone."""
        now = store.clock()
        for k in [k for k, v in helps.items() if now - v["ts"] > 1800 or v["done"]]:
            helps.pop(k)
        if len(helps) >= 20 or any(not v["done"] and now - v["ts"] < 20 for v in helps.values()):   # repeated taps are one call
            return {"ok": True}
        hid = int(now * 1000)
        helps[hid] = {"id": hid, "ts": now, "done": False}
        store.publish("changed")
        return {"ok": True}

    @app.get("/api/help")
    async def open_help(_=Depends(staff)):
        return [v for v in helps.values() if not v["done"] and store.clock() - v["ts"] <= 1800]

    @app.post("/api/help/{hid}/done")
    async def help_done(hid: int, _=Depends(staff)):
        if hid in helps:
            helps[hid]["done"] = True
            store.publish("changed")
        return {"ok": True}

    @app.post("/api/kiosk/reset", dependencies=[limit("kreset", 30)])
    async def kiosk_reset():
        publish("voice_reset")
        return {"ok": True}

    @app.post("/api/kiosk/orders/{oid}/phone")
    async def kiosk_phone(oid: int, p: Phone):
        try:
            number = billing.normalize_phone(p.phone, settings.get()["whatsapp"]["country_code"])
        except ValueError as e:
            raise HTTPException(422, str(e))
        order = store.get_order(oid)
        if not order or order["source"] != "kiosk" or store.clock() - order["ts"] > 1800 or not store.set_order_phone(oid, number):
            raise HTTPException(404, "That order is no longer open")
        n = store.visits(number) + 1 if number else 0
        every = int(settings.get()["loyalty"]["every"])
        return {"ok": True, "visits": n, "every": every, "reward_due": bool(n) and n % every == 0, "reward": settings.get()["loyalty"]["reward"]}

    @app.post("/api/speech/listen", dependencies=[limit("listen", 40)])
    async def listen(request: Request, mode: Literal["wake", "talk"] = "talk", lang: Lang = "en"):
        if int(request.headers.get("content-length") or 0) > 1_200_000:
            raise HTTPException(413, "Audio clip has the wrong size")
        data = await request.body()
        if not 1000 < len(data) < 1_200_000:
            raise HTTPException(413, "Audio clip has the wrong size")
        try:
            out = await asyncio.to_thread(spk.listen, data, lang)
        except ValueError as e:
            raise HTTPException(422, str(e))
        except Exception as e:
            raise HTTPException(503, "The microphone engine is not ready yet")
        if mode == "wake" and out["text"]:
            heard, rest = wake(hindi.to_english(out["text"]) if lang == "hi" else out["text"], settings.get()["voice"]["wake_phrase"])
            out = {**out, "wake": heard, "rest": rest}
        return out

    @app.post("/api/speech/say", dependencies=[limit("say", 120)])
    async def speak(b: Speak):
        v = settings.get()["voice"]
        try:
            wav = await asyncio.to_thread(spk.say, b.text, b.voice or (v["voice_hi"] if b.lang == "hi" else v["voice"]), min(1.3, max(0.7, v["speed"] * (0.85 if b.slow else 1))), b.lang)
        except ValueError as e:
            raise HTTPException(422, str(e))
        except Exception:
            raise HTTPException(503, "The voice is not ready yet")
        return Response(wav, media_type="audio/wav", headers={"Cache-Control": "no-store"})

    # --- counter ---
    @app.post("/api/vision/events")
    async def vision(e: VisionEvent, _=Depends(staff)):
        try:
            shot = store.decode_jpeg(e.snapshot)
        except ValueError as err:
            raise HTTPException(422, str(err))
        if e.kind == "phone":
            return {"id": store.phone(e.source, shot)}
        if e.kind == "entry":
            store.enter(e.source)
        elif e.kind == "greeted":
            store.greet()
        elif e.kind == "empty_counter":
            store.empty_counter(e.source)
        else:
            store.handover(e.label, e.amount)
        return {"ok": True}

    @app.post("/api/serve")
    async def serve(s: Serve, _=Depends(staff)):
        """Staff hands an order over. A bill must follow, or the owner is told."""
        label, amount = s.label, s.amount
        if s.order_id is not None:
            order = store.get_order(s.order_id)
            if not order or order["status"] != "new":
                raise HTTPException(404, "That order is not waiting")
            label, amount = ", ".join(i["label"] for i in order["items"])[:80], order["total"]
        return {"id": store.handover(label, amount)}

    @app.get("/api/bills")
    async def list_bills(day: str | None = None, _=Depends(staff)):
        try:
            d = datetime.strptime(day, "%Y-%m-%d") if day else datetime.fromtimestamp(store.clock()).replace(hour=0, minute=0, second=0, microsecond=0)
        except ValueError:
            raise HTTPException(422, "Dates look like 2026-04-01")
        t0 = d.timestamp()
        rows = store.q("""SELECT b.id,b.ts,b.bill_no,b.label,b.total,b.payment,b.status,b.phone,b.void_reason,s.name staff FROM bills b
                          LEFT JOIN staff s ON s.id=b.staff_id WHERE b.ts>=? AND b.ts<? ORDER BY b.id DESC LIMIT 300""", t0, t0 + 86400)
        return {"day": d.strftime("%Y-%m-%d"), "bills": rows}

    @app.post("/api/orders/{oid}/cancel")
    async def cancel(oid: int, _=Depends(staff)):
        if not store.cancel_order(oid):
            raise HTTPException(404, "That order is not waiting")
        return {"ok": True}

    def priced(items: list[dict], cfg: dict) -> list[dict]:
        """Items sold by weight get their price here, from the scale reading and the shop's rates."""
        w = cfg["weight"]
        out = []
        for i in items:
            if i.get("flavours"):
                bad_fl = [f for f in i["flavours"] if f in menumod.ARCHIVED or f in cfg["menu"]["soldout"]]
                if bad_fl:
                    raise ValueError(f"{BY_ID[bad_fl[0]]['name']} is not available")
            if not i.get("grams"):
                out.append(i)
                continue
            if not w["enabled"]:
                raise ValueError("Selling by weight is switched off")
            fl = [f for f in i.get("flavours", []) if f in BY_ID]
            if not fl or len(fl) != len(i["flavours"]) or len(fl) > 4:
                raise ValueError("Pick one to four flavours for a weighed tub")
            hidden = [f for f in fl if f in menumod.ARCHIVED or f in cfg["menu"]["soldout"]]
            if hidden:
                raise ValueError(f"{BY_ID[hidden[0]]['name']} is not available")
            net = i["grams"] - int(w["tare_g"])
            if net < int(w["min_g"]) or net > int(w["max_g"]):
                raise ValueError(f"Weight must be between {w['min_g']} g and {w['max_g']} g after the tub is taken off")
            names = " + ".join(dict.fromkeys(BY_ID[f]["name"] for f in fl))
            out.append({**i, "qty": 1, "net_g": net, "price": menumod.weight_price(fl, net, int(w["per100g"])), "label": f"{names}, by weight, {net} g"})
        return out

    @app.post("/api/bills/preview")
    async def preview_bill(b: NewBill, _=Depends(staff)):
        """What the bill will look like before anyone is charged. Nothing is saved and no bill number is used."""
        cfg = settings.get()
        try:
            items = priced([i.model_dump() for i in b.items], cfg)
        except ValueError as e:
            raise HTTPException(409, str(e))
        if b.order_id is not None:
            order = store.get_order(b.order_id)
            if not order:
                raise HTTPException(404, "No such order")
            if not items:
                items = [{"label": i["label"], "price": i["price"], "qty": 1, **({"flavours": i["flavours"], "grams": b.weights[n]} if i.get("weigh") and n in b.weights else {})}
                         for n, i in enumerate(order["items"])]
                items = priced(items, cfg)
        if not items:
            raise HTTPException(409, "Add at least one item")
        calc = billing.compute(items, cfg["tax"]["rate"], cfg["tax"]["inclusive"])
        bill = {**calc, "ts": store.clock(), "bill_no": "PREVIEW", "items": items, "payment": b.payment, "status": "paid", "phone": None}
        return {"html": billing.receipt_html(bill, cfg), "text": billing.receipt_text(bill, cfg), "total": calc["total"], "taxed": cfg["tax"]["confirmed"]}

    seen_bill_refs: dict[str, dict] = {}

    @app.post("/api/bills", status_code=201)
    async def new_bill(b: NewBill, u=Depends(staff)):
        if b.client_ref and b.client_ref in seen_bill_refs:
            return seen_bill_refs[b.client_ref]
        cfg = settings.get()
        prev_drawer = store.drawer()
        try:
            phone = billing.normalize_phone(b.phone, cfg["whatsapp"]["country_code"])
            items = priced([i.model_dump() for i in b.items], cfg)
            if u["role"] != "owner":
                for i in items:   # staff cannot ring a flavour below the menu price; only the owner can give a discount
                    fl = [f for f in i.get("flavours", []) if f in BY_ID]
                    if i.get("grams") is None and (i["price"] <= 0 or (fl and i["price"] < max(BY_ID[f]["price"] for f in fl))):
                        raise ValueError(f"{i['label']}: the price is below the menu price. Ask the owner for a discount.")
            if b.order_id is not None:
                order = store.get_order(b.order_id)
                if not order:
                    raise KeyError("order")
                if not items:
                    items = []
                    for n, i in enumerate(order["items"]):
                        row = {"label": i["label"], "price": i["price"], "qty": 1, "flavours": i.get("flavours", [])}
                        if i.get("weigh"):   # a kiosk tub: only the scale decides the price
                            if n not in b.weights:
                                raise ValueError("Weigh the tub and enter its weight first")
                            row["grams"] = b.weights[n]
                        items.append(row)
                    items = priced(items, cfg)
                phone = phone or order["phone"]
            bid = store.create_bill(items, b.payment, phone, u["id"], b.order_id, tendered=b.tendered)
        except KeyError:
            raise HTTPException(404, "No such order")
        except ValueError as e:
            raise HTTPException(409, str(e))
        sop.bill_created(bid)
        bill = store.get_bill(bid)
        store.log_activity(
            u["id"],
            "billing",
            f"Bill {bill['bill_no']} generated",
            f"Amount ₹{bill['total']} · {bill['payment'].upper()} · Status: Paid",
            "completed",
            1,
            f"bill:{bid}",
            86400,
            u["name"],
        )
        if b.payment == "cash":
            cash_det = f"Cash received ₹{bill['total']}" + (f" (Given ₹{bill['tendered']}, Change ₹{bill['change_due']})" if bill["tendered"] is not None else "")
            store.log_activity(u["id"], "cash_drawer", f"Cash transaction recorded · {bill['bill_no']}", cash_det, "completed", 1, f"cash-tx:{bid}", 86400, u["name"])
        new_drawer = store.drawer()
        sent = notify.bill_to_customer(bill)
        text = billing.receipt_text(bill, cfg)
        res = {"id": bid, "bill_no": bill["bill_no"], "total": bill["total"], "tendered": bill["tendered"], "change": bill["change_due"],
               "drawer_before": prev_drawer["expected"], "drawer_after": new_drawer["expected"], "drawer": new_drawer,
               "whatsapp_queued": bool(sent), "wa_link": billing.wa_link(phone, text) if phone and not sent else None,
               "taxed": not cfg["tax"]["confirmed"]}
        if b.client_ref:
            seen_bill_refs[b.client_ref] = res
            if len(seen_bill_refs) > 200:
                seen_bill_refs.pop(next(iter(seen_bill_refs)))
        return res

    def bill_or_404(bid):
        bill = store.get_bill(bid)
        if not bill:
            raise HTTPException(404, "No such bill")
        return bill

    @app.get("/api/bills/{bid}")
    async def get_bill(bid: int, _=Depends(staff)):
        return bill_or_404(bid)

    @app.get("/api/bills/{bid}/receipt", response_class=HTMLResponse)
    async def receipt(bid: int, print: bool = False, _=Depends(staff)):
        return billing.receipt_html(bill_or_404(bid), settings.get(), auto_print=print)

    @app.get("/api/bills/{bid}/text")
    async def receipt_text(bid: int, _=Depends(staff)):
        bill, cfg = bill_or_404(bid), settings.get()
        text = billing.receipt_text(bill, cfg)
        return {"text": text, "wa_link": billing.wa_link(bill["phone"], text) if bill["phone"] else None}

    @app.post("/api/bills/{bid}/phone")
    async def bill_phone(bid: int, p: Phone, _=Depends(staff)):
        """Customer gave a number after paying. Saves it and queues the WhatsApp receipt."""
        bill_or_404(bid)
        try:
            number = billing.normalize_phone(p.phone, settings.get()["whatsapp"]["country_code"])
        except ValueError as e:
            raise HTTPException(422, str(e))
        if not number:
            raise HTTPException(422, "Enter the customer's number")
        store.ins("UPDATE bills SET phone=? WHERE id=?", number, bid)
        bill = store.get_bill(bid)
        sent = notify.bill_to_customer(bill)
        return {"whatsapp_queued": bool(sent), "wa_link": billing.wa_link(number, billing.receipt_text(bill, settings.get())) if not sent else None}

    @app.post("/api/bills/{bid}/void")
    async def void(bid: int, v: Void, u=Depends(owner)):
        try:
            if not store.void_bill(bid, v.reason, u["id"]):
                raise HTTPException(409, "Already voided")
        except KeyError:
            raise HTTPException(404, "No such bill")
        except ValueError as e:
            raise HTTPException(422, str(e))
        bill = store.get_bill(bid)
        if bill:
            store.log_activity(u["id"], "billing", f"Bill {bill['bill_no']} voided", f"Amount ₹{bill['total']} · Reason: {v.reason.strip()}", "warning", 1, f"void:{bid}", 86400, u["name"])
        return {"ok": True}

    @app.get("/api/bills.csv")
    async def bills_csv(start: str, end: str, _=Depends(owner)):
        try:
            t0 = datetime.strptime(start, "%Y-%m-%d").timestamp()
            t1 = datetime.strptime(end, "%Y-%m-%d").timestamp() + 86400
        except ValueError:
            raise HTTPException(422, "Dates look like 2026-04-01")
        out = io.StringIO()
        w = csv.writer(out)
        w.writerow(["Bill no", "Date", "Time", "Items", "Taxable value", "CGST", "SGST", "Round off", "Total", "Payment", "Status"])
        for b in store.q("SELECT * FROM bills WHERE ts>=? AND ts<? ORDER BY ts", t0, t1):
            d = datetime.fromtimestamp(b["ts"])
            w.writerow([b["bill_no"], d.strftime("%Y-%m-%d"), d.strftime("%H:%M"), b["label"], b["subtotal_p"] / 100, b["cgst_p"] / 100, b["sgst_p"] / 100,
                        b["round_p"] / 100, b["total"], b["payment"], b["status"]])
        return Response(out.getvalue(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="bills-{start}-to-{end}.csv"'})

    # --- service script (counter microphone) ---
    @app.post("/api/sop/ping")
    async def sop_ping(_=Depends(staff)):
        sop.ping()
        return {"listening": sop.listening()}

    @app.post("/api/sop/listen")
    async def sop_listen(request: Request, u=Depends(staff)):
        if not sop.listening():
            return {"hits": [], "heard": False}
        sop.ping()
        ctype = (request.headers.get("content-type") or "").lower()
        if "application/json" in ctype:
            try:
                body = await request.json()
            except Exception:
                raise HTTPException(422, "Invalid JSON payload")
            text = str((body or {}).get("text") or "").strip()[:300]
            if not text:
                return {"hits": [], "heard": False}
            return {"hits": sop.hear(u["id"], text), "heard": True}   # transcript stays in memory only
        if int(request.headers.get("content-length") or 0) > 1_200_000:
            raise HTTPException(413, "Audio clip has the wrong size")
        data = await request.body()
        if not 1000 < len(data) < 1_200_000:
            raise HTTPException(413, "Audio clip has the wrong size")
        try:
            text = (await asyncio.to_thread(spk.listen_sop, data))["text"]
        except ValueError as e:
            raise HTTPException(422, str(e))
        except Exception:
            raise HTTPException(503, "The microphone engine is not ready yet")
        return {"hits": sop.hear(u["id"], text) if text else [], "heard": bool(text)}   # the words themselves are discarded here

    @app.get("/api/checklists")
    async def checklists(_=Depends(staff)):
        return lists.status()

    @app.post("/api/checklists/tick")
    async def checklist_tick(t: Tick, u=Depends(staff)):
        before = lists.status()
        prev_done = sum(1 for i in before[t.kind]["items"] if i["done"])
        try:
            lists.tick_item(t.kind, t.item, u["id"], t.done)
        except ValueError as e:
            raise HTTPException(422, str(e))
        lists.tick()
        after = lists.status()
        day_str = lists.day()
        rname = "Opening Routine" if t.kind == "opening" else "Closing Routine"
        if t.done:
            if prev_done == 0:
                store.log_activity(u["id"], "routines", f"{rname} started", f"Started by {u['name']}.", "info", 1, f"{t.kind}-start:{day_str}", 86400, u["name"])
            store.log_activity(u["id"], "routines", f"{rname}: {t.item}", f"Completed by {u['name']}.", "completed", 1, f"ck:{day_str}:{t.kind}:{t.item}", 10.0, u["name"])
            if after[t.kind]["complete"]:
                store.log_activity(u["id"], "routines", f"{rname} completed", f"All {len(after[t.kind]['items'])} tasks finished.", "completed", 1, f"{t.kind}-done:{day_str}", 86400, u["name"])
        return after

    # --- cold chain ---
    @app.post("/api/iot/telemetry", dependencies=[limit("telemetry", 240)])
    async def telemetry(t: Telemetry):
        try:
            return {"level": store.telemetry(t.device_id, t.temp_c, t.door_open, "live")}
        except KeyError:
            raise HTTPException(404, "Register this sensor first")

    @app.post("/api/iot/devices", status_code=201)
    async def device(d: Device, _=Depends(owner)):
        if store.q("SELECT 1 FROM devices WHERE id=?", d.id):
            raise HTTPException(409, "That sensor ID is already in use")
        store.add_device(d.id, d.name, d.kind)
        return d

    @app.delete("/api/iot/devices/{did}")
    async def device_remove(did: str, _=Depends(owner)):
        store.ins("DELETE FROM devices WHERE id=?", did)
        store.temps.pop(did, None)
        store.publish("changed")
        return {"ok": True}

    @app.get("/api/iot/devices/{did}/esphome.yaml")
    async def esphome(did: str, _=Depends(owner)):
        dev = store.q("SELECT * FROM devices WHERE id=?", did)
        if not dev:
            raise HTTPException(404, "No such sensor")
        d = dev[0]
        return PlainTextResponse(f"""# Boomerang sensor: {d['name']}. Needs an ESP32 with a DS18B20 probe.
# Put telemetry_url in secrets.yaml, e.g. http://192.168.1.20:8000/api/iot/telemetry (add that address to SCOOPOS_HOSTS).
esphome:
  name: {did.replace('_', '-')}
esp32:
  board: esp32dev
  framework:
    type: arduino
wifi:
  ssid: !secret wifi_ssid
  password: !secret wifi_password
one_wire:
  - platform: gpio
    pin: GPIO4
sensor:
  - platform: dallas_temp
    id: probe
    update_interval: 10s
http_request:
  useragent: esphome
interval:
  - interval: 10s
    then:
      - http_request.post:
          url: !secret telemetry_url
          headers:
            Content-Type: application/json
          json: |-
            root["device_id"] = "{did}";
            root["temp_c"] = id(probe).state;
""", headers={"Content-Disposition": f'attachment; filename="{did}.yaml"'})

    @app.post("/api/incidents/{iid}/review")
    async def review(iid: int, r: Review, _=Depends(owner)):
        if not store.review(iid, r.status):
            raise HTTPException(404, "No such alert")
        return {"ok": True}

    @app.get("/api/snapshots/{iid}.jpg")
    async def snapshot(iid: int, _=Depends(staff)):
        p = store.snaps / f"{iid}.jpg"
        if not p.exists():
            raise HTTPException(404)
        return FileResponse(p, media_type="image/jpeg", headers={"Cache-Control": "no-store"})

    @app.put("/api/zone")
    async def zone(z: Zone, _=Depends(owner)):
        store.set_zone(z.model_dump())
        return {"ok": True}

    # --- camera ---
    @app.get("/api/camera/stream")
    async def camera(_=Depends(staff)):
        url = settings.secret("rtsp_url")
        if settings.get()["camera"]["source"] != "rtsp" or not url:
            raise HTTPException(404, "No shop camera is connected")
        if not cam.available:
            raise HTTPException(503, "ffmpeg is not installed on this computer")
        return StreamingResponse(cam.stream(cctv.command(cctv.valid_url(url))), media_type=f"multipart/x-mixed-replace;boundary={cctv.BOUNDARY}", headers={"Cache-Control": "no-store"})

    # --- owner: overview, multi-branch, reports, settings, team ---
    @app.get("/api/owner/branches")
    async def owner_branches(_=Depends(owner)):
        return {"branches": store.list_branches()}

    class BranchCreate(BaseModel):
        name: str = Field(min_length=2, max_length=60)
        address: str = Field(min_length=2, max_length=120)
        code: str = Field("", max_length=16)

    @app.post("/api/owner/branches", status_code=201)
    async def owner_add_branch(b: BranchCreate, _=Depends(owner)):
        try:
            branch = store.create_branch(b.name, b.address, b.code)
        except ValueError as e:
            raise HTTPException(422, str(e))
        return branch

    @app.get("/api/owner/overview")
    async def owner_overview(branch: str = "1", _=Depends(owner)):
        branches = store.list_branches()
        by_id = {b["id"]: b for b in branches}
        is_all = branch.strip().lower() == "all"
        target_ids: list[int]
        selected: dict | str
        if is_all:
            target_ids = [b["id"] for b in branches]
            selected = "all"
        else:
            try:
                bid = int(branch)
            except ValueError:
                raise HTTPException(422, "Invalid branch identifier")
            if bid not in by_id:
                raise HTTPException(404, "Store branch not found")
            target_ids = [bid]
            selected = by_id[bid]

        now = store.clock()
        day_dt = datetime.fromtimestamp(now).replace(hour=0, minute=0, second=0, microsecond=0)
        day_str = day_dt.strftime("%Y-%m-%d")
        t0 = day_dt.timestamp()
        t1 = t0 + 86400
        y0, y1 = t0 - 86400, t0

        placeholders = ",".join("?" for _ in target_ids) if target_ids else "NULL"
        paid_today = store.q(
            f"SELECT COALESCE(SUM(total),0) total, COUNT(*) bills FROM bills WHERE status='paid' AND ts>=? AND ts<? AND COALESCE(branch_id,1) IN ({placeholders})",
            t0, t1, *target_ids,
        )[0] if target_ids else {"total": 0, "bills": 0}
        voids_today = store.q(
            f"SELECT COUNT(*) voids FROM bills WHERE status='void' AND ts>=? AND ts<? AND COALESCE(branch_id,1) IN ({placeholders})",
            t0, t1, *target_ids,
        )[0]["voids"] if target_ids else 0
        paid_yest = store.q(
            f"SELECT COALESCE(SUM(total),0) total FROM bills WHERE status='paid' AND ts>=? AND ts<? AND COALESCE(branch_id,1) IN ({placeholders})",
            y0, y1, *target_ids,
        )[0]["total"] if target_ids else 0
        sales_change = None if not paid_yest else round((paid_today["total"] - paid_yest) / paid_yest * 100)

        drawer = store.drawer(None if is_all else target_ids[0])

        # Flavour availability per branch (Branch 1 mirrors live store menu soldout; additional branches track their own soldout list)
        active_flavours = [f for _, f in with_images(FLAVOURS, "flavour")]
        fl_names = {f["id"]: f["name"] for f in active_flavours}
        live_soldout = set(settings.get()["menu"]["soldout"])

        def branch_soldout(b_row: dict) -> list[str]:
            raw = live_soldout if b_row["id"] == 1 else set(b_row.get("soldout") or [])
            return [fid for fid in raw if fid in fl_names]

        if is_all:
            total_slots = len(active_flavours) * max(1, len(branches))
            unavail_slots = sum(len(branch_soldout(b)) for b in branches)
            avail_slots = max(0, total_slots - unavail_slots)
            unavail_names = [
                f"{fl_names[fid]} ({b['code']})"
                for b in branches
                for fid in branch_soldout(b)
            ]
        else:
            sold_ids = branch_soldout(by_id[target_ids[0]])
            total_slots = len(active_flavours)
            unavail_slots = len(sold_ids)
            avail_slots = max(0, total_slots - unavail_slots)
            unavail_names = [fl_names[fid] for fid in sold_ids]

        # Attention required — built strictly from real database states & operational incidents
        attention: list[dict] = []
        open_items = settings.get()["checklists"]["opening"]
        close_items = settings.get()["checklists"]["closing"]

        for bid in target_ids:
            b_row = by_id[bid]
            b_tag = b_row["code"] if is_all else None
            done_rows = store.q(
                "SELECT kind, item FROM checklist_log WHERE day=? AND COALESCE(branch_id,1)=?",
                day_str, bid,
            )
            done_set = {(r["kind"], r["item"]) for r in done_rows}
            open_done = sum(1 for it in open_items if ("opening", it) in done_set)
            close_done = sum(1 for it in close_items if ("closing", it) in done_set)
            open_complete = len(open_items) > 0 and open_done == len(open_items)
            close_complete = len(close_items) > 0 and close_done == len(close_items)
            missed_eval = {
                r["kind"]: r["ok"]
                for r in store.q("SELECT kind, ok FROM checklist_eval WHERE day=? AND COALESCE(branch_id,1)=?", day_str, bid)
            }

            if open_complete:
                attention.append({
                    "id": f"open-ok-{bid}",
                    "title": f"Opening Routine completed{f' ({b_tag})' if b_tag else ''}",
                    "detail": f"All {len(open_items)} opening tasks checked off.",
                    "status": "completed",
                })
            else:
                late = missed_eval.get("opening") == 0
                attention.append({
                    "id": f"open-pend-{bid}",
                    "title": f"Opening Routine incomplete{f' ({b_tag})' if b_tag else ''}",
                    "detail": f"{open_done} of {len(open_items)} tasks done.",
                    "status": "warning" if late else "pending",
                })

            if close_complete:
                attention.append({
                    "id": f"close-ok-{bid}",
                    "title": f"Closing Routine completed{f' ({b_tag})' if b_tag else ''}",
                    "detail": f"All {len(close_items)} closing tasks checked off.",
                    "status": "completed",
                })
            else:
                attention.append({
                    "id": f"close-pend-{bid}",
                    "title": f"Closing Routine pending{f' ({b_tag})' if b_tag else ''}",
                    "detail": f"{close_done} of {len(close_items)} tasks done.",
                    "status": "pending",
                })

            bd = store.drawer(bid)
            if bd["close"] and abs(bd["close"]["diff"] or 0) > 20:
                diff = bd["close"]["diff"]
                attention.append({
                    "id": f"cash-diff-{bid}",
                    "title": f"Cash discrepancy detected{f' ({b_tag})' if b_tag else ''}",
                    "detail": f"Closing count is ₹{abs(diff)} {'short' if diff < 0 else 'over'} expected balance.",
                    "status": "warning",
                })
            elif not bd["open"]:
                attention.append({
                    "id": f"cash-open-{bid}",
                    "title": f"Opening Cash not recorded{f' ({b_tag})' if b_tag else ''}",
                    "detail": "Waiting for opening cash float entry.",
                    "status": "pending",
                })
            elif not bd["close"] and bd["cash_sales"] > 0:
                attention.append({
                    "id": f"cash-close-{bid}",
                    "title": f"Closing Cash count pending{f' ({b_tag})' if b_tag else ''}",
                    "detail": f"Cash sales today: ₹{bd['cash_sales']}.",
                    "status": "pending",
                })

            sold_for_b = branch_soldout(b_row)
            if sold_for_b:
                names = ", ".join(fl_names[x] for x in sold_for_b[:4])
                more = f" +{len(sold_for_b) - 4} more" if len(sold_for_b) > 4 else ""
                attention.append({
                    "id": f"flavour-{bid}",
                    "title": f"{len(sold_for_b)} flavour{'s' if len(sold_for_b) != 1 else ''} unavailable{f' ({b_tag})' if b_tag else ''}",
                    "detail": f"{names}{more}",
                    "status": "warning",
                })

        open_incidents = store.q(
            f"""SELECT i.id, i.ts, i.kind, i.severity, i.title, i.detail, COALESCE(i.branch_id,1) branch_id
                FROM incidents i
                WHERE i.status='open' AND i.source!='sample' AND i.ts>=? AND COALESCE(i.branch_id,1) IN ({placeholders})
                ORDER BY i.ts DESC LIMIT 12""",
            t0 - 86400 * 2, *target_ids,
        ) if target_ids else []
        for inc in open_incidents:
            b_row = by_id.get(inc["branch_id"])
            b_tag = b_row["code"] if (is_all and b_row) else None
            attention.append({
                "id": f"inc-{inc['id']}",
                "title": f"{inc['title']}{f' ({b_tag})' if b_tag else ''}",
                "detail": inc["detail"],
                "status": "critical" if inc["severity"] == "critical" else "warning",
                "ts": inc["ts"],
            })

        rank_order = {"critical": 0, "warning": 1, "pending": 2, "completed": 3}
        attention.sort(key=lambda a: (rank_order.get(a["status"], 4), -(a.get("ts") or 0)))

        # Recent activity — strictly real timestamped records from selected branch(es) today
        activities: list[dict] = []
        if target_ids:
            bill_rows = store.q(
                f"""SELECT b.id, b.ts, b.bill_no, b.total, b.payment, b.status, COALESCE(b.branch_id,1) branch_id, s.name staff
                    FROM bills b LEFT JOIN staff s ON s.id=b.staff_id
                    WHERE b.ts>=? AND b.ts<? AND COALESCE(b.branch_id,1) IN ({placeholders})
                    ORDER BY b.ts DESC LIMIT 10""",
                t0, t1, *target_ids,
            )
            for b in bill_rows:
                b_row = by_id.get(b["branch_id"])
                if b["status"] == "void":
                    title = f"Bill {b['bill_no']} voided (₹{b['total']})"
                elif b["payment"] == "cash":
                    title = f"Cash transaction recorded · {b['bill_no']} (₹{b['total']})"
                else:
                    title = f"New bill {b['bill_no']} · {b['payment'].upper()} (₹{b['total']})"
                activities.append({
                    "id": f"bill-{b['id']}",
                    "title": title,
                    "actor": b["staff"],
                    "branch": b_row["code"] if b_row else "BR-01",
                    "ts": b["ts"],
                })

            drawer_rows = store.q(
                f"""SELECT d.id, d.ts, d.kind, d.amount, COALESCE(d.branch_id,1) branch_id, s.name staff
                    FROM drawer d LEFT JOIN staff s ON s.id=d.staff_id
                    WHERE d.day=? AND COALESCE(d.branch_id,1) IN ({placeholders})
                    ORDER BY d.ts DESC LIMIT 6""",
                day_str, *target_ids,
            )
            for dr in drawer_rows:
                b_row = by_id.get(dr["branch_id"])
                lbl = "Opening Cash recorded" if dr["kind"] == "open" else "Closing Cash recorded"
                activities.append({
                    "id": f"drawer-{dr['id']}",
                    "title": f"{lbl} (₹{dr['amount']})",
                    "actor": dr["staff"],
                    "branch": b_row["code"] if b_row else "BR-01",
                    "ts": dr["ts"],
                })

            ck_rows = store.q(
                f"""SELECT l.kind, l.item, l.ts, COALESCE(l.branch_id,1) branch_id, s.name staff
                    FROM checklist_log l LEFT JOIN staff s ON s.id=l.staff_id
                    WHERE l.day=? AND COALESCE(l.branch_id,1) IN ({placeholders})
                    ORDER BY l.ts DESC LIMIT 8""",
                day_str, *target_ids,
            )
            for ck in ck_rows:
                b_row = by_id.get(ck["branch_id"])
                rname = "Opening Routine" if ck["kind"] == "opening" else "Closing Routine"
                activities.append({
                    "id": f"ck-{ck['kind']}-{ck['item']}-{ck['branch_id']}",
                    "title": f"{rname}: {ck['item']}",
                    "actor": ck["staff"],
                    "branch": b_row["code"] if b_row else "BR-01",
                    "ts": ck["ts"],
                })

            sop_rows = store.q(
                f"""SELECT r.bill_id, r.ts, r.score, COALESCE(r.branch_id,1) branch_id, s.name staff
                    FROM sop_results r LEFT JOIN staff s ON s.id=r.staff_id
                    WHERE r.ts>=? AND r.ts<? AND COALESCE(r.branch_id,1) IN ({placeholders})
                    ORDER BY r.ts DESC LIMIT 5""",
                t0, t1, *target_ids,
            )
            for sr in sop_rows:
                b_row = by_id.get(sr["branch_id"])
                activities.append({
                    "id": f"sop-{sr['bill_id']}",
                    "title": f"Service Script evaluated ({sr['score']}%)",
                    "actor": sr["staff"],
                    "branch": b_row["code"] if b_row else "BR-01",
                    "ts": sr["ts"],
                })

            inc_rows = store.q(
                f"""SELECT i.id, i.ts, i.title, COALESCE(i.branch_id,1) branch_id, s.name staff
                    FROM incidents i LEFT JOIN staff s ON s.id=i.staff_id
                    WHERE i.source!='sample' AND i.ts>=? AND i.ts<? AND COALESCE(i.branch_id,1) IN ({placeholders})
                    ORDER BY i.ts DESC LIMIT 6""",
                t0, t1, *target_ids,
            )
            for inc in inc_rows:
                b_row = by_id.get(inc["branch_id"])
                activities.append({
                    "id": f"act-inc-{inc['id']}",
                    "title": inc["title"],
                    "actor": inc["staff"],
                    "branch": b_row["code"] if b_row else "BR-01",
                    "ts": inc["ts"],
                })

        activities.sort(key=lambda x: -x["ts"])

        return {
            "branches": branches,
            "selected": selected,
            "sales": {
                "total": paid_today["total"],
                "bills": paid_today["bills"],
                "voids": voids_today,
                "sales_change": sales_change,
            },
            "drawer": {
                "open_amount": drawer["open"]["amount"] if drawer.get("open") else None,
                "close_amount": drawer["close"]["amount"] if drawer.get("close") else None,
                "diff": drawer["close"]["diff"] if drawer.get("close") else None,
                "cash_sales": drawer["cash_sales"],
                "expected": drawer["expected"],
            },
            "flavours": {
                "total": total_slots,
                "available": avail_slots,
                "unavailable": unavail_slots,
                "unavailable_names": unavail_names,
            },
            "attention": attention[:10],
            "recent_activity": activities[:10],
        }

    @app.get("/api/owner/activity")
    async def owner_activity(
        branch: str = "1",
        date_range: str = "today",
        start: str | None = None,
        end: str | None = None,
        category: str = "all",
        _=Depends(owner),
    ):
        branches = store.list_branches()
        by_id = {b["id"]: b for b in branches}
        is_all = branch.strip().lower() == "all"
        if is_all:
            target_ids = [b["id"] for b in branches]
            selected = "all"
        else:
            try:
                bid = int(branch)
            except ValueError:
                raise HTTPException(422, "Invalid branch identifier")
            if bid not in by_id:
                raise HTTPException(404, "Store branch not found")
            target_ids = [bid]
            selected = by_id[bid]

        now = store.clock()
        today_dt = datetime.fromtimestamp(now).replace(hour=0, minute=0, second=0, microsecond=0)
        today0 = today_dt.timestamp()
        today1 = today0 + 86400

        dr = date_range.strip().lower()
        if dr == "yesterday":
            t0, t1 = today0 - 86400, today0
        elif dr == "7d":
            t0, t1 = today0 - 6 * 86400, today1
        elif dr == "custom" and start and end:
            try:
                d0 = datetime.strptime(start, "%Y-%m-%d")
                d1 = datetime.strptime(end, "%Y-%m-%d")
                t0 = d0.timestamp()
                t1 = d1.timestamp() + 86400
            except ValueError:
                raise HTTPException(422, "Invalid custom date range")
        else:
            t0, t1 = today0, today1

        cat = category.strip().lower()
        allowed_cats = {"routines", "scripts", "billing", "cash_drawer", "stock", "sessions"}
        placeholders = ",".join("?" for _ in target_ids) if target_ids else "NULL"

        sql = f"""SELECT id, ts, COALESCE(branch_id,1) branch_id, staff_id, staff_name, category, title, detail, status
                  FROM staff_activities
                  WHERE ts>=? AND ts<? AND COALESCE(branch_id,1) IN ({placeholders})"""
        params: list = [t0, t1, *target_ids]
        if cat in allowed_cats:
            sql += " AND category=?"
            params.append(cat)
        sql += " ORDER BY ts DESC, id DESC LIMIT 120"

        rows = store.q(sql, *params) if target_ids else []
        for r in rows:
            b_row = by_id.get(r["branch_id"])
            r["branch_code"] = b_row["code"] if b_row else "BR-01"
            r["branch_name"] = b_row["name"] if b_row else "Branch 01"

        today_count = (
            store.q(
                f"SELECT COUNT(*) n FROM staff_activities WHERE ts>=? AND ts<? AND COALESCE(branch_id,1) IN ({placeholders})",
                today0, today1, *target_ids,
            )[0]["n"]
            if target_ids else 0
        )
        latest_today = (
            store.q(
                f"SELECT id, ts, title, staff_name, category, status FROM staff_activities WHERE ts>=? AND ts<? AND COALESCE(branch_id,1) IN ({placeholders}) ORDER BY ts DESC, id DESC LIMIT 1",
                today0, today1, *target_ids,
            )
            if target_ids else []
        )

        # Real active authenticated Staff sessions (strictly existing sessions table; single-store auth is Branch 1)
        active_sessions = []
        if is_all or 1 in target_ids:
            active_sessions = store.q(
                """SELECT s.id staff_id, s.name, x.created started_at, x.expires
                   FROM sessions x JOIN staff s ON s.id=x.staff_id
                   WHERE x.expires>? AND s.role='staff' AND s.active=1
                   ORDER BY x.created DESC""",
                now,
            )

        # Today's service script completion checklist summary for selected branch
        sop_done: set[str] = set()
        if target_ids:
            sop_rows = store.q(
                f"SELECT DISTINCT phrase FROM sop_events WHERE ts>=? AND ts<? AND COALESCE(branch_id,1) IN ({placeholders})",
                today0, today1, *target_ids,
            )
            sop_done = {r["phrase"] for r in sop_rows}
        scripts_summary = [
            {"key": "greeting", "label": "Customer Greeting", "done": "greeting" in sop_done},
            {"key": "offer", "label": "Flavour Assistance", "done": "offer" in sop_done},
            {"key": "total", "label": "Order Confirmation", "done": "total" in sop_done},
            {"key": "farewell", "label": "Customer Farewell", "done": ("payment" in sop_done or "thanks" in sop_done)},
        ]

        return {
            "branches": branches,
            "selected": selected,
            "active_sessions": active_sessions,
            "today_count": today_count,
            "latest": latest_today[0] if latest_today else None,
            "scripts": scripts_summary,
            "activities": rows,
        }

    @app.get("/api/owner/bills")
    async def owner_bills(
        branch: str = "1",
        date_range: str = "today",
        start: str | None = None,
        end: str | None = None,
        payment: str = "all",
        status: str = "all",
        q: str = "",
        _=Depends(owner),
    ):
        branches = store.list_branches()
        by_id = {b["id"]: b for b in branches}
        is_all = branch.strip().lower() == "all"
        if is_all:
            target_ids = [b["id"] for b in branches]
            selected = "all"
        else:
            try:
                bid = int(branch)
            except ValueError:
                raise HTTPException(422, "Invalid branch identifier")
            if bid not in by_id:
                raise HTTPException(404, "Store branch not found")
            target_ids = [bid]
            selected = by_id[bid]

        now = store.clock()
        today_dt = datetime.fromtimestamp(now).replace(hour=0, minute=0, second=0, microsecond=0)
        today0 = today_dt.timestamp()
        today1 = today0 + 86400

        dr = date_range.strip().lower()
        t0: float | None = today0
        t1: float | None = today1
        if dr == "yesterday":
            t0, t1 = today0 - 86400, today0
        elif dr == "7d":
            t0, t1 = today0 - 6 * 86400, today1
        elif dr == "all":
            t0, t1 = None, None
        elif dr == "custom" and start and end:
            try:
                d0 = datetime.strptime(start, "%Y-%m-%d")
                d1 = datetime.strptime(end, "%Y-%m-%d")
                t0 = d0.timestamp()
                t1 = d1.timestamp() + 86400
            except ValueError:
                raise HTTPException(422, "Invalid custom date range")

        placeholders = ",".join("?" for _ in target_ids) if target_ids else "NULL"
        sql = f"""SELECT b.id, b.ts, b.bill_no, b.label, b.total, b.items, b.subtotal_p, b.tax_p, b.cgst_p, b.sgst_p,
                         b.round_p, b.payment, b.status, b.void_reason, b.tendered, b.change_due,
                         COALESCE(b.branch_id,1) branch_id, s.name staff
                  FROM bills b LEFT JOIN staff s ON s.id=b.staff_id
                  WHERE COALESCE(b.branch_id,1) IN ({placeholders})"""
        params: list = [*target_ids]
        if t0 is not None and t1 is not None:
            sql += " AND b.ts>=? AND b.ts<?"
            params.extend([t0, t1])
        pay = payment.strip().lower()
        if pay in ("cash", "upi", "card"):
            sql += " AND LOWER(b.payment)=?"
            params.append(pay)
        st = status.strip().lower()
        if st in ("paid", "void"):
            sql += " AND LOWER(b.status)=?"
            params.append(st)
        clean_q = q.strip().lower()
        if clean_q:
            sql += " AND (LOWER(b.bill_no) LIKE ? OR LOWER(b.label) LIKE ? OR LOWER(COALESCE(s.name,'')) LIKE ?)"
            like = f"%{clean_q}%"
            params.extend([like, like, like])
        sql += " ORDER BY b.ts DESC, b.id DESC LIMIT 300"

        raw_rows = store.q(sql, *params) if target_ids else []
        out_bills = []
        paid_count, paid_total, void_count = 0, 0, 0
        for r in raw_rows:
            try:
                parsed_items = json.loads(r.get("items") or "[]")
            except Exception:
                parsed_items = []
            total_qty = sum(int(it.get("qty") or 1) for it in parsed_items)
            total_weight_g = sum(int(it.get("net_g") or it.get("grams") or 0) for it in parsed_items)
            discount_p = sum(int(it.get("discount_p") or 0) for it in parsed_items)
            b_row = by_id.get(r["branch_id"])
            if r["status"] == "paid":
                paid_count += 1
                paid_total += r["total"]
            elif r["status"] == "void":
                void_count += 1
            out_bills.append({
                "id": r["id"],
                "ts": r["ts"],
                "bill_no": r["bill_no"],
                "label": r["label"],
                "items": parsed_items,
                "qty": total_qty,
                "weight_g": total_weight_g,
                "subtotal_p": r["subtotal_p"],
                "discount_p": discount_p,
                "tax_p": r["tax_p"],
                "cgst_p": r["cgst_p"],
                "sgst_p": r["sgst_p"],
                "round_p": r["round_p"],
                "total": r["total"],
                "payment": r["payment"],
                "payment_status": "Paid" if r["status"] == "paid" else "Voided",
                "status": r["status"],
                "bill_status": "Completed" if r["status"] == "paid" else "Cancelled / Voided",
                "void_reason": r["void_reason"],
                "tendered": r["tendered"],
                "change_due": r["change_due"],
                "staff": r["staff"],
                "branch_id": r["branch_id"],
                "branch_code": b_row["code"] if b_row else "BR-01",
                "branch_name": b_row["name"] if b_row else "Branch 01",
            })

        return {
            "branches": branches,
            "selected": selected,
            "summary": {
                "count": len(out_bills),
                "paid_count": paid_count,
                "paid_total": paid_total,
                "void_count": void_count,
            },
            "bills": out_bills,
        }

    class StockUpdate(BaseModel):
        branch_id: int = 1
        quantity: int | None = None
        min_threshold: int | None = None
        manual_unavailable: bool | None = None
        unit: str | None = None

    def _stock_item(flavour: dict, st_row: dict) -> dict:
        qty = int(st_row["quantity"])
        min_th = int(st_row["min_threshold"])
        manual_off = bool(st_row["manual_unavailable"])
        if manual_off or qty <= 0:
            status = "unavailable"
        elif qty <= min_th:
            status = "low_stock"
        else:
            status = "available"
        tags = flavour.get("tags") or []
        category = tags[0].replace("-", " ").title() if tags else ("Vegan" if flavour.get("vegan") else "Classic")
        return {
            "id": flavour["id"],
            "name": flavour["name"],
            "image": flavour.get("image"),
            "color": flavour.get("color", "#F3B7C3"),
            "price": flavour["price"],
            "category": category,
            "quantity": qty,
            "unit": st_row.get("unit") or "tubs",
            "min_threshold": min_th,
            "manual_unavailable": manual_off,
            "status": status,
            "updated_ts": st_row.get("updated_ts"),
        }

    @app.get("/api/owner/stock")
    async def owner_stock(branch: str = "1", _=Depends(owner)):
        branches = store.list_branches()
        by_id = {b["id"]: b for b in branches}
        try:
            bid = 1 if branch.strip().lower() == "all" else int(branch)
        except ValueError:
            raise HTTPException(422, "Invalid branch identifier")
        if bid not in by_id:
            raise HTTPException(404, "Store branch not found")
        selected = by_id[bid]
        active = [f for _, f in with_images(FLAVOURS, "flavour")]
        fl_ids = [f["id"] for f in active]
        soldout_set = set(settings.get()["menu"]["soldout"]) if bid == 1 else set(selected.get("soldout") or [])
        stock_map = store.get_branch_stock(bid, fl_ids, soldout_set)
        items = [_stock_item(f, stock_map[f["id"]]) for f in active]
        return {
            "branches": branches,
            "selected": selected,
            "summary": {
                "total": len(items),
                "available": sum(1 for x in items if x["status"] == "available"),
                "low_stock": sum(1 for x in items if x["status"] == "low_stock"),
                "unavailable": sum(1 for x in items if x["status"] == "unavailable"),
            },
            "items": items,
        }

    @app.put("/api/owner/stock/{flavour_id}")
    async def owner_update_stock(flavour_id: str, b: StockUpdate, u=Depends(owner)):
        branches = store.list_branches()
        by_id = {br["id"]: br for br in branches}
        if b.branch_id not in by_id:
            raise HTTPException(404, "Store branch not found")
        active = [f for _, f in with_images(FLAVOURS, "flavour")]
        active_map = {f["id"]: f for f in active}
        if flavour_id not in active_map:
            raise HTTPException(404, "Flavour not found")
        fl_ids = [f["id"] for f in active]
        cur_sold = set(settings.get()["menu"]["soldout"]) if b.branch_id == 1 else set(by_id[b.branch_id].get("soldout") or [])
        prev_out = flavour_id in cur_sold
        try:
            updated_row, soldout_list = store.update_branch_stock(
                b.branch_id, flavour_id, fl_ids, cur_sold,
                quantity=b.quantity, min_threshold=b.min_threshold,
                manual_unavailable=b.manual_unavailable, unit=b.unit,
            )
        except ValueError as e:
            raise HTTPException(422, str(e))
        if b.branch_id == 1:
            settings.update({"menu": {"soldout": soldout_list}})
        fl = active_map[flavour_id]
        item = _stock_item(fl, updated_row)
        now_out = item["status"] == "unavailable"
        if now_out and not prev_out:
            store.log_activity(u["id"], "stock", "Flavour marked unavailable", f"{fl['name']} ({item['quantity']} {item['unit']})", "warning", b.branch_id, f"stock-out:{flavour_id}:{b.branch_id}", 2.0, u["name"])
        elif prev_out and not now_out:
            store.log_activity(u["id"], "stock", "Flavour availability restored", f"{fl['name']} ({item['quantity']} {item['unit']})", "completed", b.branch_id, f"stock-in:{flavour_id}:{b.branch_id}", 2.0, u["name"])
        elif b.quantity is not None or b.min_threshold is not None:
            st_lbl = "warning" if item["status"] == "low_stock" else "completed"
            store.log_activity(u["id"], "stock", f"Stock updated: {fl['name']}", f"{item['quantity']} {item['unit']} (min {item['min_threshold']})", st_lbl, b.branch_id, f"stock-upd:{flavour_id}:{b.branch_id}", 2.0, u["name"])
        store.publish("changed")
        stock_map = store.get_branch_stock(b.branch_id, fl_ids, set(soldout_list))
        all_items = [_stock_item(f, stock_map[f["id"]]) for f in active]
        return {
            "item": item,
            "soldout": soldout_list,
            "summary": {
                "total": len(all_items),
                "available": sum(1 for x in all_items if x["status"] == "available"),
                "low_stock": sum(1 for x in all_items if x["status"] == "low_stock"),
                "unavailable": sum(1 for x in all_items if x["status"] == "unavailable"),
            },
        }

    # --- owner: Step 5 Analysis & Finance ---
    class CashMovementCreate(BaseModel):
        branch_id: int = 1
        day: str | None = None
        kind: Literal["refund", "expense"]
        amount: int = Field(gt=0, le=1_000_000)
        note: str = Field("", max_length=120)

    def _pdf_escape(text: str) -> str:
        safe = text.encode("ascii", "replace").decode("ascii")
        return safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    def _render_simple_pdf(title: str, lines: list[str]) -> bytes:
        per_page = 46
        chunks = [lines[i:i + per_page] for i in range(0, max(1, len(lines)), per_page)]
        objects: list[bytes] = []
        # 1: Catalog, 2: Pages, 3: Font Helvetica, 4: Font Helvetica-Bold
        page_ids: list[int] = []
        content_ids: list[int] = []
        next_id = 5
        for _ in chunks:
            page_ids.append(next_id)
            content_ids.append(next_id + 1)
            next_id += 2
        kids = " ".join(f"{pid} 0 R" for pid in page_ids)
        objects.append(b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n")
        objects.append(f"2 0 obj << /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >> endobj\n".encode())
        objects.append(b"3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n")
        objects.append(b"4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj\n")

        for idx, chunk in enumerate(chunks):
            pid = page_ids[idx]
            cid = content_ids[idx]
            cmds = [
                f"BT /F2 15 Tf 42 798 Td ({_pdf_escape(title)}) Tj ET",
                f"BT /F1 9 Tf 42 782 Td (Page {idx + 1} of {len(chunks)}) Tj ET",
            ]
            y = 758
            for ln in chunk:
                font = "/F2" if ln.startswith("## ") else "/F1"
                sz = 11 if ln.startswith("## ") else 9.5
                txt = ln[3:] if ln.startswith("## ") else ln
                cmds.append(f"BT {font} {sz} Tf 42 {y} Td ({_pdf_escape(txt)}) Tj ET")
                y -= 15
            stream = "\n".join(cmds).encode("latin-1", "replace")
            objects.append(f"{pid} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {cid} 0 R >> endobj\n".encode())
            objects.append(f"{cid} 0 obj << /Length {len(stream)} >> stream\n".encode() + stream + b"\nendstream endobj\n")

        out = bytearray(b"%PDF-1.4\n")
        offsets = [0]
        for obj in objects:
            offsets.append(len(out))
            out.extend(obj)
        xref_pos = len(out)
        out.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode())
        for off in offsets[1:]:
            out.extend(f"{off:010d} 00000 n \n".encode())
        out.extend(f"trailer << /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode())
        return bytes(out)

    def _build_finance(
        branch: str = "1",
        date_range: str = "today",
        start: str | None = None,
        end: str | None = None,
        cash_day: str | None = None,
        payment: str = "all",
        status: str = "all",
        flavour: str = "all",
        q: str = "",
    ) -> dict:
        branches = store.list_branches()
        by_id = {b["id"]: b for b in branches}
        is_all = branch.strip().lower() == "all"
        if is_all:
            target_ids = [b["id"] for b in branches]
            selected: dict | str = "all"
        else:
            try:
                bid = int(branch)
            except ValueError:
                raise HTTPException(422, "Invalid branch identifier")
            if bid not in by_id:
                raise HTTPException(404, "Store branch not found")
            target_ids = [bid]
            selected = by_id[bid]

        now = store.clock()
        today_dt = datetime.fromtimestamp(now).replace(hour=0, minute=0, second=0, microsecond=0)
        today_str = today_dt.strftime("%Y-%m-%d")
        today0 = today_dt.timestamp()
        today1 = today0 + 86400

        dr = date_range.strip().lower()
        if dr == "yesterday":
            t0, t1 = today0 - 86400, today0
            pt0, pt1 = t0 - 86400, t0
            period_label = (today_dt - timedelta(days=1)).strftime("%d %b %Y")
            comp_label = "vs day before"
        elif dr == "7d":
            t0, t1 = today0 - 6 * 86400, today1
            pt0, pt1 = t0 - 7 * 86400, t0
            period_label = "Last 7 Days"
            comp_label = "vs prior 7 days"
        elif dr == "30d":
            t0, t1 = today0 - 29 * 86400, today1
            pt0, pt1 = t0 - 30 * 86400, t0
            period_label = "Last 30 Days"
            comp_label = "vs prior 30 days"
        elif dr == "month":
            m0_dt = today_dt.replace(day=1)
            prev_m_end = m0_dt
            prev_m_start = (m0_dt - timedelta(days=1)).replace(day=1)
            t0, t1 = m0_dt.timestamp(), today1
            pt0, pt1 = prev_m_start.timestamp(), prev_m_end.timestamp()
            period_label = today_dt.strftime("%B %Y")
            comp_label = "vs last month"
        elif dr == "custom" and start and end:
            try:
                d0 = datetime.strptime(start, "%Y-%m-%d")
                d1 = datetime.strptime(end, "%Y-%m-%d")
                if d1 < d0:
                    d0, d1 = d1, d0
                t0, t1 = d0.timestamp(), d1.timestamp() + 86400
                span = t1 - t0
                pt0, pt1 = t0 - span, t0
                period_label = f"{d0.strftime('%d %b %Y')} - {d1.strftime('%d %b %Y')}"
                comp_label = "vs previous period"
            except ValueError:
                raise HTTPException(422, "Invalid custom date range")
        else:
            dr = "today"
            t0, t1 = today0, today1
            pt0, pt1 = today0 - 86400, today0
            period_label = f"Today ({today_dt.strftime('%d %b %Y')})"
            comp_label = "vs yesterday"

        placeholders = ",".join("?" for _ in target_ids) if target_ids else "NULL"
        sql = f"""SELECT b.id, b.ts, b.bill_no, b.label, b.total, b.items, b.subtotal_p, b.tax_p, b.cgst_p, b.sgst_p,
                         b.round_p, b.payment, b.status, b.void_reason, b.tendered, b.change_due,
                         COALESCE(b.branch_id,1) branch_id, s.name staff
                  FROM bills b LEFT JOIN staff s ON s.id=b.staff_id
                  WHERE b.ts>=? AND b.ts<? AND COALESCE(b.branch_id,1) IN ({placeholders})
                  ORDER BY b.ts DESC, b.id DESC"""
        all_rows = store.q(sql, t0, t1, *target_ids) if target_ids else []

        pay_f = payment.strip().lower()
        st_f = status.strip().lower()
        fl_f = flavour.strip()
        q_f = q.strip().lower()

        active = [f for _, f in with_images(FLAVOURS, "flavour")]
        fl_meta = {f["id"]: f for f in active}
        fl_name_to_id = {f["name"].lower(): f["id"] for f in active}

        def matches_filters(r: dict, parsed: list[dict]) -> bool:
            if pay_f in ("cash", "upi", "card") and r["payment"].lower() != pay_f:
                return False
            if st_f in ("paid", "void") and r["status"].lower() != st_f:
                return False
            if fl_f and fl_f != "all":
                has_fl = any(fl_f in (it.get("flavours") or []) for it in parsed) or (fl_f in fl_meta and fl_meta[fl_f]["name"].lower() in r["label"].lower())
                if not has_fl:
                    return False
            if q_f and q_f not in r["bill_no"].lower() and q_f not in r["label"].lower() and q_f not in (r["staff"] or "").lower():
                return False
            return True

        filtered_bills = []
        paid_bills = []
        for r in all_rows:
            try:
                parsed = json.loads(r.get("items") or "[]")
            except Exception:
                parsed = []
            if not matches_filters(r, parsed):
                continue
            b_row = by_id.get(r["branch_id"])
            entry = {
                "id": r["id"],
                "ts": r["ts"],
                "bill_no": r["bill_no"],
                "label": r["label"],
                "items": parsed,
                "subtotal_p": r["subtotal_p"],
                "tax_p": r["tax_p"],
                "cgst_p": r["cgst_p"],
                "sgst_p": r["sgst_p"],
                "round_p": r["round_p"],
                "total": r["total"],
                "payment": r["payment"],
                "payment_status": "Paid" if r["status"] == "paid" else "Voided",
                "status": r["status"],
                "void_reason": r["void_reason"],
                "tendered": r["tendered"],
                "change_due": r["change_due"],
                "staff": r["staff"],
                "branch_id": r["branch_id"],
                "branch_code": b_row["code"] if b_row else "BR-01",
                "branch_name": b_row["name"] if b_row else "Branch 01",
            }
            filtered_bills.append(entry)
            if r["status"] == "paid":
                paid_bills.append(entry)

        total_revenue = sum(b["total"] for b in paid_bills)
        total_bills = len(paid_bills)
        avg_bill = round(total_revenue / total_bills) if total_bills else 0
        cash_collections = sum(b["total"] for b in paid_bills if b["payment"] == "cash")
        digital_collections = sum(b["total"] for b in paid_bills if b["payment"] in ("upi", "card"))

        # Previous period comparison (same payment/branch scope, paid bills only)
        prev_sql = f"SELECT COALESCE(SUM(total),0) t FROM bills WHERE status='paid' AND ts>=? AND ts<? AND COALESCE(branch_id,1) IN ({placeholders})"
        prev_params: list = [pt0, pt1, *target_ids]
        if pay_f in ("cash", "upi", "card"):
            prev_sql += " AND LOWER(payment)=?"
            prev_params.append(pay_f)
        prev_rev = store.q(prev_sql, *prev_params)[0]["t"] if (target_ids and st_f != "void") else 0
        rev_change_pct = round((total_revenue - prev_rev) / prev_rev * 100, 1) if prev_rev > 0 else None

        # Sales Trend
        single_day = (t1 - t0) <= 86400 + 60
        trend: list[dict] = []
        if single_day:
            buckets = {h: {"label": f"{(h % 12) or 12}{'a' if h < 12 else 'p'}", "sales": 0, "bills": 0} for h in range(9, 24)}
            for b in paid_bills:
                hr = datetime.fromtimestamp(b["ts"]).hour
                if hr in buckets:
                    buckets[hr]["sales"] += b["total"]
                    buckets[hr]["bills"] += 1
            trend = [buckets[h] for h in range(9, 24)]
        else:
            day_map: dict[str, dict] = {}
            cur = datetime.fromtimestamp(t0).replace(hour=0, minute=0, second=0, microsecond=0)
            end_dt = datetime.fromtimestamp(t1 - 1).replace(hour=0, minute=0, second=0, microsecond=0)
            while cur <= end_dt and len(day_map) < 62:
                ds = cur.strftime("%Y-%m-%d")
                day_map[ds] = {"date": ds, "label": cur.strftime("%d %b"), "sales": 0, "bills": 0}
                cur += timedelta(days=1)
            for b in paid_bills:
                ds = datetime.fromtimestamp(b["ts"]).strftime("%Y-%m-%d")
                if ds in day_map:
                    day_map[ds]["sales"] += b["total"]
                    day_map[ds]["bills"] += 1
            trend = list(day_map.values())

        # Payment Breakdown (only supported methods)
        pay_groups: dict[str, dict] = {m: {"method": m, "amount": 0, "count": 0, "pct": 0} for m in ("cash", "upi", "card")}
        for b in paid_bills:
            m = b["payment"].lower()
            if m in pay_groups:
                pay_groups[m]["amount"] += b["total"]
                pay_groups[m]["count"] += 1
        payment_breakdown = []
        for m in ("cash", "upi", "card"):
            g = pay_groups[m]
            g["pct"] = round(g["amount"] / total_revenue * 100, 1) if total_revenue > 0 else 0
            payment_breakdown.append(g)

        # Cash Drawer (for requested business date)
        c_day = cash_day or today_str
        try:
            datetime.strptime(c_day, "%Y-%m-%d")
        except ValueError:
            c_day = today_str
        cash_drawer = store.cash_drawer_detail(None if is_all else target_ids[0], c_day)

        # Tax Summary (strictly recorded bill tax amounts — no recalculation, no IGST)
        cfg_tax = settings.get()["tax"]
        taxable_p = sum(b["subtotal_p"] for b in paid_bills)
        tax_p = sum(b["tax_p"] for b in paid_bills)
        cgst_p = sum(b["cgst_p"] for b in paid_bills)
        sgst_p = sum(b["sgst_p"] for b in paid_bills)
        tax_by_branch = []
        for bid in target_ids:
            br = by_id[bid]
            br_bills = [b for b in paid_bills if b["branch_id"] == bid]
            tax_by_branch.append({
                "branch_id": bid,
                "branch_code": br["code"],
                "branch_name": br["name"],
                "bills": len(br_bills),
                "taxable_p": sum(b["subtotal_p"] for b in br_bills),
                "cgst_p": sum(b["cgst_p"] for b in br_bills),
                "sgst_p": sum(b["sgst_p"] for b in br_bills),
                "tax_p": sum(b["tax_p"] for b in br_bills),
            })
        tax_dates: dict[str, dict] = {}
        for b in paid_bills:
            ds = datetime.fromtimestamp(b["ts"]).strftime("%Y-%m-%d")
            cur_d = tax_dates.setdefault(ds, {"date": ds, "bills": 0, "taxable_p": 0, "tax_p": 0})
            cur_d["bills"] += 1
            cur_d["taxable_p"] += b["subtotal_p"]
            cur_d["tax_p"] += b["tax_p"]
        tax_summary = {
            "rate": cfg_tax["rate"],
            "cgst_rate": cfg_tax["rate"] / 2,
            "sgst_rate": cfg_tax["rate"] / 2,
            "inclusive": cfg_tax["inclusive"],
            "taxable_sales_p": taxable_p,
            "total_tax_p": tax_p,
            "cgst_p": cgst_p,
            "sgst_p": sgst_p,
            "by_branch": tax_by_branch,
            "by_date": sorted(tax_dates.values(), key=lambda x: x["date"], reverse=True),
        }

        # Product Performance (real bill items, distributed cleanly across multi-flavour scoops)
        prod_stats: dict[str, dict] = {
            f["id"]: {"id": f["id"], "name": f["name"], "image": f.get("image"), "qty": 0, "revenue": 0.0, "pct": 0.0}
            for f in active
        }
        total_prod_rev = 0.0
        for b in paid_bills:
            for it in b["items"]:
                line_qty = int(it.get("qty") or 1)
                line_rev = float(it.get("price") or 0) * line_qty
                fls = [fid for fid in (it.get("flavours") or []) if fid in prod_stats]
                if not fls:
                    lbl_low = (it.get("label") or "").lower()
                    fls = [fid for name_low, fid in fl_name_to_id.items() if name_low in lbl_low]
                if fls:
                    share = line_rev / len(fls)
                    for fid in fls:
                        prod_stats[fid]["qty"] += line_qty
                        prod_stats[fid]["revenue"] += share
                    total_prod_rev += line_rev
        for p in prod_stats.values():
            p["revenue"] = round(p["revenue"])
            p["pct"] = round((p["revenue"] / total_prod_rev * 100), 1) if total_prod_rev > 0 else 0.0
        all_prod = list(prod_stats.values())
        best_selling = [p for p in sorted(all_prod, key=lambda x: (-x["qty"], -x["revenue"], x["name"])) if p["qty"] > 0][:10]
        least_selling = sorted(all_prod, key=lambda x: (x["qty"], x["revenue"], x["name"]))[:10]

        # Branch Performance (across all branches cleanly for comparison when >1 branch exists)
        branch_perf = []
        if len(branches) > 1:
            all_b_rows = store.q("SELECT COALESCE(branch_id,1) bid, total, payment FROM bills WHERE status='paid' AND ts>=? AND ts<?", t0, t1)
            by_b_map: dict[int, list[dict]] = {b["id"]: [] for b in branches}
            for r in all_b_rows:
                if r["bid"] in by_b_map:
                    by_b_map[r["bid"]].append(r)
            for br in branches:
                rows_b = by_b_map[br["id"]]
                rev_b = sum(x["total"] for x in rows_b)
                cnt_b = len(rows_b)
                branch_perf.append({
                    "id": br["id"],
                    "code": br["code"],
                    "name": br["name"],
                    "revenue": rev_b,
                    "bills": cnt_b,
                    "avg_bill": round(rev_b / cnt_b) if cnt_b else 0,
                    "cash": sum(x["total"] for x in rows_b if x["payment"] == "cash"),
                    "digital": sum(x["total"] for x in rows_b if x["payment"] in ("upi", "card")),
                })

        return {
            "brand": settings.get()["brand"]["name"],
            "branches": branches,
            "selected": selected,
            "period_label": period_label,
            "comp_label": comp_label,
            "flavours": [{"id": f["id"], "name": f["name"]} for f in active],
            "summary": {
                "total_revenue": total_revenue,
                "total_bills": total_bills,
                "avg_bill": avg_bill,
                "cash_collections": cash_collections,
                "digital_collections": digital_collections,
                "prev_revenue": prev_rev,
                "revenue_change_pct": rev_change_pct,
            },
            "trend": trend,
            "payment_breakdown": payment_breakdown,
            "cash_drawer": cash_drawer,
            "tax_summary": tax_summary,
            "product_performance": {"best": best_selling, "least": least_selling},
            "branch_performance": branch_perf,
            "transactions": filtered_bills[:200],
        }

    @app.get("/api/owner/finance")
    async def owner_finance(
        branch: str = "1",
        date_range: str = "today",
        start: str | None = None,
        end: str | None = None,
        cash_day: str | None = None,
        payment: str = "all",
        status: str = "all",
        flavour: str = "all",
        q: str = "",
        _=Depends(owner),
    ):
        return _build_finance(branch, date_range, start, end, cash_day, payment, status, flavour, q)

    @app.post("/api/owner/finance/cash-movement", status_code=201)
    async def owner_add_cash_movement(b: CashMovementCreate, u=Depends(owner)):
        branches = {br["id"] for br in store.list_branches()}
        if b.branch_id not in branches:
            raise HTTPException(404, "Store branch not found")
        day_str = b.day or datetime.fromtimestamp(store.clock()).strftime("%Y-%m-%d")
        try:
            datetime.strptime(day_str, "%Y-%m-%d")
            mov = store.add_cash_movement(b.branch_id, day_str, b.kind, b.amount, b.note, u["id"])
        except ValueError as e:
            raise HTTPException(422, str(e))
        return mov

    REPORT_TITLES = {
        "daily": "Daily Sales Report",
        "weekly": "Weekly Sales Report",
        "monthly": "Monthly Sales Report",
        "custom": "Custom Date Range Report",
        "payment": "Payment Method Report",
        "tax": "Tax Summary Report",
        "branch": "Branch Performance Report",
    }

    @app.get("/api/owner/finance/export.csv")
    async def owner_finance_csv(
        branch: str = "1",
        date_range: str = "today",
        start: str | None = None,
        end: str | None = None,
        report: str = "daily",
        payment: str = "all",
        status: str = "all",
        flavour: str = "all",
        q: str = "",
        _=Depends(owner),
    ):
        d = _build_finance(branch, date_range, start, end, None, payment, status, flavour, q)
        sel = d["selected"]
        br_name = "All Branches" if sel == "all" else f"{sel['name']} ({sel['code']})"
        rep_title = REPORT_TITLES.get(report, "Financial Report")
        gen_ts = datetime.fromtimestamp(store.clock()).strftime("%d %b %Y, %I:%M %p")
        s = d["summary"]
        tax = d["tax_summary"]

        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["Business Name", d["brand"]])
        w.writerow(["Report Title", rep_title])
        w.writerow(["Selected Branch", br_name])
        w.writerow(["Date Range", d["period_label"]])
        w.writerow(["Generated On", gen_ts])
        w.writerow([])
        w.writerow(["Financial Summary"])
        w.writerow(["Total Revenue (INR)", s["total_revenue"]])
        w.writerow(["Total Completed Bills", s["total_bills"]])
        w.writerow(["Average Bill Value (INR)", s["avg_bill"]])
        w.writerow(["Cash Collections (INR)", s["cash_collections"]])
        w.writerow(["Digital Collections (INR)", s["digital_collections"]])
        w.writerow([])
        w.writerow(["Payment Breakdown", "Amount (INR)", "Transactions", "Share (%)"])
        for p in d["payment_breakdown"]:
            w.writerow([p["method"].upper(), p["amount"], p["count"], p["pct"]])
        w.writerow([])
        w.writerow(["Tax Summary", "Amount (INR)"])
        w.writerow(["Taxable Sales", f"{tax['taxable_sales_p'] / 100:.2f}"])
        w.writerow([f"CGST ({tax['cgst_rate']:g}%)", f"{tax['cgst_p'] / 100:.2f}"])
        w.writerow([f"SGST ({tax['sgst_rate']:g}%)", f"{tax['sgst_p'] / 100:.2f}"])
        w.writerow(["Total Tax Collected", f"{tax['total_tax_p'] / 100:.2f}"])
        if d["branch_performance"]:
            w.writerow([])
            w.writerow(["Branch Performance", "Code", "Revenue (INR)", "Bills", "Avg Bill (INR)", "Cash (INR)", "Digital (INR)"])
            for bp in d["branch_performance"]:
                w.writerow([bp["name"], bp["code"], bp["revenue"], bp["bills"], bp["avg_bill"], bp["cash"], bp["digital"]])
        w.writerow([])
        w.writerow(["Transactions", "Bill ID", "Date & Time", "Branch", "Payment", "Subtotal (INR)", "Tax (INR)", "Total (INR)", "Status"])
        for t in d["transactions"]:
            dt_txt = datetime.fromtimestamp(t["ts"]).strftime("%Y-%m-%d %H:%M")
            w.writerow(["", t["bill_no"], dt_txt, t["branch_code"], t["payment"].upper(), f"{t['subtotal_p'] / 100:.2f}", f"{t['tax_p'] / 100:.2f}", t["total"], t["payment_status"]])

        content = "\ufeff" + buf.getvalue()
        return Response(content, media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="boomerang-{report}-report.csv"'})

    @app.get("/api/owner/finance/export.pdf")
    async def owner_finance_pdf(
        branch: str = "1",
        date_range: str = "today",
        start: str | None = None,
        end: str | None = None,
        report: str = "daily",
        payment: str = "all",
        status: str = "all",
        flavour: str = "all",
        q: str = "",
        _=Depends(owner),
    ):
        d = _build_finance(branch, date_range, start, end, None, payment, status, flavour, q)
        sel = d["selected"]
        br_name = "All Branches" if sel == "all" else f"{sel['name']} ({sel['code']})"
        rep_title = REPORT_TITLES.get(report, "Financial Report")
        gen_ts = datetime.fromtimestamp(store.clock()).strftime("%d %b %Y, %I:%M %p")
        s = d["summary"]
        tax = d["tax_summary"]
        cd = d["cash_drawer"]
        open_txt = "Not recorded" if cd["opening_cash"] is None else f"Rs. {cd['opening_cash']:,}"

        lines = [
            f"Business: {d['brand']}",
            f"Branch:   {br_name}",
            f"Period:   {d['period_label']}",
            f"Generated:{gen_ts}",
            "",
            "## Revenue & Bill Summary",
            f"Total Revenue:         Rs. {s['total_revenue']:,}",
            f"Total Completed Bills: {s['total_bills']}",
            f"Average Bill Value:    Rs. {s['avg_bill']:,}",
            f"Cash Collections:      Rs. {s['cash_collections']:,}",
            f"Digital Collections:   Rs. {s['digital_collections']:,}",
            "",
            "## Payment Breakdown",
        ]
        for p in d["payment_breakdown"]:
            lines.append(f"{p['method'].upper():<8}  Rs. {p['amount']:>8,}   ({p['count']} bills, {p['pct']}%)")
        lines += [
            "",
            "## Tax Summary",
            f"Taxable Sales:         Rs. {tax['taxable_sales_p'] / 100:,.2f}",
            f"CGST ({tax['cgst_rate']:g}%):            Rs. {tax['cgst_p'] / 100:,.2f}",
            f"SGST ({tax['sgst_rate']:g}%):            Rs. {tax['sgst_p'] / 100:,.2f}",
            f"Total Tax Collected:   Rs. {tax['total_tax_p'] / 100:,.2f}",
            "",
            f"## Cash Drawer ({cd['day']})",
            f"Opening Cash:          {open_txt}",
            f"Cash Sales:            Rs. {cd['cash_sales']:,}",
            f"Cash Refunds:          Rs. {cd['cash_refunds']:,}",
            f"Cash Expenses:         Rs. {cd['cash_expenses']:,}",
            f"Expected Closing:      Rs. {cd['expected_closing']:,}",
        ]
        if d["branch_performance"]:
            lines += ["", "## Branch Performance"]
            for bp in d["branch_performance"]:
                lines.append(f"{bp['code']} {bp['name']}: Rs. {bp['revenue']:,} ({bp['bills']} bills, Avg Rs. {bp['avg_bill']:,})")

        pdf_bytes = _render_simple_pdf(f"{d['brand']} - {rep_title}", lines)
        return Response(pdf_bytes, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="boomerang-{report}-report.pdf"'})

    @app.get("/api/owner/today")
    async def today(_=Depends(owner)):
        return {"report": reports.today(), "text": reports.text(reports.today()), "allergen_unverified": sum(not r["verified"] for r in allergen_status())}

    @app.get("/api/owner/insights")
    async def owner_insights(_=Depends(owner)):
        return insightsmod.build(store)

    @app.post("/api/owner/send-summary")
    async def send_summary(_=Depends(owner)):
        if not any(notify.configured().values()):
            raise HTTPException(409, "Set up WhatsApp, Telegram or email first")
        if not reports.send_now():
            raise HTTPException(409, "No channel has an owner address yet")
        return {"ok": True}

    @app.get("/api/settings")
    async def get_settings(_=Depends(owner)):
        return {**settings.public(), "owner_channels": notify.configured(), "voices": VOICES, "outbox": notify.status()}

    @app.put("/api/settings")
    async def put_settings(body: dict, _=Depends(owner)):
        secrets = body.pop("secrets", {}) or {}
        try:
            if "camera" in body and body["camera"].get("source") == "rtsp":
                cctv.valid_url(secrets.get("rtsp_url") or settings.secret("rtsp_url") or "")
            if secrets.get("rtsp_url"):
                cctv.valid_url(secrets["rtsp_url"])
            for k in ("whatsapp", "owner"):
                if k in body and "whatsapp" in body[k] and body[k]["whatsapp"]:
                    body[k]["whatsapp"] = billing.normalize_phone(body[k]["whatsapp"], settings.get()["whatsapp"]["country_code"]) or ""
            settings.update(body)
        except (ValueError, KeyError, TypeError) as e:
            raise HTTPException(422, str(e) if isinstance(e, ValueError) else "Some of those settings are not valid")
        settings.set_secrets(secrets)
        return {**settings.public(), "owner_channels": notify.configured(), "voices": VOICES, "outbox": notify.status()}

    @app.post("/api/settings/test")
    async def test_channel(t: Test, _=Depends(owner)):
        if not notify.configured()[t.channel]:
            raise HTTPException(409, "Finish this channel's setup first")
        name = settings.get()["brand"]["name"]
        used = notify.to_owner("test", f"✅ {name}: this is a test message. Alerts and reports will arrive here.", [t.channel], subject=f"{name}: test message",
                               template=settings.get()["whatsapp"]["alert_template"] or None, params=["Test message", "now", "Alerts will arrive here"])
        if not used:
            raise HTTPException(409, "Add the owner's address for this channel first")
        await notify.pump()
        row = store.q("SELECT status,error FROM outbox WHERE channel=? AND kind='test' ORDER BY id DESC LIMIT 1", t.channel)[0]
        return {"status": row["status"], "error": row["error"]}

    @app.post("/api/outbox/retry")
    async def retry(_=Depends(owner)):
        return {"requeued": notify.retry_failed()}

    @app.get("/api/team")
    async def team(_=Depends(owner)):
        return store.q("SELECT id,name,role,active FROM staff WHERE active=1 ORDER BY role DESC, name")

    @app.post("/api/team", status_code=201)
    async def team_add(b: NewStaff, _=Depends(owner)):
        try:
            sid = authn.add_staff(b.name, b.pin, b.role)
            store.publish("changed")
            return {"id": sid}
        except ValueError as e:
            raise HTTPException(422, str(e))

    @app.post("/api/team/{sid}/pin")
    async def team_pin(sid: int, b: Pin, _=Depends(owner)):
        try:
            authn.set_pin(sid, b.pin)
        except ValueError as e:
            raise HTTPException(422, str(e))
        return {"ok": True}

    @app.delete("/api/team/{sid}")
    async def team_remove(sid: int, _=Depends(owner)):
        try:
            authn.deactivate(sid)
            store.publish("changed")
        except ValueError as e:
            raise HTTPException(409, str(e))
        return {"ok": True}

    # --- pitch demo (only when SCOOPOS_DEMO=1) ---
    if demo_runner:
        @app.post("/api/demo/run")
        async def demo_run():
            return {"started": demo_runner.start([1, 2, 3, 4, 5, 6])}

        @app.post("/api/demo/step/{n}")
        async def demo_step(n: int):
            if not 1 <= n <= 6:
                raise HTTPException(404, "Steps are 1 to 6")
            return {"started": demo_runner.start([n])}

        @app.post("/api/demo/reset")
        async def demo_reset():
            await demo_runner.reset()
            publish("voice_reset")
            return {"ok": True}

        @app.post("/api/demo/door")
        async def demo_door(d: dict):
            if not d.get("open"):
                if demo_runner.busy:
                    raise HTTPException(409, "Wait for the current step to finish")
                demo_runner.close_door()
            return {"ok": True}

    @app.websocket("/ws")
    async def ws(sock: WebSocket):
        if not local_origin(sock.headers.get("origin")) or not authn.who(sock.cookies.get(authmod.COOKIE)):
            await sock.close(1008)
            return
        await sock.accept()
        q: asyncio.Queue = asyncio.Queue(200)
        bus.queues.add(q)

        async def send():
            while True:
                await sock.send_json(await q.get())

        sender = asyncio.create_task(send())
        try:
            while True:
                await sock.receive_text()
        except WebSocketDisconnect:
            pass
        finally:
            bus.queues.discard(q)
            sender.cancel()

    dist = ROOT / "web" / "dist"
    if dist.exists():
        for sub in ("assets", "mediapipe"):
            if (dist / sub).exists():
                app.mount(f"/{sub}", StaticFiles(directory=dist / sub), name=sub)
        for sub in ("ort", "vad"):  # large speech files live outside the build
            (ROOT / "assets" / sub).mkdir(parents=True, exist_ok=True)
            app.mount(f"/{sub}", StaticFiles(directory=ROOT / "assets" / sub), name=f"speech-{sub}")

        @app.get("/{path:path}")
        async def spa(path: str):
            if path.startswith("api/"):
                raise HTTPException(404)
            file = (dist / path).resolve()
            if path and file.is_file() and dist.resolve() in file.parents:
                return FileResponse(file)
            return FileResponse(dist / "index.html", headers={"Cache-Control": "no-cache"})

    return app


def backup(store: Store, data: Path, keep=72):
    """An hourly copy of the whole database, checked after writing, plus the menu photos. The newest 72 are kept (three days)."""
    folder = data / "backups"
    folder.mkdir(exist_ok=True)
    stamp = datetime.fromtimestamp(store.clock()).strftime("%Y%m%d-%H")
    dest = folder / f"scoopos-{stamp}.db"
    if dest.exists():
        return
    tmp = folder / f"scoopos-{stamp}.partial"
    tmp.unlink(missing_ok=True)
    out = sqlite3.connect(tmp)
    with out:
        store.db.backup(out)
    ok = out.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    out.close()
    if not ok:   # a damaged copy is never kept as if it were good
        tmp.unlink(missing_ok=True)
        raise RuntimeError("Backup failed its integrity check")
    tmp.rename(dest)
    photos = data / "menu_images"
    if photos.exists():
        import shutil
        shutil.copytree(photos, folder / "menu_images-latest", dirs_exist_ok=True)
    for old in sorted(folder.glob("scoopos-*.db"))[:-keep]:
        old.unlink(missing_ok=True)
