"""Spoken SOP. The counter microphone is turned into text in memory and only these yes/no phrase hits are kept.
No audio and no transcript is ever stored."""
import json
import re

# What staff should say for each bill. Each pattern accepts natural conversational phrasing and STT variants.
PHRASES = {
    "greeting": (
        r"(?:^\s*(?:hi|hey)\b"
        r"|\b(?:welcome(?:\s+to\s+boom\w*)?|hello|hi\s+there|hey\s+there"
        r"|good\s+(?:morning|afternoon|evening)|namaste|namaskar|vanakkam"
        r"|how\s+(?:can|may)\s+i\s+help(?:\s+you)?|what\s+can\s+i\s+(?:get|serve|do)\s+(?:for\s+)?you"
        r"|what\s+(?:would|will)\s+you\s+like)\b)"
    ),
    "offer": (
        r"\b(?:(?<!what\s)(?:would|will)\s+you\s+like\s+(?!to\s+pay\b|pay\b|by\s+(?:upi|cash|card)\b|receipt\b)(?:to\s+(?:try|add|have)|a\b|an\b|any\b|some\b|more\b|another\b|one\b|our\b|the\b)"
        r"|do\s+you\s+want\s+(?:to\s+(?:try|add)|any|some|more|another|a\s+(?:cone|waffle|topping|scoop))"
        r"|want\s+to\s+(?:try|add)|care\s+(?:to\s+try|for)|like\s+to\s+(?:try|add)"
        r"|try\s+(?:our|the|another|a|some)|(?:another|other|different|extra)\s+(?:flavour|flavor|scoop)"
        r"|waffle\s*(?:cone|cup)?|sugar\s*cone|hot\s*fudge|topping|toppings|sprinkles|choco\s*chips"
        r"|add\s+(?:a|an|some|any|extra)|add[-\s]?ons?|anything\s+else|something\s+else"
        r"|(?:today'?s|our)\s+special)\b"
    ),
    "total": (
        r"(?:\b(?:your|the|grand)?\s*total\b(?:\s+(?:is|comes?|amount|bill))?"
        r"|\b(?:comes?|come|adds?\s+up)\s+to\b"
        r"|\bthat(?:'ll|\s+will|\s+is|'s)\s+(?:be\s+)?(?:₹|rs\.?|rupees?|\d+)"
        r"|\b(?:bill|amount)\s+(?:is|comes?|will\s+be|total)\b"
        r"|\b\d+\s*(?:rupees?|rs\.?|bucks)\b"
        r"|\b(?:rupees?|rs\.?)\s*\d+\b"
        r"|₹\s*\d+)"
    ),
    "payment": (
        r"\b(?:upi|u\.?\s*p\.?\s*i\.?|you\s+p\s*i|g\s*pay|google\s*pay|phone\s*pe|paytm"
        r"|cash|card|debit|credit|scan|qr(?:\s*code)?|scanner"
        r"|how\s+(?:would|will)\s+you\s+like\s+to\s+pay|how\s+are\s+you\s+paying"
        r"|pay(?:ing)?\s+(?:by|with|through|via|online)|payment(?:\s+method)?)\b"
    ),
    "thanks": (
        r"\b(?:thank\s*you|thanks(?:\s+(?:a\s+lot|very\s+much|for\s+(?:visiting|coming|stopping)))?"
        r"|have\s+a\s+(?:nice|great|good|lovely|sweet|wonderful)\s+day"
        r"|(?:do\s+)?visit\s+again|come\s+again|see\s+you(?:\s+(?:again|soon))?"
        r"|enjoy(?:\s+your\s+(?:scoop|ice\s*cream|treat))?)\b"
    ),
}
LABELS = {"greeting": "greeting", "offer": "an offer or add-on", "total": "reading out the total", "payment": "asking how to pay", "thanks": "a thank-you"}
HALLUCINATIONS = {"thanks for watching", "thank you for watching", "you", "the end", "uh", "um", "hmm", "mm", "so", "oh", "ah"}


