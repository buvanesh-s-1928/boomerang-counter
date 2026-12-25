import base64
import json
import re
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from boomerang import billing, voice
from boomerang.app import create_app
from boomerang.menu import START

JPEG = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff\xe0fake").decode()


class Clock:
    t = 1_766_640_000.0      # 25 Dec 2025, daytime in India

    def __call__(self):
        return self.t


@pytest.fixture
def shop(tmp_path):
    clock, sent = Clock(), []
    app = create_app(tmp_path, clock, background=False, send_mail=lambda *a: sent.append(a))
    with TestClient(app) as c:
        assert c.post("/api/first", json={"shop": "Boomerang", "name": "Owner", "pin": "4321"}).status_code == 201
        c.clock, c.sent, c.sale = clock, sent, app.state.sale
        c.scale = lambda g, steady=True, test=False: c.post("/api/scale", json={"grams": g, "steady": steady, "test": test})
        c.pick = lambda *f: c.put("/api/sale/flavours", json={"flavours": list(f)})
        c.ask = lambda how: c.post("/api/sale/ask", json={"how": how})
        c.paid = lambda **k: c.post("/api/sale/paid", json=k)
        yield c


def token(shop):
    return shop.sale.token


# --- money ---
@pytest.mark.parametrize("rate,inclusive", [(5, True), (18, True), (5, False), (18, False), (0, True)])
def test_bill_always_adds_up(rate, inclusive):
    for price in range(1, 1500, 7):
        c = billing.compute([{"price": price}, {"price": 3}], {"rate": rate, "inclusive": inclusive})
        assert c["subtotal_p"] + c["cgst_p"] + c["sgst_p"] + c["round_p"] == c["total"] * 100
        assert abs(c["cgst_p"] - c["sgst_p"]) <= 1
        if inclusive:
            assert c["total"] == price + 3


def test_price_follows_the_weight(shop):
    shop.scale(217)
    t = shop.pick("mango").json()["tub"]
    assert (t["grams"], t["price"], t["need"]) == (217, 304, None)      # 140 for 100 g


def test_mix_is_charged_at_its_dearest_flavour(shop):
    shop.patch("/api/menu/hazelnut", json={"per100g": 200})
    shop.scale(100)
    assert shop.pick("mango", "hazelnut").json()["tub"]["price"] == 200


def test_empty_tub_weight_comes_off(shop):
    shop.patch("/api/settings", json={"weight": {"tub_g": 12}})
    shop.scale(112)
    assert shop.pick("mango").json()["tub"]["grams"] == 100


# --- the scale ---
def test_weight_must_settle_first(shop):
    shop.scale(180, steady=False)
    assert shop.pick("mango").json()["tub"]["need"] == "settling"
    assert shop.ask("cash").status_code == 409


def test_a_silent_scale_never_prices_a_tub(shop):
    shop.scale(180)
    shop.pick("mango")
    shop.clock.t += 5
    r = shop.ask("cash")
    assert r.status_code == 409 and "not connected" in r.json()["detail"]


def test_same_tub_is_never_counted_twice(shop):
    shop.scale(200)
    shop.pick("mango")
    shop.post("/api/sale/tubs")
    assert shop.pick("rose").json()["tub"]["need"] == "take_off"
    assert shop.post("/api/sale/tubs").status_code == 409
    shop.scale(0)
    shop.scale(150)
    assert shop.post("/api/sale/tubs").json()["total"] == 280 + 210


def test_separate_cups_make_one_order_and_one_bill(shop):
    for grams, flavours in ((200, ["mango"]), (150, ["rose", "mint"]), (100, ["dark"])):
        shop.scale(0)
        shop.pick(*flavours)
        shop.scale(grams)
        assert shop.post("/api/sale/tubs").status_code == 200
    assert shop.ask("cash").json()["total"] == 280 + 210 + 140
    b = shop.paid().json()["bill"]
    assert b["total"] == 630
    page = shop.get(f"/api/bills/{b['id']}/receipt").text
    assert all(x in page for x in ("Cup 1", "Cup 2", "Cup 3", "200 g", "150 g", "100 g"))


def test_a_weighed_cup_can_have_its_flavours_corrected(shop):
    shop.scale(200)
    shop.pick("mango")
    shop.post("/api/sale/tubs")
    shop.patch("/api/menu/rose", json={"name": "Rose Gulkand", "color": "#F8B4C6", "per100g": 200, "sold_out": False, "hidden": False})
    line = shop.put("/api/sale/tubs/0", json={"flavours": ["rose"]}).json()["lines"][0]
    assert (line["flavours"], line["grams"], line["price"]) == (["rose"], 200, 400)
    assert shop.put("/api/sale/tubs/0", json={"flavours": []}).status_code in (409, 422)
    assert shop.put("/api/sale/tubs/4", json={"flavours": ["rose"]}).status_code == 409


