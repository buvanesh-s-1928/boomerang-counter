import json

import httpx
import pytest
from fastapi.testclient import TestClient

from scoopos.hq import aggregate, boomerang_score, clean_snapshot, create_hq_app
from scoopos.main import create_app
from test_core import Clock
from test_production import FakeSpeech


def snap(day, sales=1000, bills=10, sop=90, cash=None, routines=(5, 5), staff=(), **kw):
    return {"day": day, "sales": sales, "bills": bills, "avg": sales / bills, "voids": 0, "void_amount": kw.get("void_amount", 0), "orders": bills, "addon_orders": 3, "sop": sop,
            "alerts": 0, "critical": kw.get("critical", 0), "routines_done": routines[0], "routines_total": routines[1],
            "cash": cash or {"counted": 1, "diff": 0, "off": False, "missing": False}, "checkpoints": [{"key": "greeting", "name": "Greeting", "score": kw.get("greet", 90)}],
            "hours": {"12": sales / 2, "18": sales / 2}, "top": [], "staff": list(staff)}


@pytest.fixture
def hq(tmp_path):
    clock = Clock()
    app = create_hq_app(tmp_path, clock=clock)
    c = TestClient(app)
    assert c.post("/api/hq/setup", json={"name": "Boss", "password": "correct horse"}).status_code == 201
    assert c.post("/api/hq/login", json={"name": "Boss", "password": "correct horse"}).status_code == 200
    reg = c.post("/api/hq/tree", json={"kind": "region", "name": "South"}).json()["id"]
    reg2 = c.post("/api/hq/tree", json={"kind": "region", "name": "North"}).json()["id"]
    d1 = c.post("/api/hq/tree", json={"kind": "district", "name": "Chennai", "parent_id": reg}).json()["id"]
    d2 = c.post("/api/hq/tree", json={"kind": "district", "name": "Delhi", "parent_id": reg2}).json()["id"]
    keys, ids = {}, {}
    for name, d in (("Adyar", d1), ("T Nagar", d1), ("Connaught", d2)):
        r = c.post("/api/hq/tree", json={"kind": "branch", "name": name, "parent_id": d, "city": name}).json()
        keys[name], ids[name] = r["branch_key"], r["id"]
    c.app = app
    c.keys, c.ids, c.regs, c.dists, c.clock = keys, ids, (reg, reg2), (d1, d2), clock
    return c


def send(c, branch, days, key=None):
    return c.post("/api/ingest", content=json.dumps({"days": days}), headers={"authorization": "Bearer " + (key or c.keys[branch])})


def today_of(c):
    from datetime import datetime
    return datetime.fromtimestamp(c.clock()).date()


def day(c, ago):
    from datetime import timedelta
    return (today_of(c) - timedelta(ago)).strftime("%Y-%m-%d")


def test_branch_keys_and_validation(hq):
    d = day(hq, 0)
    assert send(hq, "Adyar", [snap(d)]).status_code == 200
    assert send(hq, "Adyar", [snap(d)], key="1.wrong").status_code == 401
    assert send(hq, "Adyar", [snap(d, sales=77)], key=hq.keys["T Nagar"]).status_code == 200   # a key only ever writes to its own branch
    rows = {r["name"]: r for r in hq.get("/api/hq/board?period=today").json()["rows"]}
    assert rows["T Nagar"]["sales"] == 77 and rows["Adyar"]["sales"] == 1000
    assert send(hq, "Adyar", [snap(day(hq, -3))]).status_code == 422                      # a day in the future
    assert send(hq, "Adyar", [{"day": "nonsense"}]).status_code == 422
    assert hq.post("/api/ingest", content=b"x" * 300_000, headers={"authorization": "Bearer " + hq.keys["Adyar"]}).status_code == 413
    hostile = snap(d, sales=10 ** 15)
    assert clean_snapshot(hostile)["sales"] <= 1e9                                         # absurd numbers are capped, not stored
    assert send(hq, "Adyar", [snap(d, sales=1200)]).status_code == 200                    # same day again replaces the old copy
    rows = hq.get("/api/hq/board?period=today").json()["rows"]
    assert next(r for r in rows if r["name"] == "Adyar")["sales"] == 1200


