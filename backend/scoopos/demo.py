"""Runs the six-step customer cycle. One step at a time; reset cancels whatever is running."""
import asyncio
import random

TITLES = ["Customer enters", "Voice order", "Phone behind counter", "Billing check", "Cabinet warms up", "Owner report"]
VIEWS = ["ops", "kiosk", "ops", "ops", "ops", "owner"]
NORMAL = {"cabinet_01": -13.5, "cabinet_02": -13.1, "freezer_01": -19.6, "freezer_02": -20.2}
SCRIPT = ["I want something nutty and not too sweet, no dairy", "Yes please", "Yes, waffle cone", "Confirm"]


class Demo:
    def __init__(self, store, say, publish, speed=1.0):
        self.store, self.say, self.publish, self.speed = store, say, publish, speed
        self.task: asyncio.Task | None = None
        self.done, self.running, self.active = 0, 0, False
        self.temps, self.door = dict(NORMAL), False

    async def wait(self, s):
        await asyncio.sleep(s / self.speed)

    def status(self):
        return {"done": self.done, "running": self.running, "busy": self.active, "titles": TITLES, "views": VIEWS}

    @property
    def busy(self):
        return bool(self.task and not self.task.done())

    def start(self, steps) -> bool:
        if self.busy:
            return False
        self.active = True
        self.task = asyncio.create_task(self._run(steps))
        return True

    async def stop(self):
        if self.busy:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)

    async def reset(self):
        await self.stop()
        self.done, self.running, self.active = 0, 0, False
        self.temps, self.door = dict(NORMAL), False
        self.store.reset()
        self.publish_temps()
        self.publish("demo", self.status())

    async def _run(self, steps):
        try:
            for n in steps:
                self.running = n
                self.publish("demo", {**self.status(), "goto": VIEWS[n - 1]})
                await getattr(self, f"step{n}")()
                self.done, self.running = n, 0
                self.publish("demo", self.status())
                if len(steps) > 1:
                    await self.wait(2)
        except Exception as e:
            print("demo step failed:", repr(e), flush=True)
        finally:
            self.running, self.active = 0, False
            self.publish("demo", self.status())

    async def step1(self):
        self.store.enter()
        await self.wait(6)
        self.store.greet()
        await self.wait(1)
        self.store.hospitality(88)

    async def step2(self):
        self.publish("voice_reset")
        for line in SCRIPT:
            await self.wait(1.5)
            self.say(line, "demo")
            await self.wait(6)

    async def step3(self):
        store = self.store
        before = store.q("SELECT COALESCE(MAX(id),0) m FROM incidents")[0]["m"]
        store.last_phone = -1e9
        for _ in range(20):
            await self.wait(.5)
            if store.q("SELECT 1 FROM incidents WHERE id>? AND kind='STAFF_PHONE_VIOLATION'", before):
                return
        store.phone("simulated")

    async def step4(self):
        s = self.store
        order = s.q("SELECT * FROM orders WHERE billed=0 ORDER BY id DESC LIMIT 1")
        total = order[0]["total"] if order else 240
        s.bill(total, "Double scoop, waffle cone", order[0]["id"] if order else None)
        await self.wait(1.5)
        s.handover("Double scoop, waffle cone", total)
        await self.wait(2.5)
        s.handover("Kesar Pista, single", 100)
        # The billing window runs on the real clock, so it is not scaled by demo speed.
        await asyncio.sleep(s.billing_window + 1.2)

    async def step5(self):
        self.door = True
        for t in (-13.1, -12.3, -11.4, -10.2, -9.3, -8.5, -7.6):
            self.temps["cabinet_01"] = t
            self.publish_temps(jitter=False)
            await self.wait(1.4)

    async def step6(self):
        self.publish("changed")
        await self.wait(1)

    def close_door(self):
        self.temps["cabinet_01"], self.door = NORMAL["cabinet_01"], False
        self.publish_temps()

    def publish_temps(self, jitter=True):
        if not self.store.q("SELECT 1 FROM devices LIMIT 1"):
            return
        for did, t in self.temps.items():
            self.store.telemetry(did, t + (random.uniform(-.12, .12) if jitter else 0), did == "cabinet_01" and self.door)
