# Boomerang

Weigh, bill and get paid: the counter for Boomerang Ice Creams. One program, two screens and the customer's phone.

## Start it on a Windows laptop

    powershell -ExecutionPolicy Bypass -File scripts\start.ps1

You need Python 3.12 or newer, and Node. The first run installs the rest and downloads an 89 MB model. Then open

- `http://localhost:8000` for the staff
- `http://localhost:8000/customer` on the customer's screen

The first screen asks for your name and a PIN.

## A sale

1. Pick the flavours, up to four in a cup, or press **Identify it** and use the camera or a photo.
2. Put the cup on the scale. Without a scale, use the practice scale or type the weight. Typed weights are marked for the owner.
3. Press **Show QR** or **Cash**. With the QR, the bill opens on the customer's phone.
4. For more than one cup, press **Another cup**. One bill covers them all.

**Demo mode is on at first.** No money moves, the bill says so, and demo bills are never counted in the takings. To show a real UPI QR, turn it off in Settings and enter the shop's UPI ID. UPI doesn't report back here, so check the money arrived before pressing **Money received**.

## The three pages

| Page | What it does | Who |
|---|---|---|
| Sell | The sale | Everyone |
| Day | Bills and counting the cash. The owner also sees takings, best sellers, and anything worth a look: cancelled bills, cleared orders, typed weights, phone use | Everyone, with less for staff |
| Settings | Flavours, price, QR, phone watch, people, what the bill says, email | Owner |

## Phones that are not on your Wi-Fi

Install Cloudflare's tunnel once with `winget install Cloudflare.cloudflared`. `start.ps1` then opens a public link by itself. Only bill pages can be reached from outside.

## Emailing bills

In Settings enter a Gmail address and an app password. Google gives app passwords to accounts with 2-step verification turned on.

## How it tells the flavours

First it looks for round patches of one flavour each, up to four. Then two readers name each patch. CLIP ViT-B/32, OpenAI's ready-made model (MIT licence), knows what things look like. A colour reader measures the shades, swirls and pieces. Everything runs in the browser, so no picture leaves the computer.

Measured on 192 made-up cups, not on real ice cream:

| Flavours in the cup | Every one right |
|---|---|
| 1 | 43 of 48 |
| 2 | 46 of 72 |
| 3 | 18 of 48 |
| 4 | 3 of 24 |

The right flavour was among the first three guesses for 96 of 100 scoops it found, so those guesses are one tap away, and it says when it is not sure. **Staff should always check before using the answer.** Real tubs will look different: scan each one and correct it, and it remembers.

## The phone watch

The owner turns it on in Settings. Twice a second Google's ready-made EfficientDet-Lite2 (Apache 2.0) looks for one thing: a phone held by a person for several seconds. It does not recognise faces and does not note who is at the counter or away. It keeps a photo for seven days, so the owner can dismiss a wrong one.

## The ice cream

Every scoop and cup is modelled and lit in this project (`web/src/film`), so nothing here belongs to someone else. The still pictures in `web/public/scoops` and `web/public/tubs` are taken from the same models by `web/src/film/studio.ts`.

## The design

`DESIGN.md` says how the screens are put together.

## On the Raspberry Pi

`scripts\send-to-pi.ps1 user@address`, then on the Pi `bash scripts/setup-pi.sh`. The camera that reads the scale's display is set up in `scale/`.

## Before real use

- Have your accountant confirm the GST rate.
- Tell your team when the phone watch is on.
- Copy the `data/` folder to another place now and then. The daily backups are on the same disk, so they don't help if the computer is lost.

## Tests

    cd server && pip install -e ".[dev]" && python -m pytest
    cd scale && python -m pytest
    node --experimental-strip-types scripts/eye/held.test.ts      # the phone watch

`bash server/tests/split.sh` runs the server tests in three parts at once.
