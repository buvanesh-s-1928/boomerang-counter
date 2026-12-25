"""The flavours. 'said' holds other names a person might say for a flavour, used by the microphone."""
import json
import re

from .db import Db

START = [
    ("mango", "Alphonso Mango", "#F6A71C", ["mango", "aam", "alphonso"]),
    ("strawberry", "Mahabaleshwar Strawberry", "#F59DB0", ["strawberry", "strawberries"]),
    ("kesarpista", "Kesar Pista", "#D3C163", ["kesar", "pista", "pistachio", "saffron"]),
    ("vanilla", "Madagascar Vanilla", "#F6DDAA", ["vanilla", "plain"]),
    ("dark", "Belgian Dark Chocolate", "#6B3022", ["dark chocolate", "belgian", "belgian dark", "chocolate"]),
    ("butterscotch", "Butterscotch Crunch", "#DC9A55", ["butterscotch", "butter scotch"]),
    ("coconut", "Tender Coconut", "#F3E8DB", ["coconut", "elaneer", "nariyal"]),
    ("rose", "Rose Gulkand", "#EF93A9", ["rose", "gulkand"]),
    ("coffee", "Filter Coffee", "#B4784D", ["coffee", "kaapi"]),
    ("brownie", "Choco Brownie Fudge", "#8E4A33", ["brownie", "choco brownie"]),
    ("cookies", "Cookies and Cream", "#DAD0C5", ["cookies", "cookie", "oreo", "cookies n cream"]),
    ("blackcurrant", "Black Currant", "#93408A", ["blackcurrant", "black current"]),
    ("saltedcaramel", "Salted Caramel", "#E09A4E", ["caramel"]),
    ("mint", "Mint Choc Chip", "#9ED1A6", ["mint", "pudina", "choc chip"]),
    ("litchi", "Litchi Sorbet", "#F6E3D4", ["litchi", "lychee", "leechi"]),
    ("hazelnut", "Roasted Hazelnut", "#DDAE7C", ["hazelnut", "hazel nut"]),
    ("guava", "Pink Guava Sorbet", "#F4798F", ["guava", "peru"]),
    ("jamun", "Jamun Sorbet", "#7F2D7D", ["jamun", "jaman"]),
    ("chikoo", "Chikoo", "#C78557", ["chikoo", "chiku", "sapota"]),
    ("paan", "Paan Delight", "#CAD488", ["paan", "pan", "betel"]),
    ("chai", "Masala Chai", "#DDA878", ["chai", "tea"]),
    ("fig", "Fig and Honey", "#DDB98C", ["fig", "anjeer", "honey"]),
    ("peanut", "Peanut Butter Fudge", "#E3A565", ["peanut", "peanut butter"]),
    ("almond", "Sugar-free Almond", "#EBD0A8", ["almond", "badam", "sugar free"]),
    ("walnut", "Walnut Fudge", "#CF9A6E", ["walnut", "akhrot"]),
    ("bubblegum", "Bubble Gum Pop", "#F2688C", ["bubble gum", "bubblegum"]),
    ("unicorn", "Rainbow Unicorn", "#DDB0D2", ["unicorn", "rainbow"]),
    ("oatmilk", "Oat Milk Vanilla", "#EFD3A6", ["oat milk", "oat"]),
]


class Menu:
    def __init__(self, db: Db):
        self.db = db
        if not db.one("SELECT 1 FROM flavours LIMIT 1"):
            for i, (fid, name, color, said) in enumerate(START):
                db.ins("INSERT INTO flavours(id,name,color,said,pos) VALUES(?,?,?,?,?)", fid, name, color, json.dumps(said), i)
        self.load()

    def load(self):
        self.all = [{**r, "said": json.loads(r["said"]), "sold_out": bool(r["sold_out"]), "hidden": bool(r["hidden"])}
                    for r in self.db.q("SELECT * FROM flavours ORDER BY pos")]
        self.by_id = {f["id"]: f for f in self.all}

    def sellable(self, fid: str) -> bool:
        f = self.by_id.get(fid)
        return bool(f) and not f["sold_out"] and not f["hidden"]

    def add(self, name: str, color: str, per100g: int | None) -> dict:
        base = re.sub(r"[^a-z0-9]", "", name.lower())[:20] or "flavour"
        fid, n = base, 2
        while fid in self.by_id:
            fid, n = f"{base}{n}", n + 1
        self._check(fid, name, color, per100g)
        self.db.ins("INSERT INTO flavours(id,name,color,per100g,pos) VALUES(?,?,?,?,?)", fid, name.strip(), color, per100g, len(self.all))
        self.load()
        return self.by_id[fid]

    def edit(self, fid: str, patch: dict) -> dict:
        f = self.by_id[fid]
        new = {**f, **patch}
        self._check(fid, new["name"], new["color"], new["per100g"])
        self.db.ins("UPDATE flavours SET name=?, color=?, per100g=?, sold_out=?, hidden=? WHERE id=?",
                    new["name"].strip(), new["color"], new["per100g"], int(new["sold_out"]), int(new["hidden"]), fid)
        self.load()
        return self.by_id[fid]

    def _check(self, fid, name, color, per100g):
        name = name.strip()
        if not 2 <= len(name) <= 32:
            raise ValueError("A flavour name is 2 to 32 letters")
        if any(f["id"] != fid and f["name"].lower() == name.lower() for f in self.all):
            raise ValueError("There is already a flavour with that name")
        if not re.fullmatch(r"#[0-9A-Fa-f]{6}", color):
            raise ValueError("Pick a colour")
        if per100g is not None and not 1 <= per100g <= 5000:
            raise ValueError("The price must be between ₹1 and ₹5000 for 100 g")
