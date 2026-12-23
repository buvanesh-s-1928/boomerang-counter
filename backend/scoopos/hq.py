"""Head office for many branches: company > region > district > branch.

Each branch keeps running on its own computer, even with no internet. Every few minutes it sends HQ a small daily summary
(sales, SOP score, cash, routines, staff totals). Nothing else leaves the shop: no video, no audio, no customer phone numbers.
HQ keeps those summaries in its own database and works out leaderboards, growth and comparisons from them.

Run HQ with:  python -m uvicorn scoopos.hq:create_hq_app --factory
"""
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import time
from datetime import datetime, timedelta
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .auth import hash_pin as hash_secret, check_pin as check_secret

ROOT = Path(__file__).resolve().parents[2]
COOKIE = "scoopos_hq"
SESSION_S = 12 * 3600
DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
SCHEMA = """
CREATE TABLE IF NOT EXISTS regions(id INTEGER PRIMARY KEY, name TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS districts(id INTEGER PRIMARY KEY, name TEXT, region_id INT, UNIQUE(name, region_id));
CREATE TABLE IF NOT EXISTS branches(id INTEGER PRIMARY KEY, name TEXT UNIQUE, city TEXT, district_id INT, key_hash TEXT, active INT DEFAULT 1, created REAL, last_seen REAL);
CREATE TABLE IF NOT EXISTS snaps(branch_id INT, day TEXT, data TEXT, received REAL, PRIMARY KEY(branch_id, day));
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT UNIQUE, role TEXT, scope_id INT, pw_hash TEXT, active INT DEFAULT 1);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INT, expires REAL);
"""
ROLES = ("owner", "region", "district", "branch")
# What goes into the Boomerang Score. Shown on screen so managers know what they are being measured on.
WEIGHTS = {"sop": 35, "cash": 20, "routines": 15, "growth": 15, "control": 15}
METRICS = {"score": "Boomerang Score", "sales": "Sales", "per_day": "Sales per day", "avg": "Average bill", "sop": "SOP score", "growth": "Growth",
           "upsell": "Add-on rate", "cash": "Cash accuracy", "routines": "Routines done", "void_rate": "Void rate (lower is better)"}
LOWER_IS_BETTER = {"void_rate"}


class Setup(BaseModel):
    name: str = Field(min_length=2, max_length=40)
    password: str = Field(min_length=8, max_length=100)


class Login(BaseModel):
    name: str
    password: str


class NewNode(BaseModel):
    kind: str = Field(pattern="^(region|district|branch)$")
    name: str = Field(min_length=2, max_length=60)
    parent_id: int | None = None
    city: str = Field("", max_length=60)


class NewUser(BaseModel):
    name: str = Field(min_length=2, max_length=40)
    password: str = Field(min_length=8, max_length=100)
    role: str = Field(pattern="^(owner|region|district|branch)$")
    scope_id: int | None = None


