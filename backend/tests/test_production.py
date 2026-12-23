import json
import os
import stat
import time

import httpx
import pytest
from aiosmtpd.controller import Controller
from fastapi.testclient import TestClient

from scoopos import billing, cctv
from scoopos.main import create_app
from scoopos.speech import wake
from test_core import Clock

JPG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ"  # not a full image, but starts like one


class FakeSpeech:
    def regional_ready(self): return ["ta", "te", "kn", "ml"]

    def status(self):
        return {"ears": True, "voice": True, "error": "", "voices": []}

    def warm(self):
        pass

    def listen(self, wav, lang="en"):
        return {"text": "Hey Boomerang, I want mango."}

    def say(self, text, voice, speed, lang="en"):
        return b"RIFF0000WAVEfmt "


class Net:
    """Stands in for WhatsApp and Telegram. Records every request; can be told to fail."""

    def __init__(self):
        self.calls, self.status = [], 200

    def handler(self, request: httpx.Request):
        body = request.content.decode(errors="ignore")
        self.calls.append({"url": str(request.url), "body": body, "auth": request.headers.get("authorization")})
        return httpx.Response(self.status, json={"ok": True})


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def net():
    return Net()


@pytest.fixture
def client(tmp_path, clock, net):
    http = httpx.AsyncClient(transport=httpx.MockTransport(net.handler))
    app = create_app(tmp_path, background=False, clock=clock, speech=FakeSpeech(), http=http)
    with TestClient(app) as c:
        c.app_ = app
        yield c


@pytest.fixture
def owner(client):
    r = client.post("/api/auth/setup", json={"shop": "Boomerang Ice Creams", "name": "Ravi", "pin": "4321"})
    assert r.status_code == 201
    return client


def ready_channels(c, **extra):
    body = {"owner": {"whatsapp": "9876543210", "telegram_chat": "555", "email": "owner@example.com"},
            "whatsapp": {"phone_number_id": "1234"}, "secrets": {"whatsapp_token": "WA-SECRET-VALUE", "telegram_token": "tg"}, **extra}
    r = c.put("/api/settings", json=body)
    assert r.status_code == 200, r.text


def order_through_kiosk(c):
    c.post("/api/kiosk/message", json={"text": "two scoops of mango in a waffle cone"})
    r = c.post("/api/kiosk/message", json={"text": "confirm"}).json()
    assert r["order"], r
    return r["order"]


# --- sign in ---
def test_first_run_then_closed(client):
    assert client.get("/api/public").json()["setup_needed"] is True
    assert client.get("/api/state").status_code == 401
    r = client.post("/api/auth/setup", json={"shop": "Boomerang Ice Creams", "name": "Ravi", "pin": "4321"})
    assert r.status_code == 201 and "httponly" in r.headers["set-cookie"].lower() and "samesite=strict" in r.headers["set-cookie"].lower()
    assert client.get("/api/state").status_code == 200
    assert client.post("/api/auth/setup", json={"shop": "x", "name": "Eve", "pin": "1111"}).status_code == 409
    assert client.get("/api/public").json()["user"]["role"] == "owner"


def test_pins_are_checked_and_locked_out(client):
    assert client.post("/api/auth/setup", json={"shop": "S", "name": "Ravi", "pin": "12"}).status_code == 422
    client.post("/api/auth/setup", json={"shop": "S", "name": "Ravi", "pin": "4321"})
    client.post("/api/auth/logout")
    sid = client.get("/api/public").json()["roster"][0]["id"]
    for _ in range(5):
        assert client.post("/api/auth/login", json={"staff_id": sid, "pin": "0000"}).status_code == 401
    assert client.post("/api/auth/login", json={"staff_id": sid, "pin": "4321"}).status_code == 429


def test_staff_cannot_reach_owner_things(owner):
    assert owner.post("/api/team", json={"name": "Asha", "pin": "1111"}).status_code == 201
    owner.post("/api/auth/logout")
    asha = next(r for r in owner.get("/api/public").json()["roster"] if r["name"] == "Asha")
    assert owner.post("/api/auth/login", json={"staff_id": asha["id"], "pin": "1111"}).status_code == 200
    assert owner.get("/api/state").status_code == 200
    for method, path in (("get", "/api/settings"), ("get", "/api/team"), ("get", "/api/owner/today"), ("post", "/api/outbox/retry")):
        assert getattr(owner, method)(path).status_code == 403, path


def test_origin_and_host_are_checked(owner):
    assert owner.post("/api/auth/logout", headers={"origin": "https://evil.example"}).status_code == 403
    assert owner.get("/api/state", headers={"host": "evil.example"}).status_code == 400
    assert "connect-src 'self';" in owner.get("/api/health").headers["content-security-policy"]


# --- billing ---
def test_order_to_gst_bill_to_receipt(owner):
    owner.put("/api/settings", json={"tax": {"rate": 5, "inclusive": True, "confirmed": True}, "brand": {"gstin": "33AABCU9603R1ZM"}})
    order = order_through_kiosk(owner)
    assert order["token"] == 1
    queue = owner.get("/api/state").json()["queue"]
    assert [o["id"] for o in queue] == [order["id"]]
    r = owner.post("/api/bills", json={"order_id": order["id"], "payment": "upi", "phone": "98765 43210"})
    assert r.status_code == 201
    b = r.json()
    assert b["bill_no"].startswith("BM/") and b["bill_no"].endswith("/00001") and b["total"] == order["total"]
    assert b["wa_link"].startswith("https://wa.me/919876543210?text=")   # WhatsApp is not set up: falls back to click-to-chat
    assert owner.post("/api/bills", json={"order_id": order["id"], "payment": "cash"}).status_code == 409
    html = owner.get(f"/api/bills/{b['id']}/receipt").text
    assert b["bill_no"] in html and "CGST 2.5%" in html and "33AABCU9603R1ZM" in html
    txt = owner.get(f"/api/bills/{b['id']}/text").json()["text"]
    assert "TOTAL" in txt and "Paid by UPI" in txt
    assert owner.get("/api/state").json()["queue"] == []
    csv = owner.get(f"/api/bills.csv?start=2020-01-01&end=2099-01-01").text
    assert b["bill_no"] in csv


