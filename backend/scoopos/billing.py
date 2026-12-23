"""Bill maths and receipts. Money is whole rupees for prices and paise for tax, so nothing drifts."""
import html
import re
from datetime import datetime
from urllib.parse import quote

PAYMENTS = ("cash", "upi", "card")


def fy_of(ts: float) -> str:
    d = datetime.fromtimestamp(ts)
    y = d.year if d.month >= 4 else d.year - 1
    return f"{y % 100:02d}-{(y + 1) % 100:02d}"


def bill_no(prefix: str, fy: str, seq: int) -> str:
    return f"{prefix}/{fy}/{seq:05d}"


def half_up(x: float) -> int:
    """Shop rounding: a half rounds up (Python's round() sends 94.5 to 94)."""
    return int(x + 0.5) if x >= 0 else -int(-x + 0.5)


def compute(items: list[dict], rate: float, inclusive: bool) -> dict:
    """GST split into equal CGST and SGST. Totals are whole rupees; any rounding shows as round_off."""
    gross_p = sum(half_up(i["price"] * 100) * int(i.get("qty", 1)) for i in items)
    r = rate / 100
    if inclusive:
        tax_p = gross_p - half_up(gross_p / (1 + r))
        base_p, total_p = gross_p - tax_p, gross_p
    else:
        tax_p = half_up(gross_p * r)
        base_p, total_p = gross_p, gross_p + tax_p
    rounded = half_up(total_p / 100) * 100
    cgst = tax_p // 2
    return {"subtotal_p": base_p, "tax_p": tax_p, "cgst_p": cgst, "sgst_p": tax_p - cgst,
            "round_p": rounded - total_p, "total": rounded // 100}


def normalize_phone(raw: str | None, country: str = "91") -> str | None:
    if not raw or not raw.strip():
        return None
    digits = re.sub(r"\D", "", raw)
    if digits.startswith("00"):
        digits = digits[2:]
    if len(digits) == 10:
        digits = country + digits
    elif len(digits) == 11 and digits.startswith("0"):
        digits = country + digits[1:]
    if not 11 <= len(digits) <= 15:
        raise ValueError("Enter a valid phone number with 10 digits")
    return digits


def money(p: int) -> str:
    return f"{p / 100:,.2f}"


def receipt_text(bill: dict, cfg: dict) -> str:
    b, t = cfg["brand"], cfg["tax"]
    when = datetime.fromtimestamp(bill["ts"]).strftime("%d %b %Y, %I:%M %p")
    lines = [b["name"].upper()]
    for k in ("address", "phone"):
        if b[k]:
            lines.append(b[k])
    if b["gstin"]:
        lines.append(f"GSTIN {b['gstin']}")
    if b["fssai"]:
        lines.append(f"FSSAI {b['fssai']}")
    lines += ["", f"Bill {bill['bill_no']}", when, ""]
    for i in bill["items"]:
        q = int(i.get("qty", 1))
        lines.append(f"{i['label']}" + (f" x{q}" if q > 1 else "") + f"  Rs {i['price'] * q:g}")
    lines.append("")
    if bill["tax_p"]:
        lines += [f"Taxable value  Rs {money(bill['subtotal_p'])}", f"CGST {t['rate'] / 2:g}%  Rs {money(bill['cgst_p'])}",
                  f"SGST {t['rate'] / 2:g}%  Rs {money(bill['sgst_p'])}"]
    if bill["round_p"]:
        lines.append(f"Round off  Rs {money(bill['round_p'])}")
    lines += [f"TOTAL  Rs {bill['total']}", f"Paid by {bill['payment'].upper()}"]
    if bill.get("tendered") is not None:
        lines += [f"Cash given  Rs {bill['tendered']}", f"Change  Rs {bill['change_due']}"]
    if bill["status"] == "void":
        lines.insert(0, "*** VOID ***")
    if cfg["receipt"]["footer"]:
        lines += ["", cfg["receipt"]["footer"]]
    return "\n".join(lines)


def receipt_html(bill: dict, cfg: dict, auto_print=False) -> str:
    """80 mm thermal paper layout. Opens the print dialog when auto_print is set."""
    e = lambda s: html.escape(str(s))
    b, t = cfg["brand"], cfg["tax"]
    when = datetime.fromtimestamp(bill["ts"]).strftime("%d %b %Y, %I:%M %p")
    rows = "".join(f"<tr><td>{e(i['label'])}{' x' + str(i['qty']) if int(i.get('qty', 1)) > 1 else ''}</td><td>{i['price'] * int(i.get('qty', 1)):g}</td></tr>" for i in bill["items"])
    tax = ""
    if bill["tax_p"]:
        tax = (f"<tr><td>Taxable value</td><td>{money(bill['subtotal_p'])}</td></tr><tr><td>CGST {t['rate'] / 2:g}%</td><td>{money(bill['cgst_p'])}</td></tr>"
               f"<tr><td>SGST {t['rate'] / 2:g}%</td><td>{money(bill['sgst_p'])}</td></tr>")
    if bill["round_p"]:
        tax += f"<tr><td>Round off</td><td>{money(bill['round_p'])}</td></tr>"
    ids = "".join(f"<div>{e(k)} {e(b[v])}</div>" for k, v in (("GSTIN", "gstin"), ("FSSAI", "fssai")) if b[v])
    void = '<div class="void">VOID</div>' if bill["status"] == "void" else ""
    script = "<script>addEventListener('load',()=>print())</script>" if auto_print else ""
    return f"""<!doctype html><meta charset="utf-8"><title>Bill {e(bill['bill_no'])}</title>
<style>@page{{size:80mm auto;margin:0}}body{{font:13px/1.45 ui-monospace,Menlo,monospace;width:72mm;margin:4mm;color:#000}}
h1{{font-size:16px;margin:0;text-align:center}}.c{{text-align:center}}table{{width:100%;border-collapse:collapse;margin:6px 0}}td:last-child{{text-align:right}}
.t td{{border-top:1px dashed #000;font-weight:700;font-size:15px}}.void{{text-align:center;font-weight:700;font-size:20px;border:2px solid #000;margin:6px 0}}</style>
<h1>{e(b['name'])}</h1><div class="c">{e(b['address'])}<br>{e(b['phone'])}{ids}</div>{void}
<div>Bill {e(bill['bill_no'])}<br>{when}</div><table>{rows}{tax}<tr class="t"><td>TOTAL</td><td>Rs {bill['total']}</td></tr></table>
<div>Paid by {e(bill['payment'].upper())}</div><p class="c">{e(cfg['receipt']['footer'])}</p>{script}"""


def wa_link(phone: str, text: str) -> str:
    return f"https://wa.me/{phone}?text={quote(text)}"
