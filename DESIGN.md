# Boomerang design

One idea: **the ice cream paints the room.** The whole screen takes the colour of the flavour in play. In front of it stand real 3D cups, the flavour's name in huge letters behind them, and one strip of white paper that is the bill.

## The pieces

- **The wall** (`wall.tsx`, `.set` and `.wall` in `film.css`): the flavour's colour, and its name. Before anything is chosen it is snow.
- **The cups** (`film/stage.ts`): every scoop and cup is modelled here. One cup on screen for each cup in the order. Scoops always sit in a cup.
- **The paper**: the same bill on the till, the customer's screen, the phone and the printer. Torn edge at the bottom, a stamp when it is Paid, Demo or Cancelled.
- **Glass** (`.glass-box`): holds the flavours and the settings. Nothing else gets a box.

## Rules

| What | Rule |
|---|---|
| Ink | Plum on everything. Never grey text on a flavour colour. |
| Action | One filled button on a screen: the next step |
| Type | Anek Latin. Names and numbers are condensed and heavy, the rest is plain |
| State | Always in words, never by colour alone |
| Movement | Answers a tap or shows a change. Off when the computer asks for less movement |
| Touch | Main controls are at least 48 px high |
| Words | Short and plain. Say what to do next |

Colours, sizes and buttons are in `style.css`, the working pages in `room.css`, the customer's screen and the identification film in `film.css`. Those last two are sized by `--u`, so they look the same on any display.

## An order

An order is a row of cups. Each cup has its own flavours, weight and price. One total, one QR and one bill cover them all. Every screen calls them Cup 1, Cup 2 and so on.