def test_bills_are_numbered_in_sequence_and_money_adds_up(owner):
    owner.put("/api/settings", json={"tax": {"rate": 18, "inclusive": False, "confirmed": True}})
    nos = []
    for price in (100, 90, 55):
        r = owner.post("/api/bills", json={"items": [{"label": "Mango", "price": price}], "payment": "cash"}).json()
        nos.append(r["bill_no"])
        total = r["total"]
        assert total == round(price * 1.18)
    assert [n.split("/")[-1] for n in nos] == ["00001", "00002", "00003"]
    c = billing.compute([{"price": 100}], 18, False)
    assert c["subtotal_p"] + c["tax_p"] + c["round_p"] == c["total"] * 100 and c["cgst_p"] + c["sgst_p"] == c["tax_p"]


def test_bad_bill_input(owner):
    assert owner.post("/api/bills", json={"items": [], "payment": "cash"}).status_code == 409
    assert owner.post("/api/bills", json={"items": [{"label": "x", "price": 10}], "payment": "barter"}).status_code == 422
    assert owner.post("/api/bills", json={"items": [{"label": "x", "price": -5}], "payment": "cash"}).status_code == 422
    assert owner.post("/api/bills", json={"items": [{"label": "x", "price": 10}], "payment": "cash", "phone": "123"}).status_code == 409
    assert owner.post("/api/bills", json={"order_id": 999, "payment": "cash"}).status_code == 404


def test_void_needs_reason_and_leaves_sales(owner):
    bid = owner.post("/api/bills", json={"items": [{"label": "Mango", "price": 90}], "payment": "cash"}).json()["id"]
    assert owner.post(f"/api/bills/{bid}/void", json={"reason": "x"}).status_code == 422
    assert owner.post(f"/api/bills/{bid}/void", json={"reason": "Wrong flavour rung up"}).status_code == 200
    assert owner.post(f"/api/bills/{bid}/void", json={"reason": "again please"}).status_code == 409
    rep = owner.get("/api/owner/today").json()["report"]
    assert rep["sales"]["sales"] == 0 and rep["sales"]["voids"] == 1
    assert "VOID" in owner.get(f"/api/bills/{bid}/receipt").text


def test_kiosk_number_goes_to_the_bill(owner):
    order = order_through_kiosk(owner)
    assert owner.post(f"/api/kiosk/orders/{order['id']}/phone", json={"phone": "12"}).status_code == 422
    assert owner.post(f"/api/kiosk/orders/{order['id']}/phone", json={"phone": "9876543210"}).status_code == 200
    b = owner.post("/api/bills", json={"order_id": order["id"], "payment": "cash"}).json()
    assert owner.get(f"/api/bills/{b['id']}").json()["phone"] == "919876543210"


# --- settings and secrets ---
def test_secrets_are_never_returned_and_file_is_private(owner, tmp_path):
    ready_channels(owner)
    body = owner.get("/api/settings").json()
    assert "WA-SECRET-VALUE" not in json.dumps(body) and body["secrets_set"]["whatsapp_token"] is True
    mode = stat.S_IMODE(os.stat(tmp_path / "secrets.json").st_mode)
    assert mode == 0o600
    assert owner.put("/api/settings", json={"brand": {"gstin": "NOPE"}}).status_code == 422
    assert owner.put("/api/settings", json={"tax": {"rate": 99}}).status_code == 422
    assert owner.put("/api/settings", json={"hours": {"open": "25:00"}}).status_code == 422
    assert owner.put("/api/settings", json={"camera": {"source": "rtsp"}, "secrets": {"rtsp_url": "file:///etc/passwd"}}).status_code == 422


# --- WhatsApp, Telegram, email ---
def test_whatsapp_bill_is_sent_as_a_clean_template(owner, net):
    ready_channels(owner)
    b = owner.post("/api/bills", json={"items": [{"label": "Mango\nSorbet", "price": 90}], "payment": "upi", "phone": "9876543210"}).json()
    assert b["whatsapp_queued"] and b["wa_link"] is None
    owner.portal_ = None
    import anyio
    anyio.run(owner.app_.state.notify.pump)
    call = net.calls[-1]
    assert "/1234/messages" in call["url"] and call["auth"] == "Bearer WA-SECRET-VALUE"
    body = json.loads(call["body"])
    params = [p["text"] for p in body["template"]["components"][0]["parameters"]]
    assert body["to"] == "919876543210" and body["template"]["name"] == "bill_receipt"
    assert params[1] == b["bill_no"] and all(p and "\n" not in p for p in params)


def test_failed_sends_retry_then_give_up(owner, net, clock):
    import anyio
    ready_channels(owner)
    owner.post("/api/bills", json={"items": [{"label": "Mango", "price": 90}], "payment": "upi", "phone": "9876543210"})
    notify = owner.app_.state.notify
    net.status = 503
    anyio.run(notify.pump)
    row = owner.app_.state.store.q("SELECT * FROM outbox")[0]
    assert row["status"] == "queued" and row["attempts"] == 1 and row["next_at"] > clock()
    anyio.run(notify.pump)
    assert owner.app_.state.store.q("SELECT attempts FROM outbox")[0]["attempts"] == 1   # waits for its time
    net.status = 400
    clock.t += 31
    anyio.run(notify.pump)
    assert owner.app_.state.store.q("SELECT status FROM outbox")[0]["status"] == "failed"
    assert owner.get("/api/state").json()["outbox"]["failed"] == 1
    net.status = 200
    assert owner.post("/api/outbox/retry").json()["requeued"] == 1
    anyio.run(notify.pump)
    assert owner.app_.state.store.q("SELECT status FROM outbox")[0]["status"] == "sent"