def _num(v, default=0.0) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def clean_snapshot(raw: dict) -> dict:
    """Branches are trusted to be ours but not to be tidy: keep only known numeric fields, bounded, so one bad branch cannot break HQ."""
    day = raw.get("day")
    if not isinstance(day, str) or not DAY.match(day):
        raise ValueError("Bad day")
    out = {"day": day}
    for k in ("sales", "bills", "avg", "voids", "void_amount", "orders", "alerts", "critical", "at_risk", "routines_done", "routines_total", "addon_orders"):
        out[k] = max(0.0, min(_num(raw.get(k)), 1e9))
    for k in ("sop", "upsell"):
        v = raw.get(k)
        out[k] = None if v is None else max(0.0, min(_num(v), 100.0))
    c = raw.get("cash") or {}
    out["cash"] = {"counted": int(min(_num(c.get("counted")), 1)), "diff": _num(c.get("diff")), "off": bool(c.get("off")), "missing": bool(c.get("missing"))}
    out["checkpoints"] = [{"key": str(x.get("key", ""))[:30], "name": str(x.get("name", ""))[:40], "score": None if x.get("score") is None else max(0.0, min(_num(x["score"]), 100.0))}
                          for x in (raw.get("checkpoints") or [])[:12] if isinstance(x, dict)]
    out["hours"] = {str(int(h)): max(0.0, min(_num(v), 1e8)) for h, v in (raw.get("hours") or {}).items() if str(h).isdigit() and 0 <= int(h) <= 23}
    out["top"] = [{"name": str(t.get("name", ""))[:40], "count": int(min(_num(t.get("count")), 1e6))} for t in (raw.get("top") or [])[:5] if isinstance(t, dict)]
    out["staff"] = [{"name": str(s.get("name", ""))[:40], "bills": int(min(_num(s.get("bills")), 1e6)), "sales": max(0.0, min(_num(s.get("sales")), 1e9)),
                     "script": None if s.get("script") is None else max(0.0, min(_num(s["script"]), 100.0))} for s in (raw.get("staff") or [])[:40] if isinstance(s, dict)]
    return out


def _avg(xs):
    xs = [x for x in xs if x is not None]
    return sum(xs) / len(xs) if xs else None


def aggregate(days: list[dict], prev_sales: float | None) -> dict:
    """One branch over a period: the numbers a manager reads, and the Boomerang Score built from them."""
    sales, bills = sum(d["sales"] for d in days), sum(d["bills"] for d in days)
    void_amt = sum(d["void_amount"] for d in days)
    counted = [d for d in days if d["cash"]["counted"]]
    rt, rd = sum(d["routines_total"] for d in days), sum(d["routines_done"] for d in days)
    orders, addon = sum(d["orders"] for d in days), sum(d.get("addon_orders", 0) for d in days)
    # bills-weighted, so a busy day counts more than a quiet one
    sop = None
    w = [(d["sop"], max(d["bills"], 1)) for d in days if d["sop"] is not None]
    if w:
        sop = sum(s * b for s, b in w) / sum(b for _, b in w)
    growth = None if not prev_sales else round((sales - prev_sales) / prev_sales * 100, 1)
    cash = None if not counted else round(sum(1 for d in counted if not d["cash"]["off"]) / len(counted) * 100)
    n = len(days)
    out = {"days": n, "sales": round(sales), "bills": int(bills), "avg": round(sales / bills) if bills else 0, "per_day": round(sales / n) if n else 0,
           "sop": None if sop is None else round(sop, 1), "growth": growth, "cash": cash, "routines": round(rd / rt * 100) if rt else None,
           "upsell": round(addon / orders * 100) if orders else _avg([d["upsell"] for d in days]), "void_rate": round(void_amt / (sales + void_amt) * 100, 1) if sales + void_amt else 0.0,
           "alerts": int(sum(d["alerts"] for d in days)), "critical": int(sum(d["critical"] for d in days)),
           "missing_cash": sum(1 for d in days if d["cash"]["missing"])}
    out["score"] = boomerang_score(out)
    return out


def boomerang_score(a: dict) -> int | None:
    """0 to 100. A missing measure counts as neutral (50), never as perfect, so a branch cannot score well by not reporting."""
    if not a["days"]:
        return None
    g = 50 if a["growth"] is None else max(0, min(100, 50 + a["growth"] * 2.5))
    control = max(0, min(100, 100 - a["void_rate"] * 8 - a["critical"] * 6 - a["missing_cash"] * 8))
    parts = {"sop": 50 if a["sop"] is None else a["sop"], "cash": 50 if a["cash"] is None else a["cash"],
             "routines": 50 if a["routines"] is None else a["routines"], "growth": g, "control": control}
    return round(sum(parts[k] * w for k, w in WEIGHTS.items()) / sum(WEIGHTS.values()))


