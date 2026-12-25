"""The bill on the customer's phone, and the same bill as an email."""
import html
import os
import socket
from datetime import datetime
from pathlib import Path

from . import billing

FILES = Path(__file__).parent / "phone"
TUBS = Path(__file__).resolve().parents[2] / "web" / "public" / "tubs"
DEMO_NOTE = "Exhibition demo. No money was taken."


class Link:
    """The address a phone uses to reach this counter: the owner's own, else the public link from scripts/link, else the shop Wi-Fi."""

    def __init__(self, settings, folder: Path):
        self.settings, self.file = settings, Path(folder) / "public-link.txt"

    def _public(self) -> str:
        try:
            url = self.file.read_text().strip()
        except OSError:
            return ""
        return url if url.startswith("https://") else ""

    def url(self) -> str:
        return self.settings.value["phone"]["url"] or self._public() or f"http://{lan_ip()}:{os.getenv('PORT', '8000')}"

    def status(self) -> dict:
        return {"url": self.url(), "public": bool(self.settings.value["phone"]["url"] or self._public())}


def lan_ip() -> str:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.255.255.255", 1))      # asks the system which address it would use; nothing is sent
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def page(shop: str) -> str:
    return (FILES / "bill.html").read_text(encoding="utf8").replace("{{shop}}", html.escape(shop))


def view(b: dict, shop: dict, menu) -> dict:
    color = lambda f: menu.by_id[f]["color"] if f in menu.by_id else "#F6DDAA"
    # a flavour the owner added has no picture, so it is shown as plain ice cream on its own colour
    look = lambda f: {"pan": f, "color": color(f)} if (TUBS / f"{f}.webp").exists() else {"pan": "coconut", "color": color(f)}
    return {"shop": {k: shop[k] for k in ("name", "address", "phone", "gstin", "fssai")}, "bill_no": b["bill_no"], "when": f"{datetime.fromtimestamp(b['ts']):%d %b %Y, %I:%M %p}",
            "items": [{"flavours": [look(f) for f in i["flavours"]], "names": i["names"], "colors": [color(f) for f in i["flavours"]], "grams": i["grams"], "rate": i["rate"], "price": i["price"]} for i in b["items"]],
            "tax": {"base": billing.money(b["subtotal_p"]), "cgst": billing.money(b["cgst_p"]), "sgst": billing.money(b["sgst_p"]), "half": f"{b['tax_rate'] / 2:g}"} if b["tax_p"] else None,
            "round": billing.money(b["round_p"]) if b["round_p"] else None, "total": b["total"], "paid": billing.PAID[b["payment"]],
            "demo": DEMO_NOTE if b["payment"] == "demo" else None, "cancelled": b["status"] == "void"}


def email(b: dict, shop: dict, base: str, menu) -> tuple[str, str, str]:
    """Subject, plain text and HTML."""
    v, e = view(b, shop, menu), lambda t: html.escape(str(t))
    note = v["demo"] or v["paid"]
    cup = lambda n: f"Cup {n}: " if len(v["items"]) > 1 else ""
    text = "\n".join([shop["name"], f"Bill {v['bill_no']}, {v['when']}", "", *(f"{cup(n)}{', '.join(i['names'])}, {i['grams']} g: Rs {i['price']}" for n, i in enumerate(v["items"], 1)), "", f"Total Rs {v['total']}", note, "", shop["footer"]])
    rows = "".join(f"""<tr><td style="padding:14px 0;border-top:1px solid #E3EAF0"><span style="display:inline-block;width:12px;height:12px;border-radius:6px;background:{e(i['colors'][0])};margin-right:10px"></span>{cup(n)}{e(', '.join(i['names']))}
<div style="color:#6F6078;font-size:14px;padding-left:22px">{i['grams']} g at ₹{i['rate']} for 100 g</div></td><td align="right" valign="top" style="padding:14px 0;border-top:1px solid #E3EAF0">₹{i['price']}</td></tr>""" for n, i in enumerate(v["items"], 1))
    tax = f"""<p style="color:#6F6078;font-size:14px;margin:16px 0 0">Taxable value ₹{v['tax']['base']}, CGST {v['tax']['half']}% ₹{v['tax']['cgst']}, SGST {v['tax']['half']}% ₹{v['tax']['sgst']}</p>""" if v["tax"] else ""
    ids = ", ".join(x for x in (shop["address"], shop["gstin"] and f"GSTIN {shop['gstin']}", shop["fssai"] and f"FSSAI {shop['fssai']}") if x)
    band = "".join(f'<td height="14" style="background:{e(c)};font-size:0;line-height:0">&nbsp;</td>' for i in v["items"] for c in i["colors"])
    body = f"""<!doctype html><html lang="en"><body style="margin:0;background:#EEF4F8;padding:28px 12px;font-family:'Trebuchet MS',Verdana,sans-serif;color:#2E1A35">
<table role="presentation" align="center" width="100%" style="max-width:460px;background:#fff;border-radius:22px;overflow:hidden" cellspacing="0" cellpadding="0"><tr><td><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>{band}</tr></table></td></tr>
<tr><td style="padding:30px 28px"><div style="font-size:15px">{e(shop['name'])}</div><div style="font-size:52px;font-weight:bold;line-height:1.15">₹{v['total']}</div>
<div style="color:#6F6078;font-size:14px;margin-bottom:20px">Bill {e(v['bill_no'])}, {e(v['when'])}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:16px">{rows}</table>{tax}
<p style="font-size:14px;margin:18px 0 0">{e(note)}</p><p style="color:#6F6078;font-size:13px;margin:18px 0 0">{e(ids)}</p></td></tr></table></body></html>"""
    return f"Your ice cream bill, ₹{v['total']}", text, body