def test_instant_alert_with_photo_and_no_spam(owner, net, clock):
    import anyio
    ready_channels(owner, alerts={"channels": ["telegram"]})
    jpg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/"
    owner.post("/api/vision/events", json={"kind": "phone", "snapshot": jpg})
    clock.t += 40
    owner.post("/api/vision/events", json={"kind": "phone"})   # same kind inside the cooldown: no second message
    anyio.run(owner.app_.state.notify.pump)
    urls = [c["url"] for c in net.calls]
    assert len(urls) == 1 and urls[0].endswith("/bottg/sendPhoto")
    clock.t += 700
    owner.app_.state.store.last_phone = -1e9
    owner.post("/api/vision/events", json={"kind": "phone"})
    anyio.run(owner.app_.state.notify.pump)
    assert len(net.calls) == 2


def test_alert_levels_and_switch(owner, net):
    import anyio
    ready_channels(owner, alerts={"channels": ["telegram"], "min_severity": "critical"})
    owner.post("/api/vision/events", json={"kind": "phone"})   # a warning: below the owner's chosen level
    anyio.run(owner.app_.state.notify.pump)
    assert net.calls == []
    owner.post("/api/iot/devices", json={"id": "freezer_09", "name": "Freezer Nine", "kind": "freezer"})
    owner.post("/api/iot/telemetry", json={"device_id": "freezer_09", "temp_c": -5})   # critical
    anyio.run(owner.app_.state.notify.pump)
    assert len(net.calls) == 1 and "Freezer Nine" in net.calls[0]["body"]


def test_email_report_really_goes_out_over_smtp(owner, tmp_path):
    import anyio
    got = []

    class Handler:
        async def handle_DATA(self, server, session, envelope):
            got.append(envelope)
            return "250 OK"

    import socket
    with socket.socket() as sk:
        sk.bind(("127.0.0.1", 0))
        port = sk.getsockname()[1]
    ctl = Controller(Handler(), hostname="127.0.0.1", port=port)
    ctl.start()
    try:
        owner.put("/api/settings", json={"owner": {"email": "owner@example.com"}, "smtp": {"host": "127.0.0.1", "port": port, "sender": "shop@example.com", "tls": "none"}})
        r = owner.post("/api/settings/test", json={"channel": "email"})
        assert r.json()["status"] == "sent", r.text
        assert owner.post("/api/owner/send-summary").status_code == 200
        anyio.run(owner.app_.state.notify.pump)
    finally:
        ctl.stop()
    assert len(got) == 2 and got[1].rcpt_tos == ["owner@example.com"]
    assert b"Daily summary" in got[1].content


# --- reports on a schedule ---
def test_eod_report_goes_once_and_catches_up(owner, net, clock):
    ready_channels(owner, reports={"channels": ["telegram"], "weekly": False, "monthly": False, "eod_time": "23:30"})
    owner.app_.state.reports.installed = clock() - 3600
    owner.post("/api/bills", json={"items": [{"label": "Mango", "price": 90}], "payment": "upi"})
    reports = owner.app_.state.reports
    assert reports.run_due() == []                      # 3 pm: not time yet
    clock.t += 9 * 3600                                 # midnight has passed: yesterday's digest is late
    assert reports.run_due() == ["eod:2026-12-10"]
    n = owner.app_.state.store.q("SELECT COUNT(*) n FROM outbox WHERE kind='report'")[0]["n"]
    assert reports.run_due() == []                      # never twice
    assert owner.app_.state.store.q("SELECT COUNT(*) n FROM outbox WHERE kind='report'")[0]["n"] == n
    text = json.loads(owner.app_.state.store.q("SELECT payload FROM outbox WHERE kind='report'")[0]["payload"])["text"]
    assert "Daily summary" in text and "₹90" in text and "1 bills" in text


def test_report_numbers(owner):
    for pay, price in (("cash", 100), ("upi", 150), ("upi", 50)):
        owner.post("/api/bills", json={"items": [{"label": "x", "price": price, "flavours": ["mango"]}], "payment": pay})
    r = owner.get("/api/owner/today").json()["report"]
    assert r["sales"]["bills"] == 3 and r["sales"]["sales"] == 300 and r["sales"]["avg"] == 100
    assert r["sales"]["by_payment"] == {"cash": 100, "upi": 200} and r["sales"]["top"][0]["name"] == "Alphonso Mango"


def test_no_report_before_install_and_none_without_channels(owner, clock):
    reports = owner.app_.state.reports
    clock.t += 24 * 3600 + 3600
    assert reports.run_due() == []   # nothing set up to send through


# --- spoken SOP ---
def make_bill(c):
    return c.post("/api/bills", json={"items": [{"label": "Mango", "price": 90}], "payment": "cash"}).json()["id"]


def test_full_script_scores_full_marks(owner, clock):
    sop, store = owner.app_.state.sop, owner.app_.state.store
    sop.ping()
    uid = owner.get("/api/public").json()["user"]["id"]
    for line in ("Welcome to Boomerang, what would you like?", "Would you like a waffle cone with that?", "That will be 90 rupees.", "UPI or cash?", "Thank you, have a nice day!"):
        clock.t += 2
        sop.hear(uid, line)
    bid = make_bill(owner)
    clock.t += 30
    sop.pending = [(0, bid)]
    sop.evaluate_due()
    r = store.q("SELECT * FROM sop_results")[0]
    assert r["score"] == 100 and store.q("SELECT kind FROM incidents") == []


def test_skipped_script_is_flagged_and_audio_is_never_stored(owner, clock):
    sop, store = owner.app_.state.sop, owner.app_.state.store
    sop.ping()
    uid = owner.get("/api/public").json()["user"]["id"]
    sop.hear(uid, "Hmm, that one is sold out today, my friend.")
    bid = make_bill(owner)
    clock.t += 30
    out = sop.evaluate(bid)
    assert out["score"] == 0
    inc = store.q("SELECT * FROM incidents WHERE kind='MISSED_SCRIPT'")[0]
    assert "greeting" in inc["detail"] and inc["staff_id"] == uid
    stored = json.dumps([store.q(f"SELECT * FROM {t}") for t in ("sop_events", "sop_results", "incidents")])
    assert "sold out" not in stored


def test_dead_microphone_is_reported_not_scored(owner, clock):
    store = owner.app_.state.store
    bid = make_bill(owner)
    clock.t += 30
    assert owner.app_.state.sop.evaluate(bid) is None
    assert [i["kind"] for i in store.q("SELECT kind FROM incidents")] == ["MIC_OFFLINE"]
    assert store.q("SELECT * FROM sop_results") == [] and store.q("SELECT * FROM checks WHERE checkpoint='hospitality'") == []


