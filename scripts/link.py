"""Gives phones a public https link to their bill, with no shared Wi-Fi. Leave it running next to the counter.

    python scripts/link.py

It uses Cloudflare's free quick tunnel, which needs the cloudflared program and no account. The link changes each time this
starts; the QR always uses the newest one. The counter answers only /b/... from outside, so nothing else can be opened.
"""
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILE = Path(os.getenv("BOOMERANG_DATA", ROOT / "data")) / "public-link.txt"
URL = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com")


def known(url: str) -> bool:
    """Whether the internet's address book has the new link yet. Asking the normal way too early makes this computer remember a "no"."""
    ask = urllib.request.Request(f"https://1.1.1.1/dns-query?type=A&name={url.removeprefix('https://')}", headers={"accept": "application/dns-json"})
    try:
        with urllib.request.urlopen(ask, timeout=4) as r:
            return b'"Answer"' in r.read()
    except OSError:
        return False


def run(program: str, port: str):
    FILE.unlink(missing_ok=True)
    p = subprocess.Popen([program, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{port}"], stderr=subprocess.PIPE, text=True, errors="replace")
    url = ""
    try:
        for line in p.stderr:
            url = url or next((m[0] for m in [URL.search(line)] if m and "api." not in m[0]), "")
            if url and "Registered tunnel connection" in line and not FILE.exists():   # the address only works from here on
                for _ in range(20):
                    if known(url):
                        break
                    time.sleep(1.5)
                FILE.parent.mkdir(parents=True, exist_ok=True)
                FILE.write_text(url)
                print(f"Phones open bills at {url}", flush=True)
    finally:
        FILE.unlink(missing_ok=True)
        p.terminate()


if __name__ == "__main__":
    program = shutil.which("cloudflared") or next((str(p) for p in (ROOT / "bin" / "cloudflared", ROOT / "bin" / "cloudflared.exe", Path(os.getenv("ProgramFiles(x86)", "")) / "cloudflared" / "cloudflared.exe") if p.exists()), None)
    if not program:
        sys.exit("cloudflared is missing. On Windows: winget install Cloudflare.cloudflared    On the Pi: bash scripts/setup-pi.sh")
    try:
        while True:
            run(program, os.getenv("PORT", "8000"))
            print("The link closed. Opening a new one.", flush=True)
            time.sleep(5)
    except KeyboardInterrupt:
        pass
