import pytest

from scoopos.voice import Concierge


@pytest.fixture
def c():
    return Concierge(lambda items, total, offered, upsold: {"token": "A1"}, lambda lang: "cold")


def say(c, *lines):
    r = None
    for line in lines:
        r = c.handle(line)
    return r


def cart(r):
    return [(i["flavours"], i["container"], i["toppings"]) for i in r["cart"]["items"]]


def test_polite_and_filler_words(c):
    r = say(c, "uh could you please get me a double scoop of mango in a waffle cone")
    assert cart(r) == [(["mango", "mango"], "waffle", [])]


def test_synonyms_and_misspellings(c):
    assert cart(say(c, "I'll take a kaapi"))[0][0] == ["coffee"]
    c.reset()
    assert cart(say(c, "one anjeer"))[0][0] == ["fig"]
    c.reset()
    assert cart(say(c, "a biscuit one"))[0][0] == ["cookies"]


def test_instead_of_and_change_to(c):
    say(c, "mango")
    r = say(c, "no wait, vanilla instead of mango")
    assert cart(r)[0][0] == ["vanilla"]
    r = say(c, "change vanilla to pista")
    assert cart(r)[0][0] == ["kesarpista"]
    r = say(c, "not the pista, the fig")
    assert cart(r)[0][0] == ["fig"]


def test_negation_removes_not_adds(c):
    say(c, "mango cone")
    assert cart(say(c, "add sprinkles"))[0][2] == ["sprinkles"]
    assert cart(say(c, "hold the sprinkles"))[0][2] == []
    r = say(c, "I don't want vanilla")
    assert cart(r) == [(["mango"], "cone", [])] and "vanilla" not in str(cart(r))
    r = say(c, "no cone")
    assert cart(r)[0][1] == "cup"


def test_no_topping_in_the_same_sentence(c):
    r = say(c, "mango cone, no sprinkles")
    assert cart(r) == [(["mango"], "cone", [])] and c.session.topping_asked


def test_numbers_make_separate_servings(c):
    r = say(c, "two vanilla and one strawberry in cups")
    assert cart(r) == [(["vanilla"], "cup", []), (["vanilla"], "cup", []), (["strawberry"], "cup", [])]
    c.reset()
    assert cart(say(c, "three scoops of vanilla"))[0][0] == ["vanilla"] * 3


def test_ordinals_and_scoop_changes(c):
    say(c, "mango in a cup", "and a vanilla cup")
    r = say(c, "put sprinkles on the first one")
    assert cart(r)[0][2] == ["sprinkles"] and cart(r)[1][2] == []
    r = say(c, "make the second one a cone")
    assert cart(r)[1][1] == "cone"
    r = say(c, "one more scoop")
    assert len(cart(r)[1][0]) == 2
    r = say(c, "remove the first one")
    assert len(cart(r)) == 1


def test_wait_does_not_undo(c):
    say(c, "mango cup")
    r = say(c, "wait, add a vanilla cup")
    assert len(cart(r)) == 2


def test_questions(c):
    assert "120" in say(c, "how much is the fig")["reply"]
    r = say(c, "what is the cheapest")
    assert "70" in r["reply"] and r["cards"]
    say(c, "mango cup")
    r = say(c, "what's in my order")
    assert "Mango" in r["reply"] and "90" in r["reply"]


def test_allergy_still_wins_over_every_phrase(c):
    say(c, "I'm allergic to nuts")
    r = say(c, "gimme a hazelnut")
    assert cart(r) == [] and "tree nuts" in r["reply"]
    r = say(c, "nothing with peanuts please")
    assert cart(r) == []
    say(c, "dark in a cup")
    r = say(c, "hazelnut instead of dark")
    assert cart(r)[0][0] == ["dark"] and "tree nuts" in r["reply"]


def test_chocolate_is_a_taste_not_a_wrong_scoop(c):
    say(c, "mango cone")
    r = say(c, "two scoops of chocolate in a cup")
    assert cart(r)[0] == (["mango"], "cone", [])   # the mango is untouched
    assert c.session.suggested


def test_never_mind(c):
    say(c, "mango cup")
    assert "No problem" in say(c, "never mind")["reply"] and len(c.session.cart) == 1
