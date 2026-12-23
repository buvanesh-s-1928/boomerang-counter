# What is still missing before BOOMERANG goes live

An honest list. "Built" means it runs and has tests; it does not mean it has been proven in a real shop.
Items are ordered by how badly they hurt if skipped.

## 1. Must fix before the first paying customer

| Gap | Why it matters | What to do |
|---|---|---|
| **Pilot in the real shop** | Nothing here has run for a full trading day with real customers, real noise and real staff. | Run one week with the kiosk as an extra, not the only way to order. Keep a paper fallback. |
| **GST rate and bill format not confirmed by a CA** | The tax rate defaults to 5% and is flagged "not confirmed". Ice cream sold by a parlour has been taxed at a different rate than restaurant food (a 2021 clarification put it at 18%). I am not certain which applies to your shop. | Ask your CA for the rate, the HSN code and the invoice wording. Enter them in Owner > Settings. |
| **Allergen table not checked against your recipes** | The kiosk refuses items using a table I wrote. A wrong entry could hurt someone. | Owner and kitchen check every flavour, topping and cone line by line. Keep the "ask staff" line. Never present it as a medical guarantee. |
| **No HTTPS for other devices** | Browsers only allow the microphone on `localhost` or HTTPS. The kiosk machine itself is fine. Staff phones or a second tablet on the shop Wi-Fi will not get the mic. | Use Tailscale, a Cloudflare Tunnel or a local certificate (mkcert). |
| **Payment is not verified** | The UPI QR sends money to your bank, but nothing tells the system it arrived. Staff must look at their UPI app. A fake "payment done" screenshot is easy. | For real confirmation use a payment gateway with webhooks (Razorpay, PhonePe, Paytm) or a UPI soundbox with an API. |
| **Privacy and consent** | You store phone numbers, voice is processed, and the camera watches staff. India's data protection law (DPDP Act) expects a notice and consent. Staff monitoring needs their written agreement. | Put a short notice at the kiosk, add a consent line to staff contracts, and decide how long to keep data. Have someone qualified review it. |
| **Backups only on the same machine** | A daily backup lives on the same disk. A dead disk or theft loses everything. | Copy backups to a second place (cloud drive or USB) and practise one restore. |

## 2. Languages

- **Built:** English, Hindi, Tamil, Telugu, Kannada, Malayalam (voice, ordering, on-screen text).
- **Not reviewed by a native speaker.** Every line in `backend/scoopos/phrases.py` and `backend/scoopos/langs/*.py` was drafted by an AI. Get one fluent speaker per language to read them aloud.
- **Listening is the weak spot.** The small speech model mishears Indian languages in noise, and shops mix languages (Tanglish, Hinglish). Use `SCOOPOS_STT_HI=small` for better results, test with real customers, and keep the touch menu.
- **Voices are single, plain voices** from an open collection. They are understandable but not as warm as the English and Hindi ones.
- **Not built:** Marathi, Bengali, Gujarati, Punjabi, Odia and others. Voices exist for Marathi, Bengali and Gujarati, so each needs one language file like the existing ones.
- Cart lines and flavour notes on screen are still partly English.

## 3. Shop operations a real parlour needs and this does not have

- **Menu editor.** Flavours, prices and allergens live in code (`menu.py`). You can mark things sold out, but adding a seasonal flavour needs a developer.
- **Stock and wastage tracking**, purchase entries, expiry dates.
- **Discounts, coupons, combos and happy hours.**
- **Refunds and credit notes** (voiding exists; formal credit notes do not).
- **Thermal printer support** (ESC/POS) and a **cash drawer**; today printing goes through the browser.
- **Shift close:** cash count, variance, a signed daily Z-report.
- **Accountant export:** GST return data and a Tally or CSV export.
- **Takeaway and delivery:** Swiggy and Zomato orders, packaging charges.
- **Staff attendance, shifts and payroll.**
- **Customer feedback** after the bill and a way to answer complaints.
- **More than one outlet**, with one owner view.
- **WhatsApp bills** need a Meta business account and approved message templates. They cost per message. Not tested with a real account.

## 4. Reliability and security

- No alert if the server itself is down (the alerts run on the same machine). Add an outside uptime check.
- No power-cut plan: use a small UPS for the machine and router. The database survives a cut, but the last second may not.
- Auto-start scripts for Mac and Windows are untested on your exact machines.
- No load or soak test. Fine for one counter, unknown for a rush with several screens.
- PINs are four digits with lockout. That is fine behind a closed shop network but weak if exposed to the internet. Do not open the app to the public internet.
- The kiosk browser needs "kiosk mode" locking so customers cannot leave the page. Scripts exist; not tested on your tablet.
- No automatic updates. Someone must apply them.