def test_a_weighed_cup_without_flavours_is_never_given_away(shop):
    shop.scale(200)
    shop.pick("mango")
    shop.post("/api/sale/tubs")
    shop.scale(0)
    shop.scale(150)
    r = shop.ask("cash")
    assert r.status_code == 409 and "cup 2" in r.json()["detail"]
    shop.scale(0)
    assert shop.ask("cash").status_code == 200


def test_typed_weight_works_without_a_scale_and_says_so(shop):
    shop.pick("mango")
    shop.put("/api/sale/weight", json={"grams": 250})
    shop.ask("cash")
    b = shop.paid().json()["bill"]
    assert b["total"] == 350
    assert "weight typed in" in shop.get(f"/api/bills/{b['id']}/receipt").text


# --- paying ---
def test_cash_change(shop):
    shop.scale(217)
    shop.pick("mango")
    shop.ask("cash")
    assert shop.paid(tendered=300).status_code == 409
    assert shop.paid(tendered=500).json()["bill"]["change_due"] == 196


def test_double_tap_makes_one_bill(shop):
    shop.scale(100)
    shop.pick("mango")
    shop.ask("cash")
    assert shop.paid().json()["bill"]["id"] == shop.paid().json()["bill"]["id"]
    assert len(shop.get("/api/bills").json()["bills"]) == 1


def test_scanning_completes_a_demo_sale_and_records_it(shop):
    shop.scale(217)
    shop.pick("mango", "rose")
    shop.ask("qr")
    t = token(shop)
    assert shop.sale.customer()["qr"].endswith(f"/b/{t}")
    assert shop.get(f"/b/{t}").status_code == 200
    assert shop.sale.stage == "qr"      # loading the page alone changes nothing
    r = shop.post(f"/b/{t}/open").json()
    assert r["total"] == 304 and r["fresh"] and "No money was taken" in r["demo"]
    assert shop.sale.stage == "done"
    assert shop.post(f"/b/{t}/open").json()["fresh"] is False
    rows = shop.get("/api/bills").json()["bills"]
    assert len(rows) == 1 and rows[0]["payment"] == "demo"
    assert shop.get("/api/day").json()["by"]["demo"] == 304


def test_wrong_link_does_nothing(shop):
    shop.scale(217)
    shop.pick("mango")
    shop.ask("qr")
    assert shop.post("/b/not-the-token/open").status_code == 404
    assert shop.sale.stage == "qr"


def test_real_upi_is_never_completed_by_a_scan(shop):
    assert shop.patch("/api/settings", json={"pay": {"demo": False}}).status_code == 409
    shop.patch("/api/settings", json={"pay": {"demo": False, "upi_id": "shop@bank"}})
    shop.scale(217)
    shop.pick("mango")
    shop.ask("qr")
    assert shop.sale.customer()["qr"].startswith("upi://pay?pa=shop@bank&pn=Boomerang&am=304.00&cu=INR")
    assert shop.post(f"/b/{token(shop)}/open").status_code == 404
    assert shop.sale.stage == "qr"
    assert shop.paid().json()["bill"]["payment"] == "upi"


def test_nothing_changes_while_a_payment_waits(shop):
    shop.scale(100)
    shop.pick("mango")
    shop.ask("cash")
    assert shop.pick("rose").status_code == 409
    shop.post("/api/sale/back")
    assert shop.pick("rose").status_code == 200


def test_thank_you_goes_away(shop):
    shop.scale(100)
    shop.pick("mango")
    shop.ask("cash")
    shop.paid()
    shop.clock.t += 30
    assert shop.sale.tick() and shop.sale.stage == "open" and not shop.sale.lines


# --- who may do what ---
def phone(shop):
    return {"host": "bills.example.com"}


@pytest.mark.parametrize("headers", [{"host": "bills.example.com"}, {"host": "192.168.1.20:8000"}, {"host": "localhost:8000", "cf-ray": "1"}, {"host": "localhost:8000", "x-forwarded-for": "9.9.9.9"}])
@pytest.mark.parametrize("path", ["/", "/customer", "/api/me", "/api/bills", "/api/settings", "/api/export.csv?month=2025-12", "/b/../api/me", "/B/x", "/api/scale"])
def test_outside_the_counter_only_the_bill_page_exists(shop, headers, path):
    assert shop.get(path, headers=headers).status_code == 404
    assert shop.post("/api/scale", json={"grams": 5}, headers=headers).status_code == 404


def test_live_screens_are_closed_to_the_outside(shop):
    for screen in ("staff", "customer"):
        with pytest.raises(Exception):
            with shop.websocket_connect(f"/ws/{screen}", headers={"host": "bills.example.com"}) as ws:
                ws.receive_json()