def test_counter_audio_endpoint_keeps_only_phrase_hits(owner):
    store = owner.app_.state.store
    owner.app_.state.concierge  # engine is FakeSpeech: it "hears" a sentence with no script phrases in it
    r = owner.post("/api/sop/listen", content=b"x" * 3000)
    assert r.status_code == 200 and r.json()["hits"] == []
    assert store.q("SELECT * FROM sop_events") == []
    assert owner.post("/api/sop/listen", content=b"x").status_code == 413


# --- opening and closing routines ---
def test_routine_missed_then_done(owner, clock):
    lists, store = owner.app_.state.lists, owner.app_.state.store
    store.ins("UPDATE settings SET v=? WHERE k='installed'", str(time.mktime((2026, 12, 9, 12, 0, 0, 0, 0, -1))))   # opened yesterday
    clock.t = time.mktime((2026, 12, 10, 10, 5, 0, 0, 0, -1))
    lists.tick()
    assert store.q("SELECT * FROM incidents") == []
    clock.t = time.mktime((2026, 12, 10, 10, 30, 0, 0, 0, -1))   # 10 minutes past the 20 minute grace
    lists.tick()
    assert [i["kind"] for i in store.q("SELECT kind FROM incidents")] == ["CHECKLIST_MISSED"]
    lists.tick()
    assert len(store.q("SELECT * FROM incidents")) == 1           # judged once a day
    items = owner.get("/api/checklists").json()["closing"]["items"]
    clock.t = time.mktime((2026, 12, 10, 23, 5, 0, 0, 0, -1))
    for i in items:
        assert owner.post("/api/checklists/tick", json={"kind": "closing", "item": i["text"]}).status_code == 200
    assert store.q("SELECT ok FROM checklist_eval WHERE kind='closing'")[0]["ok"] == 1
    assert owner.post("/api/checklists/tick", json={"kind": "closing", "item": "Made up"}).status_code == 422


# --- cold chain ---
def test_sensor_that_goes_silent_is_reported(owner, clock):
    store = owner.app_.state.store
    owner.post("/api/iot/devices", json={"id": "cabinet_09", "name": "Cabinet Nine", "kind": "cabinet"})
    owner.post("/api/iot/telemetry", json={"device_id": "cabinet_09", "temp_c": -13})
    store.sensor_watch()
    assert store.q("SELECT * FROM incidents") == []
    clock.t += 400
    store.sensor_watch()
    store.sensor_watch()
    assert [i["kind"] for i in store.q("SELECT kind FROM incidents")] == ["SENSOR_OFFLINE"]


# --- voice ---
def test_wake_phrase_is_forgiving_but_not_loose():
    for said in ("Hey Boomerang", "Heh boomerang.", "hey boom a rang", "Hey, boomer rang!", "boomerang"):
        assert wake(said)[0], said
    for said in ("I want mango", "hey bumper", "hey brother", "boom"):
        assert not wake(said)[0], said
    assert wake("Hey Boomerang, I want something nutty. No dairy.") == (True, "i want something nutty no dairy")


def test_speech_routes(owner):
    r = owner.post("/api/speech/listen?mode=wake", content=b"x" * 3000).json()
    assert r["wake"] is True and r["rest"] == "i want mango"
    assert owner.post("/api/speech/listen", content=b"x").status_code == 413
    v = owner.post("/api/speech/say", json={"text": "Hello"})
    assert v.status_code == 200 and v.headers["content-type"] == "audio/wav"


# --- camera ---
def test_camera_only_accepts_rtsp():
    for bad in ("file:///etc/passwd", "http://cam/stream", "rtsp://", "rtsp://cam/a b", "-i evil"):
        with pytest.raises(ValueError):
            cctv.valid_url(bad)
    cmd = cctv.command(cctv.valid_url("rtsp://user:pw@10.0.0.9:554/stream1"))
    assert "-protocol_whitelist" in cmd and "file" not in cmd[cmd.index("-protocol_whitelist") + 1].split(",")


def test_camera_stream_stops_ffmpeg_when_viewer_leaves():
    import asyncio

    async def go():
        bridge = cctv.Bridge()
        got = []
        async for chunk in bridge.stream(["python3", "-c", "import sys,time\nwhile True: sys.stdout.buffer.write(b'x'*1000); sys.stdout.flush(); time.sleep(.01)"]):
            got.append(chunk)
            if len(got) == 3:
                break
        return got

    assert len(asyncio.run(go())) == 3


def test_camera_route_needs_setup(owner):
    assert owner.get("/api/camera/stream").status_code == 404


def test_unbilled_kiosk_order_and_serve_flow(owner, clock):
    store = owner.app_.state.store
    o = order_through_kiosk(owner)
    owner.post("/api/serve", json={"order_id": o["id"]})
    b = owner.post("/api/bills", json={"order_id": o["id"], "payment": "cash"})
    assert b.status_code == 201 and store.q("SELECT status FROM handovers")[0]["status"] == "verified"
    o2 = order_through_kiosk(owner)
    clock.t += 21 * 60
    store.tick()
    store.tick()
    assert [i["kind"] for i in store.q("SELECT kind FROM incidents WHERE kind='ORDER_UNBILLED'")] == ["ORDER_UNBILLED"]
    assert owner.get("/api/bills").json()["bills"][0]["bill_no"].endswith("00001")


def test_kiosk_voice_does_not_count_as_staff_script(owner):
    sop, uid = owner.app_.state.sop, owner.get("/api/public").json()["user"]["id"]
    owner.post("/api/kiosk/speaking", json={"seconds": 3})
    assert sop.hear(uid, "Welcome to Boomerang, thank you") == []


def test_a_shop_installed_late_is_not_judged_for_earlier_hours(owner, clock):
    lists, store = owner.app_.state.lists, owner.app_.state.store
    clock.t = time.mktime((2026, 12, 10, 15, 0, 0, 0, 0, -1))   # installed at 3 pm, after the opening deadline
    lists.tick()
    assert store.q("SELECT * FROM incidents") == [] and store.q("SELECT * FROM checks WHERE checkpoint='routine'") == []