def create_hq_app(data_dir=None, clock=None, background=False) -> FastAPI:
    data = Path(data_dir or ROOT / "data-hq")
    data.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(data / "hq.db", isolation_level=None, check_same_thread=False)
    db.row_factory = sqlite3.Row
    db.executescript("PRAGMA journal_mode=WAL;" + SCHEMA)
    now = clock or time.time
    fails: dict[str, list[float]] = {}

    def q(sql, *a):
        return [dict(r) for r in db.execute(sql, a)]

    def ins(sql, *a) -> int:
        return db.execute(sql, a).lastrowid

    app = FastAPI(title="Boomerang HQ", docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def headers(request: Request, call_next):
        if request.method in ("POST", "PUT", "DELETE") and request.cookies.get(COOKIE):   # a signed-in browser must be on our own page
            origin = request.headers.get("origin")
            if origin and origin.split("://", 1)[-1] != request.headers.get("host"):
                return Response("Wrong origin", status_code=403)
        resp = await call_next(request)
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["X-Frame-Options"] = "DENY"
        return resp

    # ---- who is asking ----
    def user(request: Request):
        tok = request.cookies.get(COOKIE)
        if not tok:
            return None
        r = q("""SELECT u.id, u.name, u.role, u.scope_id FROM sessions s JOIN users u ON u.id=s.user_id
                 WHERE s.token=? AND s.expires>? AND u.active=1""", hashlib.sha256(tok.encode()).hexdigest(), now())
        return r[0] if r else None

    def signed_in(u=Depends(user)):
        if not u:
            raise HTTPException(401, "Please sign in")
        return u

    def boss(u=Depends(signed_in)):
        if u["role"] != "owner":
            raise HTTPException(403, "Only the owner can do this")
        return u

    def allowed_branches(u) -> set[int]:
        """Which branches this person may see: everything, a region, a district or one branch."""
        rows = q("SELECT b.id, b.district_id, d.region_id FROM branches b JOIN districts d ON d.id=b.district_id WHERE b.active=1")
        if u["role"] == "owner":
            return {r["id"] for r in rows}
        key = {"region": "region_id", "district": "district_id", "branch": "id"}[u["role"]]
        return {r["id"] for r in rows if r[key] == u["scope_id"]}

    def tree():
        regions, districts, branches = q("SELECT * FROM regions ORDER BY name"), q("SELECT * FROM districts ORDER BY name"), q("SELECT id,name,city,district_id,active,last_seen FROM branches ORDER BY name")
        return {"regions": regions, "districts": districts, "branches": branches}

    # ---- sign-in ----
    @app.get("/api/hq/me")
    async def me(u=Depends(user)):
        return {"user": u, "setup_needed": not q("SELECT 1 FROM users WHERE role='owner' LIMIT 1")}

    @app.post("/api/hq/setup", status_code=201)
    async def setup(b: Setup):
        if q("SELECT 1 FROM users WHERE role='owner' LIMIT 1"):
            raise HTTPException(409, "HQ is already set up")
        ins("INSERT INTO users(name,role,pw_hash) VALUES(?,?,?)", b.name.strip(), "owner", hash_secret(b.password))
        return {"ok": True}

    @app.post("/api/hq/login")
    async def login(b: Login, request: Request, response: Response):
        client = request.client.host if request.client else "?"
        recent = [t for t in fails.get(client, []) if now() - t < 300]
        fails[client] = recent
        if len(recent) >= 5:
            raise HTTPException(429, "Too many wrong passwords. Wait five minutes.")
        r = q("SELECT * FROM users WHERE lower(name)=lower(?) AND active=1", b.name.strip())
        if not r or not check_secret(b.password, r[0]["pw_hash"]):
            recent.append(now())
            raise HTTPException(401, "That name or password is not right")
        fails.pop(client, None)
        tok = secrets.token_urlsafe(32)
        ins("INSERT INTO sessions VALUES(?,?,?)", hashlib.sha256(tok.encode()).hexdigest(), r[0]["id"], now() + SESSION_S)
        response.set_cookie(COOKIE, tok, httponly=True, samesite="strict", max_age=SESSION_S)
        return {"id": r[0]["id"], "name": r[0]["name"], "role": r[0]["role"]}

    @app.post("/api/hq/logout")
    async def logout(request: Request, response: Response):
        tok = request.cookies.get(COOKIE)
        if tok:
            ins("DELETE FROM sessions WHERE token=?", hashlib.sha256(tok.encode()).hexdigest())
        response.delete_cookie(COOKIE)
        return {"ok": True}

    # ---- the hierarchy ----
    @app.get("/api/hq/tree")
    async def get_tree(u=Depends(signed_in)):
        t, ok = tree(), allowed_branches(u)
        t["branches"] = [b for b in t["branches"] if b["id"] in ok]
        keep_d = {b["district_id"] for b in t["branches"]}
        t["districts"] = [d for d in t["districts"] if d["id"] in keep_d]
        keep_r = {d["region_id"] for d in t["districts"]}
        t["regions"] = [r for r in t["regions"] if r["id"] in keep_r]
        return t

    @app.post("/api/hq/tree", status_code=201)
    async def add_node(b: NewNode, _=Depends(boss)):
        try:
            if b.kind == "region":
                return {"id": ins("INSERT INTO regions(name) VALUES(?)", b.name.strip())}
            if b.kind == "district":
                if not b.parent_id or not q("SELECT 1 FROM regions WHERE id=?", b.parent_id):
                    raise HTTPException(422, "Pick the region this district belongs to")
                return {"id": ins("INSERT INTO districts(name,region_id) VALUES(?,?)", b.name.strip(), b.parent_id)}
            if not b.parent_id or not q("SELECT 1 FROM districts WHERE id=?", b.parent_id):
                raise HTTPException(422, "Pick the district this branch belongs to")
            key = secrets.token_urlsafe(32)   # shown once; HQ keeps only a hash
            bid = ins("INSERT INTO branches(name,city,district_id,key_hash,created) VALUES(?,?,?,?,?)", b.name.strip(), b.city.strip(), b.parent_id, hashlib.sha256(key.encode()).hexdigest(), now())
            return {"id": bid, "branch_key": f"{bid}.{key}"}
        except sqlite3.IntegrityError:
            raise HTTPException(409, "That name is already used")

    @app.post("/api/hq/branches/{bid}/key")
    async def new_key(bid: int, _=Depends(boss)):
        if not q("SELECT 1 FROM branches WHERE id=?", bid):
            raise HTTPException(404, "No such branch")
        key = secrets.token_urlsafe(32)
        ins("UPDATE branches SET key_hash=? WHERE id=?", hashlib.sha256(key.encode()).hexdigest(), bid)
        return {"branch_key": f"{bid}.{key}"}

    @app.post("/api/hq/branches/{bid}/active")
    async def set_active(bid: int, b: dict, _=Depends(boss)):
        ins("UPDATE branches SET active=? WHERE id=?", int(bool(b.get("active"))), bid)
        return {"ok": True}

    @app.get("/api/hq/users")
    async def list_users(_=Depends(boss)):
        return q("SELECT id,name,role,scope_id,active FROM users ORDER BY role,name")

    @app.post("/api/hq/users", status_code=201)
    async def add_user(b: NewUser, _=Depends(boss)):
        table = {"region": "regions", "district": "districts", "branch": "branches"}.get(b.role)
        if table and (b.scope_id is None or not q(f"SELECT 1 FROM {table} WHERE id=?", b.scope_id)):
            raise HTTPException(422, f"Choose the {b.role} this person manages")
        try:
            return {"id": ins("INSERT INTO users(name,role,scope_id,pw_hash) VALUES(?,?,?,?)", b.name.strip(), b.role, None if b.role == "owner" else b.scope_id, hash_secret(b.password))}
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Someone with that name already exists")

    @app.delete("/api/hq/users/{uid}")
    async def remove_user(uid: int, u=Depends(boss)):
        if uid == u["id"]:
            raise HTTPException(409, "You cannot remove yourself")
        ins("UPDATE users SET active=0 WHERE id=?", uid)
        ins("DELETE FROM sessions WHERE user_id=?", uid)
        return {"ok": True}

    # ---- what branches send ----
    @app.post("/api/ingest")
    async def ingest(request: Request):
        """A branch sends its last few days. Same day again replaces the old copy, so retries are safe."""
        auth = request.headers.get("authorization", "")
        bid, _, secret = auth.removeprefix("Bearer ").partition(".")
        row = q("SELECT * FROM branches WHERE id=? AND active=1", int(bid)) if bid.isdigit() else []
        if not row or not secret or not hmac.compare_digest(hashlib.sha256(secret.encode()).hexdigest(), row[0]["key_hash"]):
            raise HTTPException(401, "Branch key not accepted")
        raw = await request.body()
        if len(raw) > 200_000:
            raise HTTPException(413, "Too much data")
        try:
            days = [clean_snapshot(d) for d in json.loads(raw)["days"][:7]]
        except (ValueError, KeyError, TypeError):
            raise HTTPException(422, "Unreadable summary")
        today = datetime.fromtimestamp(now()).strftime("%Y-%m-%d")
        for d in days:
            if d["day"] > today:
                raise HTTPException(422, "A day in the future")
            ins("INSERT INTO snaps VALUES(?,?,?,?) ON CONFLICT(branch_id,day) DO UPDATE SET data=excluded.data, received=excluded.received", row[0]["id"], d["day"], json.dumps(d), now())
        ins("UPDATE branches SET last_seen=? WHERE id=?", now(), row[0]["id"])
        return {"ok": True, "days": len(days)}

    # ---- reading the numbers ----
    def period(p: str, start: str | None = None, end: str | None = None):
        """Returns (from_day, to_day, previous_from, previous_to), inclusive. 'today' means today so far."""
        t = datetime.fromtimestamp(now()).date()
        if p == "custom":
            if not (start and end and DAY.match(start) and DAY.match(end)) or start > end:
                raise HTTPException(422, "Pick a start and end date")
            a, b = datetime.strptime(start, "%Y-%m-%d").date(), datetime.strptime(end, "%Y-%m-%d").date()
        else:
            a, b = {"today": (t, t), "yesterday": (t - timedelta(1), t - timedelta(1)), "7d": (t - timedelta(6), t), "30d": (t - timedelta(29), t), "mtd": (t.replace(day=1), t)}.get(p, (None, None))
            if a is None:
                raise HTTPException(422, "Unknown period")
        n = (b - a).days + 1
        pa, pb = a - timedelta(n), a - timedelta(1)
        f = lambda d: d.strftime("%Y-%m-%d")
        return f(a), f(b), f(pa), f(pb)

    def load(ids: set[int], a: str, b: str) -> dict[int, list[dict]]:
        out: dict[int, list[dict]] = {i: [] for i in ids}
        for r in q("SELECT branch_id, data FROM snaps WHERE day>=? AND day<=? ORDER BY day", a, b):
            if r["branch_id"] in out:
                out[r["branch_id"]].append(json.loads(r["data"]))
        return out

    def names():
        return {b["id"]: b for b in q("SELECT b.id, b.name, b.city, b.district_id, d.name district, d.region_id, r.name region FROM branches b JOIN districts d ON d.id=b.district_id JOIN regions r ON r.id=d.region_id")}

    def scoped(u, region: int | None, district: int | None) -> set[int]:
        ids, meta = allowed_branches(u), names()
        if region:
            ids = {i for i in ids if meta[i]["region_id"] == region}
        if district:
            ids = {i for i in ids if meta[i]["district_id"] == district}
        return ids

    def board_rows(ids: set[int], p: str, start=None, end=None):
        a, b, pa, pb = period(p, start, end)
        cur, prev, meta = load(ids, a, b), load(ids, pa, pb), names()
        rows = []
        for i in ids:
            prev_sales = sum(d["sales"] for d in prev[i]) or None
            agg = aggregate(cur[i], prev_sales)
            before = aggregate(prev[i], None) if prev[i] else None
            rows.append({"id": i, "name": meta[i]["name"], "city": meta[i]["city"], "district": meta[i]["district"], "region": meta[i]["region"], **agg, "prev_score": before["score"] if before else None,
                         "prev_sales": round(prev_sales or 0)})
        return rows, (a, b, pa, pb)

    def rank(rows, metric):
        have = [r for r in rows if r.get(metric) is not None and r["days"]]
        have.sort(key=lambda r: r[metric], reverse=metric not in LOWER_IS_BETTER)
        for n, r in enumerate(have, 1):
            r["rank"] = n
        for r in rows:
            r.setdefault("rank", None)
        return have + [r for r in rows if r["rank"] is None]

    @app.get("/api/hq/board")
    async def board(period_: str = Query("7d", alias="period"), metric: str = "score", region: int | None = None, district: int | None = None, start: str | None = None, end: str | None = None, u=Depends(signed_in)):
        if metric not in METRICS:
            raise HTTPException(422, "Unknown measure")
        ids = scoped(u, region, district)
        rows, (a, b, pa, pb) = board_rows(ids, period_, start, end)
        prev_rank = {}   # where each branch stood on the Boomerang Score in the period before, so the screen can show moved up or down
        if metric == "score":
            ordered = sorted((r for r in rows if r["prev_score"] is not None), key=lambda r: -r["prev_score"])
            prev_rank = {r["id"]: n for n, r in enumerate(ordered, 1)}
        ranked = rank(rows, metric)
        for r in ranked:
            r["moved"] = None if not prev_rank.get(r["id"]) or not r["rank"] else prev_rank[r["id"]] - r["rank"]
        have = [r for r in ranked if r["rank"]]
        avg = {k: (round(_avg([r[k] for r in have if r[k] is not None]) or 0, 1) if have else None) for k in METRICS}
        return {"from": a, "to": b, "prev_from": pa, "prev_to": pb, "metric": metric, "metrics": METRICS, "lower_is_better": sorted(LOWER_IS_BETTER), "weights": WEIGHTS, "rows": ranked, "average": avg,
                "totals": {"sales": sum(r["sales"] for r in rows), "bills": sum(r["bills"] for r in rows), "prev_sales": sum(r["prev_sales"] for r in rows), "branches": len(rows)}}

    @app.get("/api/hq/groups")
    async def groups(period_: str = Query("7d", alias="period"), by: str = "district", start: str | None = None, end: str | None = None, u=Depends(signed_in)):
        """Districts or regions compared with each other: the same measures, added up across their branches."""
        if by not in ("district", "region"):
            raise HTTPException(422, "Group by district or region")
        ids, meta = allowed_branches(u), names()
        a, b, pa, pb = period(period_, start, end)
        cur, prev = load(ids, a, b), load(ids, pa, pb)
        key = lambda i: (meta[i]["district_id"], meta[i]["district"]) if by == "district" else (meta[i]["region_id"], meta[i]["region"])
        buckets: dict = {}
        for i in ids:
            buckets.setdefault(key(i), []).append(i)
        rows = []
        for (gid, name), members in buckets.items():
            days = [d for i in members for d in cur[i]]
            prev_sales = sum(d["sales"] for i in members for d in prev[i]) or None
            agg = aggregate(days, prev_sales)
            agg["days"] = len({d["day"] for d in days})   # calendar days, not branch-days, so per-day sales is the group's daily total
            agg["per_day"] = round(agg["sales"] / agg["days"]) if agg["days"] else 0
            rows.append({"id": gid, "name": name, "branches": len(members), **agg})
        return {"by": by, "from": a, "to": b, "rows": sorted(rows, key=lambda r: -(r["score"] or -1))}

    @app.get("/api/hq/compare")
    async def compare(branches: str, period_: str = Query("30d", alias="period"), start: str | None = None, end: str | None = None, u=Depends(signed_in)):
        """Up to four branches side by side, with the district and company average beside them."""
        want = [int(x) for x in branches.split(",") if x.strip().isdigit()][:4]
        ok = allowed_branches(u)
        if not want or not set(want) <= ok:
            raise HTTPException(403, "Choose branches you can see")
        rows, (a, b, *_ ) = board_rows(ok, period_, start, end)
        by_id, have = {r["id"]: r for r in rows}, [r for r in rows if r["days"]]
        picked = [by_id[i] for i in want]
        districts = {r["district"] for r in picked}
        dist_rows = [r for r in have if r["district"] in districts]
        pick = lambda rs: {k: (round(_avg([r[k] for r in rs if r[k] is not None]) or 0, 1) if rs else None) for k in METRICS}
        series = {}
        for i, days in load(set(want), a, b).items():
            series[i] = [{"day": d["day"], "sales": d["sales"], "sop": d["sop"]} for d in days]
        return {"from": a, "to": b, "metrics": METRICS, "branches": picked, "district_average": pick(dist_rows), "company_average": pick(have), "series": series}

    @app.get("/api/hq/trend")
    async def trend(period_: str = Query("30d", alias="period"), region: int | None = None, district: int | None = None, start: str | None = None, end: str | None = None, u=Depends(signed_in)):
        ids = scoped(u, region, district)
        a, b, *_ = period(period_, start, end)
        by_day: dict[str, dict] = {}
        for days in load(ids, a, b).values():
            for d in days:
                x = by_day.setdefault(d["day"], {"day": d["day"], "sales": 0.0, "bills": 0.0, "sop": [], "hours": {}})
                x["sales"] += d["sales"]
                x["bills"] += d["bills"]
                if d["sop"] is not None:
                    x["sop"].append(d["sop"])
                for h, v in d["hours"].items():
                    x["hours"][h] = x["hours"].get(h, 0) + v
        series = [{"day": k, "sales": round(v["sales"]), "bills": int(v["bills"]), "sop": None if not v["sop"] else round(sum(v["sop"]) / len(v["sop"]), 1)} for k, v in sorted(by_day.items())]
        hours: dict[str, float] = {}
        for v in by_day.values():
            for h, s in v["hours"].items():
                hours[h] = hours.get(h, 0) + s
        return {"from": a, "to": b, "series": series, "hours": [{"hour": int(h), "sales": round(s)} for h, s in sorted(hours.items(), key=lambda x: int(x[0]))]}

    @app.get("/api/hq/staff")
    async def staff_board(period_: str = Query("30d", alias="period"), region: int | None = None, district: int | None = None, start: str | None = None, end: str | None = None, u=Depends(signed_in)):
        """Top performers across the branches this person can see. Names and totals only."""
        ids, meta = scoped(u, region, district), names()
        a, b, *_ = period(period_, start, end)
        people: dict[tuple, dict] = {}
        for i, days in load(ids, a, b).items():
            for d in days:
                for s in d["staff"]:
                    x = people.setdefault((i, s["name"]), {"name": s["name"], "branch": meta[i]["name"], "branch_id": i, "sales": 0.0, "bills": 0, "script": []})
                    x["sales"] += s["sales"]
                    x["bills"] += s["bills"]
                    if s["script"] is not None:
                        x["script"].append(s["script"])
        rows = [{**x, "sales": round(x["sales"]), "script": None if not x["script"] else round(sum(x["script"]) / len(x["script"]))} for x in people.values() if x["bills"]]
        rows.sort(key=lambda r: -r["sales"])
        return {"from": a, "to": b, "rows": rows[:50]}

    @app.get("/api/hq/attention")
    async def attention(u=Depends(signed_in)):
        """What needs a phone call today. Built so the owner does not have to read tables to find problems."""
        ids, meta, out = allowed_branches(u), names(), []
        today = datetime.fromtimestamp(now()).date()
        f = lambda d: d.strftime("%Y-%m-%d")
        cur, prev = load(ids, f(today - timedelta(6)), f(today)), load(ids, f(today - timedelta(13)), f(today - timedelta(7)))
        for i in ids:
            name, days = meta[i]["name"], cur[i]
            seen = {d["day"] for d in days}
            if f(today - timedelta(1)) not in seen:
                out.append({"branch_id": i, "branch": name, "level": "critical" if f(today - timedelta(2)) not in seen else "warning", "text": "No report from this branch for yesterday. Check the shop computer and internet."})
                continue
            a, p = aggregate(days, None), aggregate(prev[i], None)
            if p["score"] is not None and a["score"] is not None and p["score"] - a["score"] >= 10:
                out.append({"branch_id": i, "branch": name, "level": "warning", "text": f"Score fell from {p['score']} to {a['score']} this week."})
            if a["cash"] is not None and a["cash"] < 100:
                out.append({"branch_id": i, "branch": name, "level": "critical", "text": "Cash drawer did not match the bills on at least one day."})
            if a["missing_cash"]:
                out.append({"branch_id": i, "branch": name, "level": "warning", "text": f"Drawer not counted at closing on {a['missing_cash']} day(s)."})
            if a["void_rate"] >= 3:
                out.append({"branch_id": i, "branch": name, "level": "warning", "text": f"Voided bills are {a['void_rate']}% of sales."})
            if a["critical"]:
                out.append({"branch_id": i, "branch": name, "level": "critical", "text": f"{a['critical']} critical alert(s) this week."})
            weak = [c for d in days for c in d["checkpoints"] if c["score"] is not None and c["score"] < 70]
            if weak:
                worst = min(weak, key=lambda c: c["score"])
                out.append({"branch_id": i, "branch": name, "level": "warning", "text": f"{worst['name']} is weak at {round(worst['score'])}%. Coach the team on it."})
        out.sort(key=lambda x: x["level"] != "critical")
        return out

    @app.get("/api/hq/digest")
    async def digest(period_: str = Query("7d", alias="period"), u=Depends(signed_in)):
        """A short plain-text summary the owner can read in a minute or forward by message."""
        rows, (a, b, *_ ) = board_rows(allowed_branches(u), period_)
        have = rank([r for r in rows if r["days"]], "score")
        if not have:
            return {"text": "No branch reports for this period yet."}
        total, prev = sum(r["sales"] for r in have), sum(r["prev_sales"] for r in have)
        ch = f" ({'up' if total >= prev else 'down'} {abs(round((total - prev) / prev * 100))}% on the period before)" if prev else ""
        L = [f"Boomerang, {a} to {b}", f"Sales Rs {total:,}{ch} across {len(have)} branches.", f"Best: {have[0]['name']} (score {have[0]['score']}).",
             f"Needs help: {have[-1]['name']} (score {have[-1]['score']})." if len(have) > 1 else ""]
        L += [f"{r['rank']}. {r['name']}: score {r['score']}, sales Rs {r['sales']:,}" + (f", growth {r['growth']:+}%" if r["growth"] is not None else "") for r in have[:5]]
        return {"text": "\n".join(x for x in L if x)}

    # ---- the page ----
    dist = ROOT / "web" / "dist"
    if (dist / "index.html").exists():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        async def page(path: str):
            if path.startswith("api/"):
                raise HTTPException(404, "Not found")
            return FileResponse(dist / "index.html", headers={"Cache-Control": "no-store"})
    return app