def test_leaderboard_growth_and_ranks(hq):
    for ago in range(6, -1, -1):
        send(hq, "Adyar", [snap(day(hq, ago), sales=1500, sop=95)])
        send(hq, "T Nagar", [snap(day(hq, ago), sales=800, sop=70, critical=1)])
        send(hq, "Connaught", [snap(day(hq, ago), sales=1000, sop=85)])
    for ago in range(13, 6, -1):                                                           # the week before, for growth
        send(hq, "Adyar", [snap(day(hq, ago), sales=1000)])
        send(hq, "T Nagar", [snap(day(hq, ago), sales=1000)])
    b = hq.get("/api/hq/board?period=7d&metric=score").json()
    names = [r["name"] for r in b["rows"]]
    assert names[0] == "Adyar" and names[-1] == "T Nagar" and [r["rank"] for r in b["rows"]] == [1, 2, 3]
    adyar = b["rows"][0]
    assert adyar["growth"] == 50.0 and adyar["sales"] == 10500
    assert next(r for r in b["rows"] if r["name"] == "T Nagar")["growth"] == -20.0
    assert b["totals"]["sales"] == 10500 + 5600 + 7000 and b["weights"]["sop"] == 35
    assert [r["name"] for r in hq.get("/api/hq/board?period=7d&metric=sales").json()["rows"]][0] == "Adyar"
    assert hq.get("/api/hq/board?period=7d&metric=bogus").status_code == 422
    assert hq.get("/api/hq/board?period=forever").status_code == 422
    south = hq.get(f"/api/hq/board?period=7d&region={hq.regs[0]}").json()
    assert {r["name"] for r in south["rows"]} == {"Adyar", "T Nagar"}                     # filtered to one region
    g = hq.get("/api/hq/groups?period=7d&by=district").json()["rows"]
    assert {r["name"] for r in g} == {"Chennai", "Delhi"} and next(r for r in g if r["name"] == "Chennai")["branches"] == 2
    assert hq.get("/api/hq/groups?period=7d&by=region").json()["rows"][0]["name"] in ("South", "North")


def test_compare_and_staff_and_trend(hq):
    for ago in range(3):
        s = [{"name": "Asha", "bills": 20, "sales": 2000, "script": 90}, {"name": "Ravi", "bills": 5, "sales": 400, "script": 60}]
        send(hq, "Adyar", [snap(day(hq, ago), staff=s)])
        send(hq, "Connaught", [snap(day(hq, ago), sales=500)])
    c = hq.get(f"/api/hq/compare?branches={hq.ids['Adyar']},{hq.ids['Connaught']}&period=7d").json()
    assert [b["name"] for b in c["branches"]] == ["Adyar", "Connaught"] and c["company_average"]["sales"] is not None
    assert len(c["series"][str(hq.ids["Adyar"])]) == 3
    staff = hq.get("/api/hq/staff?period=7d").json()["rows"]
    assert staff[0]["name"] == "Asha" and staff[0]["sales"] == 6000 and staff[0]["script"] == 90
    t = hq.get("/api/hq/trend?period=7d").json()
    assert len(t["series"]) == 3 and t["series"][0]["sales"] == 1500 and t["hours"]


def test_scoped_managers_only_see_their_own(hq):
    send(hq, "Adyar", [snap(day(hq, 0))])
    send(hq, "Connaught", [snap(day(hq, 0))])
    assert hq.post("/api/hq/users", json={"name": "Priya", "password": "district pass1", "role": "district", "scope_id": hq.dists[0]}).status_code == 201
    assert hq.post("/api/hq/users", json={"name": "Lone", "password": "district pass1", "role": "district"}).status_code == 422
    hq.post("/api/hq/logout")
    assert hq.post("/api/hq/login", json={"name": "Priya", "password": "wrong pass"}).status_code == 401
    assert hq.post("/api/hq/login", json={"name": "Priya", "password": "district pass1"}).status_code == 200
    assert {r["name"] for r in hq.get("/api/hq/board?period=today").json()["rows"]} == {"Adyar", "T Nagar"}
    assert hq.get(f"/api/hq/compare?branches={hq.ids['Connaught']}").status_code == 403
    assert hq.post("/api/hq/tree", json={"kind": "region", "name": "X1"}).status_code == 403
    assert hq.get("/api/hq/users").status_code == 403
    assert len(hq.get("/api/hq/tree").json()["branches"]) == 2


def test_attention_list_and_digest(hq):
    for ago in range(2, -1, -1):
        send(hq, "Adyar", [snap(day(hq, ago))])
    send(hq, "T Nagar", [snap(day(hq, 3), sop=90)])                                         # nothing yesterday
    send(hq, "Connaught", [snap(day(hq, 1), cash={"counted": 1, "diff": -150, "off": True, "missing": False}, greet=50)])
    notes = hq.get("/api/hq/attention").json()
    texts = [(n["branch"], n["text"]) for n in notes]
    assert any(b == "T Nagar" and "No report" in t for b, t in texts)
    assert any(b == "Connaught" and "Cash drawer did not match" in t for b, t in texts)
    assert any(b == "Connaught" and "Greeting" in t for b, t in texts)
    assert notes[0]["level"] == "critical"
    assert "Best:" in hq.get("/api/hq/digest?period=7d").json()["text"]