# --- languages, editing, payments, patterns ---
def kiosk(c, text, lang=None):
    return c.post("/api/kiosk/message", json={"text": text, **({"lang": lang} if lang else {})}).json()


def test_hindi_order_end_to_end(owner):
    r = kiosk(owner, "मुझे दो स्कूप आम वैफ़ल कोन में चाहिए", "hi")
    assert r["lang"] == "hi" and r["cart"]["total"] == 220 and "रुपये" in r["reply"]
    assert kiosk(owner, "हाँ")["cart"]["total"] == 235            # accepts the offered topping
    r = kiosk(owner, "ऑर्डर कन्फर्म कर दो")
    assert r["order"] and r["order"]["total"] == 235 and "रुपये" in r["reply"]


def test_hindi_allergy_is_never_guessed(owner):
    r = kiosk(owner, "मुझे मूंगफली से एलर्जी है", "hi")
    assert "peanuts" in r["cart"]["avoid"]
    r = kiosk(owner, "पीनट बटर दो")
    assert r["cart"]["items"] == [] and "मूंगफली" in r["reply"]
    r = kiosk(owner, "मुझे तिल से एलर्जी है")                     # sesame: no data, so no advice
    assert "स्टाफ" in r["reply"] and r["cart"]["items"] == []


def test_language_switch_by_voice_and_greeting(owner):
    assert "नमस्ते" in kiosk(owner, "hindi", "en")["reply"] or kiosk(owner, "hindi")["lang"] == "hi"
    assert kiosk(owner, "speak english")["lang"] == "en"
    g = owner.get("/api/kiosk/greeting?lang=hi").json()
    assert g["lang"] == "hi" and g["text"]


def test_edit_cart_without_breaking_allergies(owner):
    kiosk(owner, "I'm allergic to milk")
    kiosk(owner, "jamun sorbet in a cup")
    cart = owner.post("/api/kiosk/cart", json={"op": "scoops", "index": 0, "value": "2"}).json()["cart"]
    assert cart["total"] == 180 and len(cart["items"][0]["flavours"]) == 2
    r = owner.post("/api/kiosk/cart", json={"op": "topping", "index": 0, "value": "fudge"}).json()   # hot fudge has milk
    assert r["cart"]["items"][0]["toppings"] == [] and "milk" in r["reply"]
    r = owner.post("/api/kiosk/cart", json={"op": "topping", "index": 0, "value": "sprinkles"}).json()
    assert r["cart"]["total"] == 195
    assert owner.post("/api/kiosk/cart", json={"op": "undo"}).json()["cart"]["total"] == 180
    assert owner.post("/api/kiosk/cart", json={"op": "duplicate", "index": 0}).json()["cart"]["total"] == 360
    assert owner.post("/api/kiosk/cart", json={"op": "remove", "index": 0}).json()["cart"]["total"] == 180
    assert owner.post("/api/kiosk/cart", json={"op": "remove", "index": 9}).status_code == 200   # out of range is harmless
    assert owner.post("/api/kiosk/cart", json={"op": "nonsense"}).status_code == 422


def test_toppings_reach_the_bill_and_are_priced(owner):
    kiosk(owner, "mango in a waffle cone with sprinkles")
    order = kiosk(owner, "confirm")["order"]
    assert order["total"] == 40 + 90 + 15
    state = owner.get("/api/state").json()
    assert "sprinkles" in state["queue"][0]["items"][0]["label"].lower()


def test_sold_out_flavours_are_not_sold(owner):
    assert owner.put("/api/menu/soldout", json={"ids": ["mango", "nonsense"]}).status_code == 422
    assert owner.put("/api/menu/soldout", json={"ids": ["mango"]}).status_code == 200
    r = kiosk(owner, "one mango please")
    assert r["cart"]["items"] == [] and "finished for today" in r["reply"]
    assert owner.get("/api/menu").json()["soldout"] == ["mango"]
    assert "mango" not in [f for f in kiosk(owner, "something fruity")["cards"]]


def test_upi_id_is_checked_and_shown_for_the_qr(owner):
    assert owner.put("/api/settings", json={"payment": {"upi_id": "not a upi"}}).status_code in (409, 422)
    assert owner.put("/api/settings", json={"payment": {"upi_id": "boomerang@okbank", "payee": "Boomerang"}}).status_code == 200
    pay = owner.get("/api/public").json()["payment"]
    assert pay == {"upi_id": "boomerang@okbank", "payee": "Boomerang"}


def test_bill_preview_saves_nothing(owner):
    r = owner.post("/api/bills/preview", json={"items": [{"label": "Mango", "price": 180}], "payment": "upi"})
    assert r.status_code == 200 and "PREVIEW" in r.json()["html"] and r.json()["total"] == 180
    assert owner.get("/api/bills").json()["bills"] == []
    assert owner.post("/api/bills/preview", json={"items": [], "payment": "cash"}).status_code == 409


def test_club_stamps_and_reward(owner):
    for _ in range(9):
        o = order_through_kiosk(owner)
        owner.post("/api/bills", json={"order_id": o["id"], "payment": "cash", "phone": "9876543210"})
    o = order_through_kiosk(owner)
    r = owner.post(f"/api/kiosk/orders/{o['id']}/phone", json={"phone": "9876543210"}).json()
    assert r["visits"] == 10 and r["reward_due"] is True


def test_insights_wait_for_enough_sales_then_speak_plainly(owner, clock):
    assert owner.get("/api/owner/insights").json()["ready"] is False
    store = owner.app_.state.store
    for n in range(30):
        clock.t += 600
        store.create_bill([{"label": "Mango", "price": 90, "qty": 1, "flavours": ["mango"]}], "cash")
    for _ in range(4):
        store.incident("STAFF_PHONE_VIOLATION", "discipline", "warning", "Phone", "x", "live")
    r = owner.get("/api/owner/insights").json()
    assert r["ready"] and any("Phone use" in t for t in r["tips"]) and any("Busiest hour" in t for t in r["tips"])
    assert owner.post("/api/auth/logout").status_code in (200, 204)
    assert owner.get("/api/owner/insights").status_code == 401