def test_other_websites_cannot_drive_the_counter(shop):
    assert shop.post("/api/sale/clear", headers={"origin": "https://evil.example"}).status_code == 403
    assert shop.post("/api/sale/clear", headers={"origin": "http://localhost:5173", "host": "localhost:5173"}).status_code == 200


def test_staff_cannot_do_the_owners_work(shop):
    sid = shop.post("/api/people", json={"name": "Asha", "pin": "1111"}).json()["id"]
    shop.post("/api/logout")
    assert shop.get("/api/bills").status_code == 401
    assert shop.post("/api/login", json={"staff_id": sid, "pin": "9999"}).status_code == 401
    assert shop.post("/api/login", json={"staff_id": sid, "pin": "1111"}).status_code == 200
    for m, p in (("GET", "/api/day"), ("GET", "/api/settings"), ("GET", "/api/moments"), ("GET", "/api/team"), ("GET", "/api/export.csv?month=2025-12"), ("POST", "/api/bills/1/void")):
        assert shop.request(m, p, json={"reason": "test"}).status_code == 403
    assert shop.patch("/api/menu/mango", json={"per100g": 1}).status_code == 403
    assert shop.patch("/api/menu/mango", json={"sold_out": True}).status_code == 200


def test_pins_lock_after_five_wrong_tries(shop):
    for _ in range(5):
        shop.post("/api/login", json={"staff_id": 1, "pin": "0000"})
    assert shop.post("/api/login", json={"staff_id": 1, "pin": "4321"}).status_code == 429


def test_the_customers_screen_learns_nothing_private(shop):
    shop.scale(100)
    shop.pick("mango")
    shop.ask("cash")
    shop.paid(tendered=200)
    with shop.websocket_connect("/ws/customer") as ws:
        s = ws.receive_json()
    assert s["change"] == 60 and "Owner" not in json.dumps(s) and "bill" not in s


# --- records ---
def test_cancelled_bills_leave_the_total(shop):
    shop.scale(100)
    shop.pick("mango")
    shop.ask("cash")
    bid = shop.paid().json()["bill"]["id"]
    assert shop.get("/api/day").json()["total"] == 140
    assert shop.post(f"/api/bills/{bid}/void", json={"reason": "Wrong flavour"}).status_code == 200
    assert shop.post(f"/api/bills/{bid}/void", json={"reason": "Wrong flavour"}).status_code == 409
    assert shop.get("/api/day").json()["total"] == 0
    assert "cancelled" in shop.get("/api/export.csv?month=2025-12").text


def test_bill_goes_out_by_email_once_it_is_set_up(shop):
    import asyncio
    shop.scale(217)
    shop.pick("mango")
    shop.ask("qr")
    t = token(shop)
    shop.post(f"/b/{t}/open")
    assert shop.post(f"/b/{t}/mail", json={"address": "a@b.co"}).status_code == 503
    shop.patch("/api/settings", json={"mail": {"user": "shop@example.com"}})
    shop.put("/api/settings/mail-password", json={"password": "abcd efgh"})
    assert "abcdefgh" not in shop.get("/api/settings").text
    for bad in ("nope", "a@b", "a@b.co\nBcc: x@y.co", "a b@c.co"):
        assert shop.post(f"/b/{t}/mail", json={"address": bad}).status_code == 409
    assert shop.post(f"/b/{t}/mail", json={"address": "guest@example.com"}).status_code == 200
    asyncio.run(shop.app.state.post_mail())
    to, subject, text, html = shop.sent[0]
    assert to == "guest@example.com" and "₹304" in subject and "No money was taken" in text and "No money was taken" in html
    assert shop.get("/api/bills").json()["bills"][0]["mail"] == "sent"


def test_menu_edits_and_sold_out(shop):
    assert shop.post("/api/menu", json={"name": "Alphonso Mango", "color": "#ffffff"}).status_code == 409
    fid = shop.post("/api/menu", json={"name": "Elaneer Payasam", "color": "#F3E8DB", "per100g": 180}).json()["id"]
    shop.pick(fid)
    shop.patch(f"/api/menu/{fid}", json={"sold_out": True})
    assert shop.sale.flavours == []
    assert shop.pick(fid).status_code == 409


def test_settings_refuse_nonsense(shop):
    for bad in ({"weight": {"per100g": 0}}, {"weight": {"min_g": 5000}}, {"tax": {"rate": 99}}, {"pay": {"upi_id": "nope"}}, {"x": {"y": 1}}, {"shop": {"name": ""}},
                {"weight": {"per100g": "140"}}, {"phone": {"url": "javascript:alert(1)"}}):
        assert shop.patch("/api/settings", json=bad).status_code == 409, bad
    assert shop.patch("/api/settings", json={"weight": {"per100g": 160}}).json()["weight"]["per100g"] == 160