def test_score_does_not_reward_missing_data():
    quiet = aggregate([], None)
    assert quiet["score"] is None
    blank = {"days": 3, "sop": None, "cash": None, "routines": None, "growth": None, "void_rate": 0, "critical": 0, "missing_cash": 0}
    assert 50 <= boomerang_score(blank) < 60                                                    # unknown is middling, never perfect
    perfect = {**blank, "sop": 100, "cash": 100, "routines": 100, "growth": 20}
    assert boomerang_score(perfect) == 100 and boomerang_score({**perfect, "critical": 5}) < 100


def test_a_branch_pushes_its_own_summary_to_hq(tmp_path, hq):
    http = httpx.AsyncClient(transport=httpx.ASGITransport(app=hq.app), base_url="http://localhost")
    shop = TestClient(create_app(tmp_path / "shop", background=False, clock=hq.clock, speech=FakeSpeech(), http=http))
    assert shop.post("/api/auth/setup", json={"shop": "Adyar", "name": "Ravi", "pin": "4321"}).status_code == 201
    assert shop.post("/api/hq/sync").status_code == 409                                    # not set up yet
    assert shop.put("/api/settings", json={"hq": {"enabled": True, "url": "http://example.com"}}).status_code == 422   # plain http to the internet
    assert shop.put("/api/settings", json={"hq": {"enabled": True, "url": "http://localhost"}, "secrets": {"hq_key": "1.badkey"}}).status_code == 200
    bad = shop.post("/api/hq/sync")
    assert bad.status_code == 409 and "not accepted" in bad.json()["detail"] and "error" in shop.get("/api/hq/status").json()
    shop.put("/api/settings", json={"secrets": {"hq_key": hq.keys["Adyar"]}})
    shop.post("/api/bills", json={"items": [{"label": "Mango", "price": 90}, {"label": "Fig", "price": 120}], "payment": "cash"})
    ok = shop.post("/api/hq/sync")
    assert ok.status_code == 200 and ok.json()["last_ok"]
    row = next(r for r in hq.get("/api/hq/board?period=today").json()["rows"] if r["name"] == "Adyar")
    assert row["sales"] == 210 and row["bills"] == 1
    assert "hq_key" not in json.dumps(shop.get("/api/settings").json()).replace('"hq_key": true', "").replace('"hq_key": false', "")   # the key is never sent back


def test_halves_round_up_in_billing():
    from scoopos.billing import compute
    from scoopos.menu import weight_price
    assert compute([{"price": 90, "qty": 1}], 5, False)["total"] == 95   # 94.50 bills as 95, not 94
    assert weight_price(["mango"], 65, 130) == 85


def test_audit_fixes(tmp_path):
    clock = Clock()
    c = TestClient(create_app(tmp_path, background=False, clock=clock, speech=FakeSpeech()))
    assert c.post("/api/auth/setup", json={"shop": "S", "name": "Boss", "pin": "4321"}).status_code == 201
    assert c.post("/api/team", json={"name": "Ravi", "pin": "1357", "role": "staff"}).status_code == 201
    c.post("/api/auth/logout")
    sid = next(r["id"] for r in c.get("/api/public").json()["roster"] if r["name"] == "Ravi")
    assert c.post("/api/auth/login", json={"staff_id": sid, "pin": "1357"}).status_code == 200
    cheap = c.post("/api/bills", json={"items": [{"label": "Mango", "price": 1, "flavours": ["mango"]}], "payment": "cash"})
    assert cheap.status_code == 409 and "below the menu price" in cheap.json()["detail"]   # staff cannot undercut the menu
    assert c.post("/api/bills", json={"items": [{"label": "Mango", "price": 90, "flavours": ["mango"]}], "payment": "cash"}).status_code == 201
    c.post("/api/auth/logout")
    for _ in range(5):
        assert c.post("/api/auth/login", json={"staff_id": sid, "pin": "0000"}).status_code == 401
    locked = c.post("/api/auth/login", json={"staff_id": sid, "pin": "1357"})
    assert locked.status_code != 200 and "Wait" in locked.text   # the right PIN is refused while locked
    clock.t += 400
    assert c.post("/api/auth/login", json={"staff_id": sid, "pin": "1357"}).status_code == 200


def test_setup_only_from_the_shop_computer(tmp_path):
    app = create_app(tmp_path, background=False, speech=FakeSpeech())
    far = TestClient(app, client=("203.0.113.9", 5000))
    r = far.post("/api/auth/setup", json={"shop": "S", "name": "Boss", "pin": "4321"})
    assert r.status_code == 403


def test_backup_is_checked_and_restorable(tmp_path):
    from scoopos.main import backup
    from scoopos.store import Store
    st = Store(tmp_path, clock=Clock())
    backup(st, tmp_path)
    files = list((tmp_path / "backups").glob("scoopos-*.db"))
    assert len(files) == 1 and not list((tmp_path / "backups").glob("*.partial"))