def test_regional_orders_and_allergy_safety(owner):
    r = kiosk(owner, "மாம்பழம் இரண்டு ஸ்கூப் வாஃபிள் கோன்", "ta")            # Tamil: two mango in a waffle cone
    assert r["lang"] == "ta" and r["cart"]["items"][0]["container"] == "waffle" and "ரூபாய்" in r["reply"]
    owner.post("/api/kiosk/cart", json={"op": "clear"})
    r = kiosk(owner, "నాకు వేరుశెనగ అలెర్జీ", "te")                         # Telugu: peanut allergy
    assert "peanuts" in r["cart"]["avoid"]
    r = kiosk(owner, "పీనట్ బటర్")
    assert r["cart"]["items"] == []
    r = kiosk(owner, "ನನಗೆ ಎಳ್ಳು ಅಲರ್ಜಿ", "kn")                           # Kannada, sesame: no data, so no advice
    assert r["cart"]["items"] == [] and r["lang"] == "kn"
    assert kiosk(owner, "ഹലോ", "ml")["lang"] == "ml"


def test_every_language_pack_matches_english_placeholders():
    import re
    from scoopos import phrases as P
    for code, table in P.TABLE.items():
        if code in ("en", "hi"):
            continue
        for key, lines in table.items():
            allowed = set().union(*(re.findall(r"{(\w+)}", s) for s in P.EN.get(key, ["{avoid}{staff}"])))
            for line in lines:
                assert set(re.findall(r"{(\w+)}", line)) <= allowed, f"{code}.{key}: {line}"
        missing = set(P.EN) - set(table)
        assert missing <= {"both", "it_is", "waffle_tip"}, f"{code} lacks {missing}"


# ---- menu editor ----
def editor(c):
    return c.get("/api/menu/editor").json()


def test_menu_editor_prices_new_flavours_and_hiding(owner):
    m = editor(owner)
    assert len(m["flavours"]) == 28 and "milk" in m["allergens"]
    mango = next(f for f in m["flavours"] if f["id"] == "mango")
    mango["price"] = 120                                                       # price change reaches the customer menu and the cart
    m["flavours"].append(dict(name="Mango Kulfi", price=95, color="#F2B33D", vegan=False, allergens=["milk", "tree nuts"], tags=["fruity"], note="Slow-set", aliases=["kulfi"]))
    r = owner.put("/api/menu/editor", json=m)
    assert r.status_code == 200, r.text
    menu = owner.get("/api/menu").json()
    assert next(f for f in menu["flavours"] if f["id"] == "mango")["price"] == 120 and len(menu["flavours"]) == 29
    assert kiosk(owner, "one mango kulfi")["cart"]["items"][0]["flavours"] == ["mangokulfi"]   # the longer name wins over "mango"
    owner.post("/api/kiosk/cart", json={"op": "clear"})
    assert kiosk(owner, "one mango")["cart"]["total"] == 120
    owner.post("/api/kiosk/cart", json={"op": "clear"})
    kiosk(owner, "I am allergic to nuts")
    assert kiosk(owner, "mango kulfi")["cart"]["items"] == []                    # the new flavour's tree nuts are respected
    owner.post("/api/kiosk/reset")
    m = editor(owner)
    next(f for f in m["flavours"] if f["id"] == "jamun")["active"] = False   # hide, never delete: old bills keep their names
    assert owner.put("/api/menu/editor", json=m).status_code == 200
    assert "jamun" not in [f["id"] for f in owner.get("/api/menu").json()["flavours"]]
    assert not kiosk(owner, "jamun")["cart"]["items"]


def test_menu_editor_rejects_unsafe_edits_and_needs_owner(owner):
    base = editor(owner)

    def put(edit):
        m = json.loads(json.dumps(base))
        edit(m)
        return owner.put("/api/menu/editor", json=m)
    assert put(lambda m: m["flavours"][0].update(price=0)).status_code == 422
    assert put(lambda m: m["flavours"][0].update(price="abc")).status_code == 422
    assert put(lambda m: m["flavours"][0].update(allergens=["sesame"])).status_code == 422         # allergens we cannot reason about
    assert put(lambda m: m["flavours"][0].update(vegan=True, allergens=["milk"])).status_code == 422
    assert put(lambda m: m["flavours"][0].update(color="red")).status_code == 422
    assert put(lambda m: m["flavours"].pop()).status_code == 422                                   # dropped instead of hidden
    assert put(lambda m: [f.update(active=False) for f in m["flavours"]]).status_code == 422       # empty menu
    assert put(lambda m: m["flavours"][1].update(name=m["flavours"][0]["name"])).status_code == 422
    assert put(lambda m: m["toppings"].update(bogus=dict(name="X", price=5))).status_code == 422
    assert owner.get("/api/menu").json()["flavours"][0]["price"] == 90                              # nothing half-saved
    owner.post("/api/team", json={"name": "Asha", "pin": "1111"})
    owner.post("/api/auth/logout")
    asha = next(r for r in owner.get("/api/public").json()["roster"] if r["name"] == "Asha")
    owner.post("/api/auth/login", json={"staff_id": asha["id"], "pin": "1111"})
    assert owner.get("/api/menu/editor").status_code == 403 and owner.put("/api/menu/editor", json=base).status_code == 403


def test_menu_rename_drops_stale_hindi_name_and_edits_survive_restart(owner, tmp_path, clock, net):
    m = editor(owner)
    next(f for f in m["flavours"] if f["id"] == "mango")["name"] = "Kesar Mango"
    next(iter(m["containers"].values()))
    m["containers"]["waffle"]["price"] = 50
    assert owner.put("/api/menu/editor", json=m).status_code == 200
    assert "mango" not in owner.get("/api/menu").json()["names_hi"]
    http = httpx.AsyncClient(transport=httpx.MockTransport(net.handler))
    again = TestClient(create_app(tmp_path, background=False, clock=clock, speech=FakeSpeech(), http=http))   # a restart
    menu = again.get("/api/menu").json()
    assert next(f for f in menu["flavours"] if f["id"] == "mango")["name"] == "Kesar Mango" and menu["containers"]["waffle"]["price"] == 50


