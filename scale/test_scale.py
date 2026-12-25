"""Pretends to be the weighing machine, for trying the screens without one. The staff screen shows "Test scale" while it runs.

    python scale/test_scale.py 217          put 217 g on the scale and hold it
    python scale/test_scale.py 217 0 340    each weight for 8 seconds, one after another
"""
import json
import random
import sys
import time
import urllib.request

URL = "http://127.0.0.1:8000/api/scale"


def send(grams: int, steady: bool):
    body = json.dumps({"grams": grams, "steady": steady, "test": True}).encode()
    urllib.request.urlopen(urllib.request.Request(URL, body, {"Content-Type": "application/json"}), timeout=3).close()


def main(weights: list[int]):
    now = 0
    while weights:
        goal = weights.pop(0)
        while now != goal:      # ice cream goes in a scoop at a time
            step = max(1, abs(goal - now) // 5) if goal > now else abs(goal - now)
            now += step if goal > now else -step
            send(max(0, now + random.randint(-2, 2)), False)
            time.sleep(.16)
        until = time.time() + 8
        while time.time() < until or not weights:
            send(goal, True)
            time.sleep(.4)


if __name__ == "__main__":
    try:
        main([int(a) for a in sys.argv[1:]] or [217])
    except KeyboardInterrupt:
        pass
