# Boomerang design system

One idea: **the ice cream brings the colour, everything else stays quiet.** Two kinds of screen share it.

- **Working screens** (Sell, Bills, Sales, Flavours, Team, Settings): pale canvas, white panels, plum ink. Colour comes from the flavours.
- **Film screens** (Scan, the customer's screen): full colour of the flavour in play, one light, a real 3D cup. Styles in `web/src/film.css`.

## Tokens (`web/src/design/tokens.css`)

| What | Values | Rule |
|---|---|---|
| Ink | `--ink`, `--ink-2` | Main text, helper text. Never grey text on a flavour colour. |
| Surfaces | `--canvas`, `--surface`, `--sunken` | Page, panel, quiet control |
| Action | `--action` | One filled button per screen: the next step |
| Accent | `--accent`, `--accent-soft` | Where you are, what is chosen, chart bars |
| State | `--good`, `--warn`, `--bad` + `-soft` | Always with words, never colour alone |
| Type | Anek Latin, `--t-12` to `--t-64` | Headings and numbers are condensed and bold |
| Space | `--s1` 4 px to `--s7` 48 px | Panels are 24 px inside and 24 px apart |
| Shape | press 999, field 14, tile 20, panel 24 | Things you press are round, things that hold are softly square |
| Motion | `--quick` 140 ms, `--calm` 320 ms, `--settle` | Movement answers a tap or shows a change |
| Touch | `--hit` 48 px | Smallest main control |

## Parts (`web/src/ui.tsx`, `web/src/design/parts.css`)

`Btn` (primary, plain, ghost, outline, danger; s, m, l), `Field`, `Panel`, `Badge`, `Seg`, `Empty`, `Dialog`, `Pad`, `Problem`, `Chart`, `Rank`, `Scoop`, `Scoops`. A screen may place a part in `screens.css`. It never restyles one.

## An order

An order is a row of cups. Each cup has its own flavours, weight and price. One total, one QR and one bill cover all of them. The till, the customer's screen and the phone bill all call them Cup 1, Cup 2 and so on. On the customer's screen each 3D cup carries the same number as its row in the list.
