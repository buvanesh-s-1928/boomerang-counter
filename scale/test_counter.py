"""Checks what the reader tells the counter.   python -m pytest scale/test_counter.py"""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

from weight_reader import Counter, Reading

OK, BAD = Reading("217", 1), Reading("2?7", 0)


def test_live_then_steady():
    c = Counter("", "g")
    assert c.message(OK, None, 0) == {"grams": 217, "steady": False}
    assert c.message(OK, "217", 1) == {"grams": 217, "steady": True}


def test_kilograms_become_grams():
    assert Counter("", "kg").message(Reading("0.452", 1), "0.452", 0)["grams"] == 452


def test_one_unclear_picture_is_ignored_but_a_second_of_them_is_not():
    c = Counter("", "g")
    c.message(OK, None, 0)
    assert c.message(BAD, None, .5) == {"grams": 217, "steady": False}
    assert c.message(BAD, None, 1.2) == {"grams": None, "steady": False}


def test_sends_changes_at_once_and_repeats_every_second():
    got = []

    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            got.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            self.send_response(204)
            self.end_headers()

        def log_message(self, *a):
            pass

    s = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    c = Counter(f"http://127.0.0.1:{s.server_port}", "g")
    for now in (0, .2, .4, .6, 1.1):
        c.tell(OK, None, now)
    assert len(got) == 2                      # the first, and the reminder a second later
    c.tell(OK, "217", 1.3)
    assert got[-1] == {"grams": 217, "steady": True}
    s.shutdown()


def test_keeps_going_when_the_counter_is_off():
    c = Counter("http://127.0.0.1:9", "g")
    c.tell(OK, None, 0)
    assert c.down and c.sent is None
