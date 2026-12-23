"""Fills a head office with SAMPLE branches and 30 days of made-up numbers, for the pitch. Never run this on a real head office.

    python -m scoopos.hq_demo http://localhost:8002 owner-name owner-password
"""
import json
import random
import sys
from datetime import date, timedelta

import httpx

TREE = {"South": {"Chennai": ["Adyar", "T Nagar", "Velachery"], "Bengaluru": ["Indiranagar", "Koramangala"]},
        "North": {"Delhi": ["Connaught Place", "Saket"], "Jaipur": ["C Scheme"]}}
STAFF = ["Asha", "Ravi", "Meena", "Karan", "Divya", "Imran", "Lakshmi", "Arjun"]


def main(base: str, name: str, pw: str):
    c = httpx.Client(base_url=base, timeout=20)
    if c.get("/api/hq/me").json()["setup_needed"]:
        c.post("/api/hq/setup", json={"name": name, "password": pw})
    c.post("/api/hq/login", json={"name": name, "password": pw}).raise_for_status()
    rnd, keys, n = random.Random(7), {}, 0
    for region, districts in TREE.items():
        rid = c.post("/api/hq/tree", json={"kind": "region", "name": region}).json()["id"]
        for district, branches in districts.items():
            did = c.post("/api/hq/tree", json={"kind": "district", "name": district, "parent_id": rid}).json()["id"]
            for b in branches:
                keys[b] = c.post("/api/hq/tree", json={"kind": "branch", "name": b, "parent_id": did, "city": district}).json()["branch_key"]
    for b, key in keys.items():
        base_sales, sop, drift = rnd.randint(9000, 26000), rnd.uniform(66, 96), rnd.uniform(-.004, .012)
        team = rnd.sample(STAFF, 3)
        days = []
        for ago in range(29, -1, -1):
            d = date.today() - timedelta(ago)
            sales = int(base_sales * (1 + drift * (29 - ago)) * rnd.uniform(.8, 1.25) * (1.3 if d.weekday() >= 4 else 1))
            bills = max(5, sales // rnd.randint(95, 130))
            off = rnd.random() < .06
            days.append({"day": d.isoformat(), "sales": sales, "bills": bills, "avg": sales / bills, "voids": rnd.randint(0, 2), "void_amount": rnd.choice([0, 0, 90, 180]), "orders": bills,
                         "addon_orders": int(bills * rnd.uniform(.2, .5)), "sop": min(100, max(40, sop + rnd.uniform(-6, 6))), "alerts": rnd.randint(0, 3), "critical": int(rnd.random() < .05),
                         "routines_done": rnd.choice([2, 2, 2, 1]), "routines_total": 2, "cash": {"counted": 1, "diff": -rnd.choice([60, 120]) if off else 0, "off": off, "missing": False},
                         "checkpoints": [{"key": k, "name": k.title(), "score": min(100, max(30, sop + rnd.uniform(-15, 10)))} for k in ("greeting", "ordering", "billing", "hospitality")],
                         "hours": {str(h): sales * w for h, w in ((13, .15), (16, .2), (19, .35), (21, .3))}, "top": [],
                         "staff": [{"name": s, "bills": bills // 3, "sales": sales // 3 * rnd.uniform(.7, 1.3), "script": rnd.randint(55, 98)} for s in team]})
        r = c.post("/api/ingest", content=json.dumps({"days": days[-7:]}), headers={"authorization": "Bearer " + key})
        for i in range(0, 23, 7):   # 7 days per request is the limit
            c.post("/api/ingest", content=json.dumps({"days": days[i:i + 7]}), headers={"authorization": "Bearer " + key})
        n += 1
    print(f"Added {n} sample branches.")


if __name__ == "__main__":
    main(*sys.argv[1:4])
