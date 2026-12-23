import base64
import time

import pytest
from fastapi.testclient import TestClient

from scoopos import rules
from scoopos.main import create_app
from scoopos.menu import BY_ID
from scoopos.store import Store
from scoopos.voice import Concierge


class Clock:
    def __init__(self):
        self.t = time.mktime((2026, 12, 10, 15, 0, 0, 0, 0, -1))

    def __call__(self):
        return self.t


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def store(tmp_path, clock):
    return Store(tmp_path, clock=clock, billing_window=60, demo=True)


def kinds(s):
    return [i["kind"] for i in s.q("SELECT kind FROM incidents WHERE source!='sample' ORDER BY id")]


# --- scoring ---
def test_score_is_weighted_and_skips_unchecked():
    r = rules.score({"billing": (1, 2), "greeting": (4, 4)})
    assert r["total"] == round((50 * 25 + 100 * 15) / 40)
    assert rules.score({})["total"] is None
    assert sum(w for _, w in rules.CHECKPOINTS.values()) == 100


def test_dismissed_incident_leaves_score_and_leakage(store, clock):
    before = store.report()
    store.handover("x", 100)
    clock.t += 61
    store.tick()
    after = store.report()
    assert after["total"] < before["total"] and after["kpis"]["leakage"] == 100
    iid = store.q("SELECT MAX(id) m FROM incidents")[0]["m"]
    store.review(iid, "dismissed")
    assert store.report()["total"] == before["total"] and store.report()["kpis"]["leakage"] == 0


# --- billing ---
def test_bill_before_or_after_handover_matches(store, clock):
    store.bill(90); clock.t += 5; store.handover()
    store.handover(); clock.t += 59; store.bill(90)
    clock.t += 100; store.tick()
    assert kinds(store) == []


def test_one_bill_matches_one_handover(store, clock):
    store.bill(90); store.handover(); store.handover()
    clock.t += 61; store.tick(); store.tick()
    assert kinds(store) == ["UNBILLED_HANDOVER"]


def test_late_bill_does_not_match(store, clock):
    store.handover(); clock.t += 61; store.bill(90); store.tick()
    assert kinds(store) == ["UNBILLED_HANDOVER"]


def test_order_cannot_be_billed_twice(store):
    o = store.place_order([], 100)
    store.bill(100, order_id=o["id"])
    with pytest.raises(ValueError):
        store.bill(100, order_id=o["id"])


# --- greeting and discipline ---
def test_greeting_sla(store, clock):
    store.enter(); clock.t += 6; store.greet()
    assert kinds(store) == []
    store.enter(); clock.t += 11; store.tick()
    assert kinds(store) == ["LATE_GREETING"] and store.greet() is None


def test_phone_cooldown(store, clock):
    assert store.phone("live")
    assert store.phone("live") is None
    clock.t += 31
    assert store.phone("live")


def test_old_snapshots_are_deleted(store, clock):
    iid = store.phone("live", b"\xff\xd8\xff")
    clock.t += 8 * 86400
    store.purge_snapshots()
    assert not (store.snaps / f"{iid}.jpg").exists()


# --- cold chain ---
@pytest.mark.parametrize("kind,temp,level", [
    ("cabinet", -13.5, "ideal"), ("cabinet", -12, "ideal"), ("cabinet", -11, "watch"), ("cabinet", -10.5, "watch"),
    ("cabinet", -10.4, "warning"), ("cabinet", -8.4, "warning"), ("cabinet", -8, "warning"), ("cabinet", -7.6, "critical"),
    ("cabinet", -16, "watch"), ("freezer", -20, "ideal"), ("freezer", -15.9, "warning"), ("freezer", -13.9, "critical")])
def test_thermal_levels(kind, temp, level):
    assert rules.thermal_level(kind, temp) == level


def test_one_alert_per_level_rise(store):
    for t in (-13, -10, -9.9, -7, -7.1, -9, -13, -10):
        store.telemetry("cabinet_01", t)
    sev = [r["severity"] for r in store.q("SELECT severity FROM incidents WHERE source!='sample' ORDER BY id")]
    assert sev == ["warning", "critical", "warning"]


def test_sensor_goes_offline(store, clock):
    store.telemetry("cabinet_01", -13)
    assert store.devices()[0]["online"]
    clock.t += 31
    assert not store.devices()[0]["online"] and "can't read" in store.freshness()


# --- voice ---
@pytest.fixture
def bot(store):
    return Concierge(store.place_order, store.freshness)


def test_pitch_script(bot):
    r = bot.handle("Hey Scoop, I want something nutty and not too sweet, no dairy")
    assert r["cards"] == ["dark", "hazelnut"] and "staff" in r["reply"]
    assert bot.handle("Yes please")["cart"]["total"] == 200
    assert bot.handle("Yes, waffle cone")["cart"]["total"] == 240
    r = bot.handle("Confirm.")
    assert r["order"]["total"] == 240 and r["cart"]["items"] == []


def test_order_by_name_and_decline_cone(bot):
    bot.handle("double scoop of mango please")
    assert bot.handle("no, thanks")["cart"]["total"] == 180
    assert bot.handle("yes")["order"]["total"] == 180


def test_prompt_after_recommendation(bot):
    bot.handle("something fruity")
    assert bot.handle("make it a double scoop in a waffle cone")["cart"]["items"][0]["container"] == "waffle"


@pytest.mark.parametrize("said", ["I'm allergic to nuts", "no nuts please", "nut-free please", "I have a nut allergy",
                                  "what do you have for someone with a nut allergy?"])
def test_nut_allergy_is_respected_for_whole_order(bot, said):
    for card in bot.handle(said)["cards"]:
        assert not {"tree nuts", "peanuts"} & set(BY_ID[card]["allergens"])
    r = bot.handle("add kesar pista")
    assert r["cart"]["items"] == [] and "haven't added" in r["reply"]


def test_gluten_allergy_blocks_cone(bot):
    bot.handle("I am allergic to gluten")
    r = bot.handle("add mango")
    assert "waffle" not in r["reply"]
    assert bot.handle("put it in a waffle cone")["cart"]["items"][0]["container"] == "cup"


@pytest.mark.parametrize("said", ["I'm allergic to sesame", "I'm allergic to milk and sesame", "I have a mustard allergy"])
def test_unknown_allergy_is_never_guessed(bot, said):
    r = bot.handle(said)
    assert "can't say" in r["reply"] and r["cards"] == []


def test_allergen_question(bot):
    r = bot.handle("does the vanilla contain egg?")
    assert "egg" in r["reply"] and "staff" in r["reply"] and r["cart"]["items"] == []


def test_empty_confirm(bot):
    assert bot.handle("confirm")["order"] is None


# --- API ---
