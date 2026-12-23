"""Pure SOP rules: no database, no clock. Everything here is trivially testable."""

CHECKPOINTS = {
    "greeting": ("Greeting", 15),
    "ordering": ("Ordering", 15),
    "discipline": ("Staff discipline", 15),
    "hospitality": ("Service script", 15),
    "billing": ("Billing", 25),
    "routine": ("Opening and closing", 15),
}
GREETING_SLA_S = 10
EMPTY_COUNTER_S = 15
HOSPITALITY_PASS = 70
PHONE_COOLDOWN_S = 30
SNAPSHOT_DAYS = 7
SENSOR_OFFLINE_S = 30

# kind: (ideal low, ideal high, warning above, critical above)
THERMAL = {"cabinet": (-15.0, -12.0, -10.5, -8.0), "freezer": (-22.0, -18.0, -16.0, -14.0)}
LEVEL_RANK = {"ideal": 0, "watch": 1, "warning": 2, "critical": 3}


def thermal_level(kind: str, temp_c: float) -> str:
    low, high, warn, crit = THERMAL[kind]
    if temp_c > crit:
        return "critical"
    if temp_c > warn:
        return "warning"
    return "ideal" if low <= temp_c <= high else "watch"


def score(counts: dict[str, tuple[int, int]]) -> dict:
    """counts maps checkpoint -> (passes, checks). Unchecked checkpoints are left out."""
    parts, total, weight_sum = [], 0.0, 0
    for key, (name, weight) in CHECKPOINTS.items():
        passes, checks = counts.get(key, (0, 0))
        pct = passes / checks * 100 if checks else None
        if pct is not None:
            total += pct * weight
            weight_sum += weight
        parts.append({"key": key, "name": name, "weight": weight, "passes": passes,
                      "checks": checks, "score": None if pct is None else round(pct)})
    return {"total": round(total / weight_sum) if weight_sum else None, "checkpoints": parts}