# ---- weight, cash and help ----
def test_weight_pricing_is_worked_out_by_the_server(owner):
    owner.put("/api/settings", json={"weight": {"per100g": 150, "tare_g": 30, "min_g": 50, "max_g": 1000}})
    sale = lambda g, fl=("mango",), **kw: owner.post("/api/bills", json={"items": [{"label": "x", "price": 1, "flavours": list(fl), "grams": g}], "payment": "upi", **kw})
    r = sale(280)                                                              # 250 g after the tub: 150 per 100 g
    assert r.status_code == 201 and r.json()["total"] == 375
    bill = owner.get(f"/api/bills/{r.json()['id']}").json()
    assert bill["items"][0]["net_g"] == 250 and "250 g" in bill["items"][0]["label"]    # the screen's price of Rs 1 was ignored
    assert sale(70).status_code == 409                                         # only 40 g of ice cream: under the minimum
    assert sale(1100).status_code == 409                                       # over the maximum
    assert sale(300, fl=("nope",)).status_code == 409
    assert sale(300, fl=()).status_code == 409
    editor_ = editor(owner)
    next(f for f in editor_["flavours"] if f["id"] == "fig")["per100g"] = 220
    owner.put("/api/menu/editor", json=editor_)
    assert sale(130, fl=("mango", "fig")).json()["total"] == 220                # a mix is charged at its dearest flavour
    owner.put("/api/menu/soldout", json={"ids": ["mango"]})
    assert sale(300).status_code == 409
    owner.put("/api/settings", json={"weight": {"enabled": False}})
    assert sale(300, fl=("fig",)).status_code == 409


def test_cash_change_is_recorded_and_checked(owner):
    item = [{"label": "Mango", "price": 90}]
    short = owner.post("/api/bills", json={"items": item, "payment": "cash", "tendered": 50})
    assert short.status_code == 409 and "short" in short.json()["detail"]
    assert owner.post("/api/bills", json={"items": item, "payment": "upi", "tendered": 100}).status_code == 409
    r = owner.post("/api/bills", json={"items": item, "payment": "cash", "tendered": 100})
    assert r.status_code == 201 and r.json()["change"] == 10
    assert "Change  Rs 10" in owner.get(f"/api/bills/{r.json()['id']}/text").text
    assert owner.post("/api/bills", json={"items": item, "payment": "cash"}).json()["change"] is None     # exact cash, nothing recorded


def test_kiosk_help_button_reaches_the_counter_once(owner, clock):
    assert owner.post("/api/kiosk/help").status_code == 200 and owner.post("/api/kiosk/help").status_code == 200
    calls = owner.get("/api/help").json()
    assert len(calls) == 1                                                     # two quick taps are one call
    owner.post(f"/api/help/{calls[0]['id']}/done")
    assert owner.get("/api/help").json() == []


def test_menu_clusters_follow_the_menu(owner):
    cl = {c["id"]: c["ids"] for c in owner.get("/api/menu").json()["clusters"]}
    assert "trending" not in cl and "mango" in cl["fruity"] and "litchi" in cl["dairyfree"] and "unicorn" in cl["kids"]
    owner.put("/api/menu/soldout", json={"ids": ["unicorn"]})
    assert "unicorn" not in {i for ids in owner.get("/api/menu").json()["clusters"] for i in ids["ids"]}


def test_cash_drawer_open_close_and_mismatch_alert(owner):
    assert owner.post("/api/drawer", json={"kind": "close", "amount": 500}).status_code == 409      # no opening float yet
    assert owner.post("/api/drawer", json={"kind": "open", "amount": 1000}).status_code == 200
    assert owner.post("/api/drawer", json={"kind": "open", "amount": 900}).status_code == 409       # counted once a day
    owner.post("/api/bills", json={"items": [{"label": "Mango", "price": 90}], "payment": "cash"})
    owner.post("/api/bills", json={"items": [{"label": "Mango", "price": 90}], "payment": "upi"})   # UPI never enters the drawer
    d = owner.get("/api/drawer").json()
    assert d["cash_sales"] == 90 and d["expected"] == 1090
    r = owner.post("/api/drawer", json={"kind": "close", "amount": 1000, "note": "gave change twice"})
    assert r.json()["close"]["diff"] == -90
    assert any(i["kind"] == "CASH_MISMATCH" and "short" in i["title"] for i in owner.get("/api/state").json()["report"]["incidents"])
    assert owner.post("/api/drawer", json={"kind": "close", "amount": 1090}).status_code == 409


def test_new_items_work_in_other_languages_and_new_cones_do_not_crash(owner):
    r = kiosk(owner, "मुझे एक लीची चाहिए", "hi")
    assert r["cart"]["items"][0]["flavours"] == ["litchi"] and r["cart"]["total"] == 90
    owner.post("/api/kiosk/cart", json={"op": "clear"})
    r = kiosk(owner, "மூன்று கொய்யா ஸ்கூப் சாக்லேட் கோன்", "ta")
    assert r["cart"]["items"][0]["flavours"][0] == "guava"
    owner.post("/api/kiosk/cart", json={"op": "container", "index": 0, "value": "choco"})            # no KeyError in Hindi or Tamil
    owner.post("/api/kiosk/cart", json={"op": "container", "index": 0, "value": "kidscup"})
    owner.post("/api/kiosk/cart", json={"op": "clear"})
    r = kiosk(owner, "కుకీస్ అండ్ క్రీమ్ రోజ్ ఎసెన్స్", "te")
    assert r["cart"]["items"][0]["flavours"] == ["cookies"] and r["cart"]["items"][0]["toppings"] == ["rose_e"]
    owner.post("/api/kiosk/cart", json={"op": "clear"})
    assert kiosk(owner, "one mango in a chocolate dipped cone", "en")["cart"]["items"][0]["container"] == "choco"


PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 300