## 5. Behaviour and camera features

- The phone-use and empty-counter detection has not been measured against real footage. Expect false alarms until the camera angle and thresholds are tuned.
- RTSP camera and the ESP32 temperature sensor are written but untested on real hardware.
- Insights need about 20 bills before they say anything, and they show patterns, not reasons. Do not use them to punish staff without talking to them first.

## 6. Order of work I would suggest

1. CA confirms tax; kitchen checks allergens; native speakers read the language lines.
2. Install on the shop machine, add UPS, set up HTTPS and off-machine backups.
3. One-week pilot with the paper fallback; collect every misheard sentence.
4. Build the menu editor and thermal printer support.
5. Add a payment gateway for confirmed UPI.
6. Then stock, discounts and shift close.

## Added since: menu editor, weight, cash, kids

Done: Owner > Menu edits flavours, prices, allergens, mood groups, toppings, essences, cups and cones (hide, never delete). Customers browse by mood group. Tubs can be sold by weight at the counter (rate per 100 g, tub weight taken off, price worked out by the server). Cash shows change and the notes to give back; the change is saved on the bill. Kiosk has Bigger text (slower voice) and Call staff.

Also done: owner-only photos for flavours, toppings and cones (Owner > Menu > Edit; shrunk in the browser, JPEG/PNG/WebP only, checked again on the server). Without a photo, a drawn scoop with a flavour-specific garnish is shown. Hindi, Tamil, Telugu, Kannada and Malayalam names and speech recognition now cover every new flavour, topping, essence and cone.

Still open:
- Allergen lists are drafts until the owner signs them off: Owner > Menu > Print check-sheet, check every supplier label, then Mark as checked. Changing an item's allergens removes its sign-off, and Owner > Today warns while any item is unchecked. The kiosk still works with unchecked items, so the shop is never blocked, but nobody should open to the public before all 51 are signed off.
- All regional names for the new items are AI-drafted and not reviewed by native speakers.
- Cluster titles and the new button labels (Call staff, Bigger text) are in English and Hindi only.
- Weight is typed in from the scale. A USB or Bluetooth scale link needs the exact scale model.
- Weighed tubs cannot be ordered at the kiosk; they are counter-only.
- Cash drawer: counted once at opening and once at closing on the Counter. A gap over Rs 20 alerts the owner, and the result shows in the daily, weekly and monthly summaries and on Owner > Today. The WhatsApp template fields are unchanged, so WhatsApp carries only the existing five fields; the full text goes by email and Telegram.
- Photos are stored in the data folder (menu_images), so they must be included in backups.

## Head office, kiosk tubs and audit (latest)
Built: kiosk "fill a tub" (estimate until the counter weighs it); head office (`python -m uvicorn scoopos.hq:create_hq_app --factory`, page at `/hq`) with regions, districts, branches, scoped managers, leaderboards, growth, Boomerang Score, district/region comparison, top performers, "needs a call" list. Branches push totals only (Owner > Settings > Head office). `scoopos.hq_demo` fills SAMPLE data: never run it on a real HQ. Fixed from the audit: halves now round up in bills and weight prices; audio upload size is checked before reading.

Fixed from the audit: staff cannot ring a flavour below its menu price (owner can); a bill must be at least half a handover's value to clear it; PIN lockout is per account, kept in the database, survives restarts (per-address limit raised to 25 for shared proxies); first-time setup only from the shop computer (set SCOOPOS_REMOTE_SETUP=1 to allow remote); rate limits on kiosk, speech and sensor endpoints; background jobs run separately and the owner is alerted after 5 failures of one; hourly integrity-checked backups (72 kept) including menu photos, and `python -m scoopos.restore <file>`; discipline score now gets a pass for each bill without a recent alert.

Still open:
- Endpoints without sign-in (kiosk, speech, sensors) are only rate limited, not authenticated: keep the shop on a private network. Sensor device keys not built.
- The staff list on the sign-in screen is public by design (tap your name); the lock now protects each account.
- Handover match is by amount band only; there is no discount or refund record yet.
- Cash count is not blind; Rs 20 tolerance; no recount.
- Backups are on the same computer: copy `data/backups` off-site (cloud drive) yourself. Secrets file is not backed up.
- Mic switched off is reported but not scored; vision events are still posted from staff browsers.
- No audit trail for settings, PIN changes and phone edits; no manager role inside a shop.
- Menu state is process-global: one shop per process. Run one process per branch.
- Piper TTS is GPL-3.0: check before distributing; verify each voice licence.
