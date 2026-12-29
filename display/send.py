"""Draws the bill page on the Raspberry Pi, out of sight, and sends it to the small display over USB. Only what changed is sent.

    python display/send.py                 find the display and keep it up to date
    python display/send.py --page URL      show another page of the counter
"""
import argparse
import asyncio
import base64
import glob
import json
import os
import shutil
import struct
import subprocess
import tempfile
import time
import urllib.request
import zlib

import cv2
import numpy as np
import serial
import websockets

W, H, BAUD, PORT = 800, 480, 2_000_000, 9222
BAND = 48   # rows a piece may cover, so one damaged piece is quick to send again


def find() -> str | None:
    return next(iter(sorted(glob.glob("/dev/serial/by-id/*1a86*")) + sorted(glob.glob("/dev/serial/by-id/*Espressif*"))), None)


class Display:
    def __init__(self, port: str):
        # DTR and RTS are left as Linux sets them, both on. Changing one of them restarts the display, and the
        # surge as its light comes back on can cut the USB port's power.
        s = self.port = serial.Serial(port, BAUD, timeout=1.5, write_timeout=5)
        self.shown: np.ndarray | None = None
        for _ in range(12):
            s.reset_input_buffer()
            s.write(b"BM" + bytes(16))
            if b"H" in s.read(1):
                return
            time.sleep(.4)
        raise OSError("The display does not answer.")

    def put(self, x: int, y: int, part: np.ndarray):
        data = zlib.compress(part.astype("<u2").tobytes(), 6)
        head = b"BM" + struct.pack("<4HII", x, y, part.shape[1], part.shape[0], len(data), zlib.crc32(data))
        for _ in range(4):
            self.port.write(head + data)
            if self.port.read(1) == b"K":
                return
            time.sleep(.45)        # it gives up on half a piece after 0.4 s
            self.port.reset_input_buffer()
        raise OSError("The display stopped answering.")

    def show(self, picture: np.ndarray):
        for y in range(0, H, BAND):
            new, old = picture[y:y + BAND], None if self.shown is None else self.shown[y:y + BAND]
            if old is None:
                self.put(0, y, new)
                continue
            rows, cols = np.nonzero(new != old)
            if len(rows):
                a, b, c, d = rows.min(), rows.max() + 1, cols.min(), cols.max() + 1
                self.put(int(c), int(y + a), new[a:b, c:d])
        self.shown = picture.copy()

    def alive(self):
        self.port.reset_input_buffer()
        self.port.write(b"BM" + bytes(16))
        if self.port.read(1) != b"H":
            raise OSError("The display was unplugged or restarted.")


def pixels(jpeg_or_png: str) -> np.ndarray:
    p = cv2.imdecode(np.frombuffer(base64.b64decode(jpeg_or_png), np.uint8), cv2.IMREAD_COLOR)
    if p.shape[:2] != (H, W):
        p = cv2.resize(p, (W, H), interpolation=cv2.INTER_AREA)
    b, g, r = (p[..., i].astype(np.uint16) for i in range(3))
    return (r >> 3) << 11 | (g >> 2) << 5 | b >> 3


def browser(page: str, home: str) -> subprocess.Popen:
    exe = shutil.which("chromium") or shutil.which("chromium-browser")
    return subprocess.Popen([exe, "--headless=new", f"--remote-debugging-port={PORT}", f"--user-data-dir={home}", f"--window-size={W},{H}", "--hide-scrollbars", "--force-device-scale-factor=1",
                             "--disable-gpu", "--no-first-run", "--password-store=basic", "--mute-audio", page], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


async def run(page: str):
    home = tempfile.mkdtemp(prefix="boomerang-bill-")
    chrome = browser(page, home)
    try:
        for _ in range(60):
            try:
                tabs = json.load(urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json", timeout=1))
                url = next(t["webSocketDebuggerUrl"] for t in tabs if t["type"] == "page")
                break
            except (OSError, StopIteration):
                await asyncio.sleep(.5)
        else:
            raise OSError("The browser did not start.")
        async with websockets.connect(url, max_size=None) as ws:
            n = 0

            async def tell(method, **params):
                nonlocal n
                n += 1
                await ws.send(json.dumps({"id": n, "method": method, "params": params}))
            await tell("Emulation.setDeviceMetricsOverride", width=W, height=H, deviceScaleFactor=1, mobile=False)
            await tell("Page.enable")
            await tell("Page.startScreencast", format="png", everyNthFrame=1)
            latest, display, waiting, checked = None, None, True, 0.0
            while True:
                if chrome.poll() is not None:
                    raise OSError("The browser closed.")
                try:
                    m = json.loads(await asyncio.wait_for(ws.recv(), 1))
                    if m.get("method") == "Page.screencastFrame":
                        latest, waiting = pixels(m["params"]["data"]), True
                        await tell("Page.screencastFrameAck", sessionId=m["params"]["sessionId"])
                except asyncio.TimeoutError:
                    pass
                try:
                    if display is None:
                        port = find()
                        if not port or latest is None:
                            continue
                        display = await asyncio.to_thread(Display, port)
                        print(f"The bill screen is on {os.path.basename(port)}.", flush=True)
                    if waiting and latest is not None:
                        t = time.monotonic()
                        await asyncio.to_thread(display.show, latest)
                        waiting, checked = False, time.monotonic()
                        if checked - t > 1:
                            print(f"A whole picture took {checked - t:.1f} s.", flush=True)
                    elif time.monotonic() - checked > 4:
                        await asyncio.to_thread(display.alive)
                        checked = time.monotonic()
                except (OSError, serial.SerialException) as e:
                    print(f"{e} Trying again.", flush=True)
                    if display:
                        display.port.close()
                    display, waiting = None, True
                    await asyncio.sleep(1)
    finally:
        chrome.terminate()
        chrome.wait(5)
        shutil.rmtree(home, ignore_errors=True)


if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--page", default="http://localhost:8000/bill")
    try:
        asyncio.run(run(a.parse_args().page))
    except KeyboardInterrupt:
        pass