def test_camera_moments(shop):
    assert shop.post("/api/moments", json={"kind": "phone", "photo": JPEG}).json()["saved"]
    assert not shop.post("/api/moments", json={"kind": "phone", "photo": JPEG}).json()["saved"]      # cooling down
    m = shop.get("/api/moments").json()[0]
    assert shop.get(f"/api/moments/{m['id']}.jpg").headers["content-type"] == "image/jpeg"
    shop.clock.t += 60
    assert shop.post("/api/moments", json={"kind": "phone", "photo": "data:image/jpeg;base64,PHN2Zz4="}).status_code == 422


def test_backup_is_a_working_copy(shop, tmp_path):
    import sqlite3
    shop.app.state.db.backup()
    copy = next((tmp_path / "backups").glob("*.db"))
    c = sqlite3.connect(copy)
    assert c.execute("SELECT COUNT(*) FROM flavours").fetchone()[0] == len(START)
    c.close()


# --- the microphone ---
@pytest.mark.parametrize("said,flavours,command", [
    ("Mango and kesar pista.", ["mango", "kesarpista"], None),
    ("Oat milk vanilla please", ["oatmilk"], None),
    ("Belgian dark chocolate, and Mint choc chip", ["dark", "mint"], None),
    ("Next tub", [], "next"),
    ("rose gulkand, cash", ["rose"], "cash"),
    ("Q R", [], "qr"),
    ("Peanut butter fudge", ["peanut"], None),
    ("Thanks for watching!", [], None),
    ("the panther is steamy", [], None),
])
def test_understanding(said, flavours, command):
    menu = [{"id": i, "name": n, "said": s, "hidden": False} for i, n, _, s in START]
    assert voice.understand(said, menu) == {"flavours": flavours, "command": command}


# --- running the shop ---
SIG = {"l": [1.0] * 11, "a": [2.0] * 11, "b": [3.0] * 11, "t": [1.0, 2.0], "p": .1}


def sell(shop, grams, *flavours):
    shop.scale(0)
    shop.post("/api/sale/clear", json={})
    shop.scale(grams)
    shop.pick(*flavours)
    shop.ask("cash")
    assert shop.paid(tendered=5000).status_code == 200


def test_stock_goes_down_with_every_tub(shop):
    shop.put("/api/stock/mango", json={"grams": 1000})
    shop.put("/api/stock/rose", json={"grams": 50})
    sell(shop, 300, "mango", "rose", "mint")
    left = {f["id"]: f["left"] for f in shop.get("/api/menu").json()["flavours"]}
    assert (left["mango"], left["rose"], left["mint"]) == (900, 0, None)      # never below empty; mint was never counted
    assert shop.put("/api/stock/nothing", json={"grams": 5}).status_code == 404


def test_team_minutes_add_up_per_person(shop):
    for _ in range(3):
        assert shop.post("/api/watched", json={"here": 20, "phone": 5, "away": 5}).status_code == 200
        shop.clock.t += 30
    sell(shop, 200, "mango")
    t = shop.get("/api/team").json()
    assert sum(s["here"] for s in t["slots"]) == 60 and sum(s["phone"] for s in t["slots"]) == 15
    me = t["people"][0]
    assert (me["name"], me["here"], me["away"], me["bills"]) == ("Owner", 60, 15, 1)
    assert shop.post("/api/watched", json={"here": 9999, "phone": 0, "away": 0}).status_code == 422
    assert shop.get("/api/team?day=2020-01-01").json()["slots"] == []


def test_sample_month_never_touches_real_books(shop):
    sell(shop, 200, "mango")
    before = shop.get("/api/day").json()
    assert shop.post("/api/sample").status_code == 201
    m = shop.get("/api/month").json()
    assert m["sample"] and m["bills"] > 900 and len(m["days"]) == 30 and len(m["says"]) == 4
    assert shop.get("/api/day").json() == before                              # today holds only real sales
    month = datetime.fromtimestamp(shop.clock.t).strftime("%Y-%m")
    assert "SAMPLE" not in shop.get(f"/api/export.csv?month={month}").text
    sell(shop, 100, "mint")
    assert shop.get("/api/bills").json()["bills"][0]["bill_no"].endswith("00002")
    shop.delete("/api/sample")
    m = shop.get("/api/month").json()
    assert not m["sample"] and m["bills"] == 2 and m["says"] == []


def test_the_eye_remembers_what_it_was_taught(shop):
    for _ in range(14):
        assert shop.post("/api/eye", json={"flavour": "paan", "sig": SIG, "e": "AAAA"}).status_code == 201
    got = shop.get("/api/eye").json()
    assert len(got) == 12 and got[0] == {"id": "paan", "sig": SIG, "e": "AAAA", "taught": True}
    assert shop.post("/api/eye", json={"flavour": "gone", "sig": SIG}).status_code == 404
    shop.delete("/api/eye")
    assert shop.get("/api/eye").json() == []
