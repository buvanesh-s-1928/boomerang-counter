"""Bill maths and the printed receipt. Prices are whole rupees and tax is in paise, so nothing drifts."""
import html
from datetime import datetime


def fy_of(ts: float) -> str:
    d = datetime.fromtimestamp(ts)
    y = d.year if d.month >= 4 else d.year - 1
    return f"{y % 100:02d}-{(y + 1) % 100:02d}"


def bill_no(prefix: str, fy: str, seq: int) -> str:
    if fy == DEMO_FY:
        return f"DEMO/{seq:05d}"
    return f"{prefix}/{fy}/{seq:05d}"


def half_up(x: float) -> int:
    """Shop rounding: a half rounds up (Python's round() sends 94.5 to 94)."""
    return int(x + 0.5) if x >= 0 else -int(-x + 0.5)


def compute(items: list[dict], tax: dict) -> dict:
    """GST split into equal CGST and SGST. Totals are whole rupees; any rounding shows as round_off."""
    gross_p = sum(i["price"] for i in items) * 100
    r = tax["rate"] / 100
    if tax["inclusive"]:
        tax_p = gross_p - half_up(gross_p / (1 + r))
        base_p, total_p = gross_p - tax_p, gross_p
    else:
        tax_p = half_up(gross_p * r)
        base_p, total_p = gross_p, gross_p + tax_p
    rounded = half_up(total_p / 100) * 100
    cgst = tax_p // 2
    return {"subtotal_p": base_p, "tax_p": tax_p, "cgst_p": cgst, "sgst_p": tax_p - cgst,
            "round_p": rounded - total_p, "total": rounded // 100}


PAID = {"upi": "Paid by UPI", "cash": "Paid by cash", "demo": "Exhibition demo, no money taken"}
DEMO_FY = "demo"      # demo sales have numbers of their own, so the tax series never has a gap or a pretend bill


def money(p: int) -> str:
    return f"{p / 100:,.2f}"


def receipt_html(bill: dict, shop: dict) -> str:
    """80 mm thermal paper. The page prints itself."""
    e = lambda v: html.escape(str(v))
    when = datetime.fromtimestamp(bill["ts"]).strftime("%d %b %Y, %I:%M %p")
    many = len(bill["items"]) > 1
    rows = "".join(f"<tr><td>{f'Cup {n}: ' if many else ''}{e(', '.join(i['names']))}<br><small>{i['grams']} g at ₹{i['rate']} for 100 g{' (weight typed in)' if i['source'] == 'typed' else ''}</small></td><td>{i['price']}</td></tr>" for n, i in enumerate(bill["items"], 1))
    half = f"{bill['tax_rate'] / 2:g}%"
    if bill["tax_p"]:
        rows += (f"<tr><td>Taxable value</td><td>{money(bill['subtotal_p'])}</td></tr><tr><td>CGST {half}</td><td>{money(bill['cgst_p'])}</td></tr>"
                 f"<tr><td>SGST {half}</td><td>{money(bill['sgst_p'])}</td></tr>")
    if bill["round_p"]:
        rows += f"<tr><td>Round off</td><td>{money(bill['round_p'])}</td></tr>"
    top = "".join(f"<div>{e(label)}{e(shop[k])}</div>" for label, k in (("", "address"), ("", "phone"), ("GSTIN ", "gstin"), ("FSSAI ", "fssai")) if shop[k])
    cash = f"<div>Cash ₹{bill['tendered']}, change ₹{bill['change_due']}</div>" if bill["tendered"] is not None else ""
    void = f'<div class="void">Cancelled</div><p>{e(bill["void_reason"])}</p>' if bill["status"] == "void" else ""
    return f"""<!doctype html><html lang="en"><meta charset="utf-8"><title>Bill {e(bill['bill_no'])}</title>
<style>@page{{size:80mm auto;margin:0}}body{{font:13px/1.45 system-ui,sans-serif;width:72mm;margin:4mm;color:#000}}@media screen{{body{{margin:4mm auto}}}}
h1{{font-size:17px;margin:0;text-align:center}}.c{{text-align:center}}table{{width:100%;border-collapse:collapse;margin:8px 0}}td{{vertical-align:top;padding:2px 0}}td:last-child{{text-align:right}}
.t td{{border-top:1px dashed #000;font-weight:700;font-size:16px;padding-top:5px}}.void{{text-align:center;font-weight:700;font-size:20px;border:2px solid #000;margin:6px 0}}</style>
<h1>{e(shop['name'])}</h1><div class="c">{top}</div>{void}
<p>Bill {e(bill['bill_no'])}<br>{when}</p><table>{rows}<tr class="t"><td>Total</td><td>₹{bill['total']}</td></tr></table>
<div>{PAID[bill['payment']]}</div>{cash}<p class="c">{e(shop['footer'])}</p></html>"""
