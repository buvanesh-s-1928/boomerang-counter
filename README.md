# Boomerang Ice Creams: counter, kiosk and owner reports

One program for the whole shop. It runs on the shop computer.

- **Kiosk** (`/kiosk`): customers say "Hey Boomerang" and order by voice, or tap, in English or हिन्दी. They can change scoops, cone and toppings on screen, undo, and scan a UPI QR to pay. Orders get a token number and wait at the counter.
- **Counter** (`/counter`): staff take payment (UPI QR, preview the bill first), print or WhatsApp the GST bill, mark flavours sold out, and tick the opening and closing routines.
- **Floor** (`/floor`): shop camera (phone use, empty counter), freezer temperatures, bills against served orders.
- **Owner** (`/owner`): a five-step setup guide, the day's score, sales, patterns (busy hours, phone use by hour, best sellers), alerts to review, bills, team, and every setting.

## Install (once, needs internet)

    scripts/setup.sh        # installs, builds, downloads the voice models (about 450 MB; set SCOOPOS_HINDI=0 to skip Hindi listening)
    scripts/start.sh        # then open http://localhost:8000

The first screen creates the owner PIN. Add staff under **Owner > Team**. To start automatically when the Mac logs in: `scripts/install-autostart-mac.sh`. Windows: `scripts/windows.ps1` (untested).

Open the kiosk with `scripts/kiosk.sh` (Chrome, full screen, microphone pre-allowed). The microphone only works on `localhost` or HTTPS, so run the browser on the shop computer or put HTTPS in front.

## Set up in Owner > Settings

1. **Shop and GST:** name, address, GSTIN, GST rate. Tick "confirmed" only after your CA agrees (ice cream rates differ for parlours and restaurants).
2. **Hours and routines:** opening and closing times and checklists.
3. **You and your alerts:** where reports and alerts go, and which severity is sent instantly.
4. **WhatsApp, Telegram, email:** paste the tokens, then press Test. WhatsApp needs a Business Cloud API number and approved templates (bill, report, alert); the Settings page explains each.
5. **Reports:** end of day, weekly and monthly summaries, sent when due. Missed ones are sent on the next start.
6. **Voice:** pick a voice and preview it.
7. **Camera:** a webcam, or an RTSP address for a CCTV camera (needs `ffmpeg`).
8. **Sensors:** add freezers; copy the generated ESPHome file onto an ESP32 with a temperature probe.

## Languages

English, Hindi, Tamil, Telugu, Kannada and Malayalam. The kiosk answers in the language the customer speaks or taps, and switches if they say the name of another language. Hindi uses the Kokoro voice; the four south Indian languages use one Piper voice each (`scripts/voices_regional.sh`, about 70 MB each). A language only shows on the kiosk once its voice is installed.

Listening is the weak spot: the small multilingual model mishears in noise and with mixed speech. Set `SCOOPOS_STT_HI=small` before starting for better results (a 460 MB download, slower). The touch menu always works. Every line was drafted by an AI, so have a fluent speaker per language read `backend/scoopos/phrases.py` and `backend/scoopos/langs/` before launch. To add a language, copy one file in `langs/`, list it in `langs/__init__.py` and add its voice to `scripts/voices_regional.sh`.

See `DEPLOYMENT_GAPS.md` for everything still missing before a real launch.

## Payments

Owner > Settings > UPI and rewards: enter your shop UPI ID. The kiosk and counter then show a QR with the exact amount. The money goes straight to your bank; this system never sees it and cannot confirm it arrived, so staff press "Payment received" only after checking their UPI app or bank SMS.

## What the system checks

Spoken service script (greeting, add-on offer, total, payment, thanks) per bill, opening and closing routines on time, freezer temperature and offline sensors, phone use behind the counter, an empty counter, kiosk orders served but never billed, microphone offline. Each raises an alert; the owner reviews them as real or false alarm, and dismissed ones stop counting against the score.

## Data and safety

Everything stays on this computer in `data/` (SQLite, a daily backup, keeps 14). Tokens are kept in `data/secrets.json` (owner-only permissions) and are never sent back to the browser. Only whether each script phrase was heard is stored, never the audio. Tell staff the counter microphone and camera are in use; Settings has a notice you can edit.

## Known limits

- WhatsApp, email and Telegram were tested against simulated servers, not live accounts. Send a test from Settings before relying on them.
- CCTV (RTSP) and the ESP32 sensor were not tested on real hardware.
- The counter microphone cannot tell staff from customers. Kiosk speech is muted out of it.
- Walk-up sales cannot be matched to handovers; only kiosk orders are.
- Hindi speech recognition is basic (see Languages). Cart lines on screen stay in English.
- The UPI QR is only as good as the UPI ID you enter; test it with your own phone first.
- Voice accuracy in a noisy shop with strong accents is unmeasured. Try it at the counter first.
- Menu allergens are sample data. Replace them with your verified list.

## Pitch demo

`SCOOPOS_DEMO=1 scripts/start.sh` loads sample data and a demo bar. `scripts/reset.sh` resets it. Never use demo mode in the shop.

## Tests

    cd backend && uv run pytest