def normalize_text(text: str) -> str:
    t = text.lower().replace("’", "'").replace("‘", "'")
    t = re.sub(r"\bu\.?\s*p\.?\s*i\.?\b", "upi", t)
    t = re.sub(r"\bboom[\s\-]*a?rang\b", "boomerang", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def classify(text: str) -> list[str]:
    t = normalize_text(text)
    if not t:
        return []
    return [k for k, rx in PHRASES.items() if re.search(rx, t)]


class Sop:
    def __init__(self, store, settings):
        self.store, self.settings = store, settings
        self.muted_until = 0.0
        self.mic_seen = -1e9   # last time any counter page reported a live microphone
        self.pending: list[tuple[float, int]] = []   # (evaluate at, bill id)
        self._recent: dict[tuple[int, str], float] = {}   # dedup duplicate triggers within a few seconds

    def ping(self):
        self.mic_seen = self.store.clock()

    def mute(self, seconds: float):
        """The kiosk is speaking nearby; ignore what the counter microphone hears until it finishes."""
        self.muted_until = max(self.muted_until, self.store.clock() + seconds + 1.5)

    def mic_alive(self) -> bool:
        return self.store.clock() - self.mic_seen < 45

    def listening(self) -> bool:
        return self.settings.get()["sop"]["listen"]

    def hear(self, staff_id: int, text: str) -> list[str]:
        now = self.store.clock()
        if now < self.muted_until:
            return []
        hits = classify(text)
        fresh: list[str] = []
        script_titles = {
            "greeting": ("Customer Greeting", "Greet guest recognised at counter."),
            "offer": ("Flavour Assistance", "Add-on or flavour suggestion recognised."),
            "total": ("Order Confirmation", "Order total confirmed to customer."),
            "payment": ("Customer Farewell", "Asked customer for payment method."),
            "thanks": ("Customer Farewell", "Thanked customer at end of service."),
        }
        for h in hits:
            last = self._recent.get((staff_id, h), -1e9)
            if now - last < 4.0:
                continue
            self._recent[(staff_id, h)] = now
            fresh.append(h)
            self.store.ins("INSERT INTO sop_events(ts,staff_id,phrase) VALUES(?,?,?)", now, staff_id, h)
            st_title, st_detail = script_titles.get(h, (h.title(), "Service script step recognised."))
            self.store.log_activity(staff_id, "scripts", f"Service Script: {st_title}", st_detail, "completed", 1, f"sop:{staff_id}:{h}", 8.0)
        if "greeting" in fresh:
            self.store.greet()  # a spoken welcome answers a customer the camera saw walk in
        if fresh:
            self.store.publish("sop", {"hits": fresh})
        return fresh

    def bill_created(self, bill_id: int):
        if self.listening():
            self.pending.append((self.store.clock() + self.settings.get()["sop"]["window_after_s"], bill_id))

    def evaluate_due(self):
        now = self.store.clock()
        due = [p for p in self.pending if p[0] <= now]
        self.pending = [p for p in self.pending if p[0] > now]
        for _, bill_id in due:
            self.evaluate(bill_id)

    def evaluate(self, bill_id: int):
        bill = self.store.get_bill(bill_id)
        if not bill or bill["status"] != "paid" or self.store.q("SELECT 1 FROM sop_results WHERE bill_id=?", bill_id):
            return None
        cfg = self.settings.get()["sop"]
        if not self.mic_alive():
            # No microphone on the counter: do not guess, and do not mark staff down. Tell the owner, once an hour.
            if not self.store.q("SELECT 1 FROM incidents WHERE kind='MIC_OFFLINE' AND ts>?", self.store.clock() - 3600):
                self.store.incident("MIC_OFFLINE", "hospitality", "warning", "Counter microphone is off",
                                    "A bill was made but nobody was listening, so the service script could not be checked.", "live", counts=False)
            return None
        rows = self.store.q("SELECT DISTINCT phrase FROM sop_events WHERE ts BETWEEN ? AND ?",
                            bill["ts"] - cfg["window_before_s"], bill["ts"] + cfg["window_after_s"])
        hits = sorted({r["phrase"] for r in rows})
        score = round(len(hits) / len(PHRASES) * 100)
        self.store.ins("INSERT INTO sop_results(bill_id,ts,staff_id,hits,score) VALUES(?,?,?,?,?)", bill_id, bill["ts"], bill["staff_id"], json.dumps(hits), score)
        self.store.check("ordering", "offer" in hits, "live", staff_id=bill["staff_id"])
        missing = [LABELS[k] for k in PHRASES if k not in hits]
        from .rules import HOSPITALITY_PASS
        if score >= HOSPITALITY_PASS:
            self.store.check("hospitality", True, "live", score, staff_id=bill["staff_id"])
        else:
            iid = self.store.incident("MISSED_SCRIPT", "hospitality", "warning", "Service script was skipped",
                                      f"Bill {bill['bill_no']}: missed {', '.join(missing)}.", "live", staff_id=bill["staff_id"])
            self.store.ins("UPDATE checks SET value=? WHERE incident_id=?", score, iid)
        self.store.publish("changed")
        return {"score": score, "hits": hits, "missing": missing}

    def purge(self, keep_days=14):
        cut = self.store.clock() - keep_days * 86400
        self.store.ins("DELETE FROM sop_events WHERE ts<?", cut)
