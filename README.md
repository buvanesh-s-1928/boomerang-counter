# Boomerang

Weigh, bill and get paid: the counter for Boomerang Ice Creams. One program, two screens and the customer's phone.

## Start it on a Windows laptop

    powershell -ExecutionPolicy Bypass -File scripts\start.ps1

You need Python 3.12 or newer, and Node. The first run installs the rest and downloads an 89 MB model. Then open

- `http://localhost:8000` for the staff
- `http://localhost:8000/customer` on the customer's screen

The first screen asks for your name and a PIN.

## A sale

1. Pick the flavours, or press **Scan flavour** and use the laptop's camera or a photo.
2. Put the tub on the scale. Without a scale, press **Use the practice scale** and hold **Hold to scoop**. You can also type the weight.
3. Press **Show QR**. The customer scans it, and the bill opens on their phone.
4. The sale is saved. They can email the bill to themselves or send it on WhatsApp.

**Demo mode is on at first.** No money moves, and the bill says so. To show a real UPI QR, turn it off in Settings and enter the shop's UPI ID. UPI doesn't report back here, so check the money arrived before pressing **Money received**.

## The pages

| Page | What it does |
|---|---|
| Sell | Flavours, weight, price, QR or cash |
| Scan | Tells the flavour from a picture. Correct it once and it remembers |
| Bills | Every bill by day, print, cancel, export a month |
| Today | Today's sales, or 30 days with what sells, busy hours and tubs running out |
| Flavours | Names, prices, sold out, and what is left in each tub |
| Routine | Opening and closing lists, freezer temperature |
| Camera | Notices a phone in hand or an empty counter |
| Settings | Shop, GST, prices, email, people, and a sample month for showing the reports |

## Phones that are not on your Wi-Fi

Install Cloudflare's tunnel once with `winget install Cloudflare.cloudflared`. `start.ps1` then opens a public link by itself. Only bill pages can be reached from outside.

## Emailing bills

In Settings enter a Gmail address and an app password. Google gives app passwords to accounts with 2-step verification turned on.

## How the scanner decides

It joins two readers. CLIP ViT-B/32, OpenAI's ready-made model (MIT licence), knows what things look like. A colour reader measures the shades, swirls and pieces. Both run in the browser, so no picture leaves the computer.

It was measured on changed copies of the 28 menu pictures, not on real ice cream: 110 of 112 were right. **Real tubs will look different, so teach it first:** scan each tub, and correct it when it is wrong.

## On the Raspberry Pi

`scripts\send-to-pi.ps1 user@address`, then on the Pi `bash scripts/setup-pi.sh`. The camera that reads the scale's display is set up in `scale/`.

## Before real use

- Have your accountant confirm the GST rate.
- Tell your team when the counter camera is on. Its photos are deleted after seven days.
- Back up the `data/` folder. It holds every bill.

## Tests

    cd server && pip install -e ".[dev]" && python -m pytest
    cd scale && python -m pytest
