"""Plain-language patterns from the last weeks of real sales and alerts: when it is busy, when phones come out, what sells."""
import json
from collections import Counter
from datetime import datetime

MIN_BILLS = 20


def hour_label(h: int) -> str:
    return f"{(h % 12) or 12} {'am' if h < 12 else 'pm'}"


def span(h: int) -> str:
    return f"{hour_label(h)} to {hour_label(h + 1)}"


def build(store, days: int = 30) -> dict:
    since = store.clock() - days * 86400
    bills = store.q("SELECT ts,total,phone,items FROM bills WHERE status='paid' AND ts>?", since)
    hours = [{"hour": h, "bills": 0, "sales": 0, "phone": 0, "empty": 0, "late": 0} for h in range(24)]
    weekday = [0] * 7
    for b in bills:
        d = datetime.fromtimestamp(b["ts"])
        hours[d.hour]["bills"] += 1
        hours[d.hour]["sales"] += b["total"]
        weekday[d.weekday()] += b["total"]
    for i in store.q("SELECT ts,kind FROM incidents WHERE ts>? AND source!='sample'", since):
        h = hours[datetime.fromtimestamp(i["ts"]).hour]
        key = {"STAFF_PHONE_VIOLATION": "phone", "EMPTY_COUNTER": "empty", "LATE_GREETING": "late"}.get(i["kind"])
        if key:
            h[key] += 1
    orders = store.q("SELECT upsold FROM orders WHERE source='kiosk' AND ts>? AND status!='cancelled'", since)
    flavours: Counter = Counter()
    for b in bills:
        try:
            for it in json.loads(b["items"] or "[]"):
                for f in dict.fromkeys(it.get("flavours", [])):
                    flavours[f] += 1
        except (ValueError, TypeError):
            pass
    phones = Counter(b["phone"] for b in bills if b["phone"])
    out = {"days": days, "hours": hours, "weekday": weekday, "bills": len(bills), "ready": len(bills) >= MIN_BILLS,
           "repeat_pct": round(100 * sum(1 for n in phones.values() if n > 1) / len(phones)) if phones else None,
           "addon_pct": round(100 * sum(o["upsold"] for o in orders) / len(orders)) if len(orders) >= 5 else None,
           "tips": []}
    if not out["ready"]:
        out["tips"] = [f"Patterns appear after about {MIN_BILLS} bills. You have {len(bills)} so far."]
        return out
    tips = out["tips"]
    busy = sorted(hours, key=lambda h: -h["bills"])
    peak = busy[0]
    tips.append(f"Busiest hour: {span(peak['hour'])}, with {round(peak['bills'] / days, 1)} bills a day on average. Keep your fastest people at the counter then.")
    quiet = [h for h in hours if 0 < h["bills"] <= max(1, peak["bills"] // 5)]
    if quiet:
        q = min(quiet, key=lambda h: h["bills"])
        tips.append(f"Quietest hour: {span(q['hour'])}. Use it for restocking, cleaning and training.")
    phone_total = sum(h["phone"] for h in hours)
    if phone_total >= 3:
        worst = max(hours, key=lambda h: h["phone"])
        share = round(100 * worst["phone"] / phone_total)
        in_rush = worst["bills"] >= peak["bills"] // 2
        tips.append(f"Phone use at the counter clusters around {span(worst['hour'])} ({share}% of {phone_total} alerts). "
                    + ("That is a busy hour, so customers see it. Talk to the team." if in_rush else "That hour is quiet, so give it a task to do instead."))
    empty_total = sum(h["empty"] for h in hours)
    if empty_total >= 2:
        worst = max(hours, key=lambda h: h["empty"])
        tips.append(f"The counter was left empty most around {span(worst['hour'])} ({empty_total} times in {days} days). Stagger breaks away from it.")
    names = {"dark": "Belgian Dark Chocolate", "hazelnut": "Roasted Hazelnut", "kesarpista": "Kesar Pista", "mango": "Alphonso Mango", "coconut": "Tender Coconut", "strawberry": "Mahabaleshwar Strawberry",
             "vanilla": "Madagascar Vanilla", "butterscotch": "Butterscotch Crunch", "coffee": "Filter Coffee", "jamun": "Jamun Sorbet", "peanut": "Peanut Butter Fudge", "almond": "Sugar-free Almond"}
    if flavours:
        top = flavours.most_common(2)
        tips.append("Best sellers: " + ", ".join(f"{names.get(f, f)} ({n})" for f, n in top) + ". Keep them stocked and near the front.")
        sold = set(flavours)
        slow = [names[f] for f in names if f not in sold]
        if slow:
            tips.append(f"Not ordered in {days} days: {', '.join(slow[:3])}. Consider a tasting offer or dropping them.")
    if out["repeat_pct"] is not None:
        tips.append(f"{out['repeat_pct']}% of customers who gave a number came back. The Boomerang Club reward is how you grow that.")
    if sum(weekday):
        best = max(range(7), key=lambda d: weekday[d])
        worst_d = min(range(7), key=lambda d: weekday[d])
        names_d = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
        if best != worst_d:
            tips.append(f"{names_d[best]} is your best day and {names_d[worst_d]} your slowest. Try an offer on {names_d[worst_d]}.")
    return out