def test_menu_photos_owner_only_and_safe(owner):
    put = lambda path, data, ct="image/png": owner.put(path, content=data, headers={"content-type": ct})
    assert put("/api/menu/image/flavour/mango", PNG).status_code == 200
    mango = next(f for f in owner.get("/api/menu").json()["flavours"] if f["id"] == "mango")
    assert mango["image"].startswith("/api/menu/image/flavour/mango?v=")
    got = owner.get("/api/menu/image/flavour/mango")                           # the kiosk shows it without signing in
    assert got.status_code == 200 and got.headers["content-type"] == "image/png" and got.headers["x-content-type-options"] == "nosniff"
    assert put("/api/menu/image/flavour/mango", b"<svg onload=alert(1)>" + b"x" * 300).status_code == 415   # SVG can carry script
    assert put("/api/menu/image/flavour/mango", PNG + b"0" * 900_000).status_code == 413
    assert put("/api/menu/image/flavour/..%2Fsecrets", PNG).status_code in (404, 405)
    assert put("/api/menu/image/flavour/nosuch", PNG).status_code == 404
    assert put("/api/menu/image/topping/rose_e", b"RIFF\x00\x00\x00\x00WEBP" + b"0" * 300, "image/webp").status_code == 200
    assert put("/api/menu/image/flavour/mango", b"\xff\xd8\xff" + b"0" * 300, "image/jpeg").status_code == 200   # a new photo replaces the old
    assert owner.get("/api/menu/image/flavour/mango").headers["content-type"] == "image/jpeg"
    owner.post("/api/team", json={"name": "Asha", "pin": "1111"})
    owner.post("/api/auth/logout")
    assert owner.put("/api/menu/image/flavour/mango", content=PNG).status_code in (401, 403)       # signed out: refused
    asha = next(r for r in owner.get("/api/public").json()["roster"] if r["name"] == "Asha")
    owner.post("/api/auth/login", json={"staff_id": asha["id"], "pin": "1111"})
    assert owner.put("/api/menu/image/flavour/mango", content=PNG).status_code == 403              # staff cannot change pictures
    assert owner.delete("/api/menu/image/flavour/mango").status_code == 403


def test_owner_summary_includes_the_cash_drawer(owner):
    today = lambda: owner.get("/api/owner/today").json()
    owner.post("/api/bills", json={"items": [{"label": "Mango", "price": 90}], "payment": "cash"})
    assert today()["report"]["cash"]["missing"] and "not counted at closing" in today()["text"]   # sales but no count: the owner is told
    owner.post("/api/drawer", json={"kind": "open", "amount": 1000})
    owner.post("/api/drawer", json={"kind": "close", "amount": 1090})
    r = today()
    assert r["report"]["cash"]["counted"] == 1 and not r["report"]["cash"]["off"] and "Cash drawer matched" in r["text"]


def test_allergen_signoff_is_per_item_and_voids_on_change(owner):
    rows = owner.get("/api/menu/allergens").json()
    assert rows and not any(r["verified"] for r in rows) and owner.get("/api/owner/today").json()["allergen_unverified"] == len(rows)
    sheet = owner.get("/api/menu/allergen-sheet")
    assert sheet.status_code == 200 and "Belgian Dark Chocolate" in sheet.text and "Signature" in sheet.text
    r = owner.post("/api/menu/allergens/verify", json={"items": [{"kind": "flavour", "id": "mango"}, {"kind": "topping", "id": "fudge"}]})
    assert r.status_code == 200 and {(x["id"]) for x in r.json() if x["verified"]} == {"mango", "fudge"}
    assert next(x for x in r.json() if x["id"] == "mango")["by"] == "Ravi"
    assert owner.post("/api/menu/allergens/verify", json={"items": [{"kind": "flavour", "id": "../x"}]}).status_code == 422
    assert owner.post("/api/menu/allergens/verify", json={"items": []}).status_code == 422
    m = editor(owner)
    next(f for f in m["flavours"] if f["id"] == "mango")["allergens"] = ["tree nuts"]               # changing the claim voids the sign-off
    owner.put("/api/menu/editor", json=m)
    after = {x["id"]: x for x in owner.get("/api/menu/allergens").json()}
    assert not after["mango"]["verified"] and after["fudge"]["verified"]
    owner.post("/api/team", json={"name": "Asha", "pin": "1111"})
    owner.post("/api/auth/logout")
    asha = next(r for r in owner.get("/api/public").json()["roster"] if r["name"] == "Asha")
    owner.post("/api/auth/login", json={"staff_id": asha["id"], "pin": "1111"})
    assert owner.get("/api/menu/allergen-sheet").status_code == 403 and owner.post("/api/menu/allergens/verify", json={"items": [{"kind": "flavour", "id": "mango"}]}).status_code == 403


def test_kiosk_tub_is_an_estimate_until_the_scale_decides(owner):
    owner.put("/api/settings", json={"weight": {"per100g": 150, "tare_g": 0}})
    o = owner.post("/api/kiosk/tub", json={"flavours": ["mango", "jamun"], "size_g": 500}).json()
    assert o["total"] == 750
    queue = owner.get("/api/state").json()["queue"]
    assert queue[0]["items"][0]["weigh"] is True
    unweighed = owner.post("/api/bills", json={"order_id": o["id"], "payment": "upi"})
    assert unweighed.status_code == 409 and "Weigh" in unweighed.json()["detail"]
    preview = owner.post("/api/bills/preview", json={"order_id": o["id"], "payment": "upi", "weights": {"0": 420}}).json()
    assert preview["total"] == 630                                                      # 420 g, not the 500 g estimate
    r = owner.post("/api/bills", json={"order_id": o["id"], "payment": "cash", "weights": {"0": 420}, "tendered": 700})
    assert r.status_code == 201 and r.json()["total"] == 630 and r.json()["change"] == 70
    owner.post("/api/kiosk/message", json={"text": "I am allergic to nuts"})
    assert owner.post("/api/kiosk/tub", json={"flavours": ["kesarpista"], "size_g": 250}).status_code == 409     # the allergy told earlier still applies
    assert owner.post("/api/kiosk/tub", json={"flavours": ["nope"], "size_g": 250}).status_code == 409
    assert owner.post("/api/kiosk/tub", json={"flavours": ["mango"], "size_g": 300}).status_code == 422
