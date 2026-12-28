'use strict'
const main = document.getElementById('bill'), link = location.pathname.replace(/\/$/, '')
const make = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e }

// The flavours that were bought, each in its cup, standing behind the bill.
function cups(flavours) {
  const box = make('div', null, 'cups n' + flavours.length)
  flavours.forEach((f, k) => { const i = make('img'); i.src = `/b/tubs/${f.pan}.webp`; i.alt = ''; i.style.animationDelay = `${k * 90}ms`; box.append(i) })
  return box
}

const send = (path, body) => fetch(link + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
  .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(typeof d.detail === 'string' ? d.detail : 'Something went wrong. Try again.'), { status: r.status }); return d })

function show(b) {
  const many = b.items.length > 1, shown = many ? b.items.map((i) => i.flavours.at(-1)) : [...new Map(b.items.flatMap((i) => i.flavours).map((f) => [f.pan + f.color, f])).values()]
  const some = shown.slice(0, 3); document.documentElement.style.setProperty('--set', some.at(-1).color); document.querySelector('.mark').remove()
  const paper = make('section', null, 'paper'), sheet = make('div'), list = make('ul')
  for (const [n, i] of b.items.entries()) { const li = make('li'), s = make('span'); s.append(make('b', i.names.join(', ')), make('small', `${many ? `Cup ${n + 1}, ` : ''}${i.grams} g at ₹${i.rate} for 100 g`)); li.append(s, make('b', `₹${i.price}`)); list.append(li) }
  sheet.append(make('header', b.shop.name), list)
  const sum = (k, v) => { const p = make('p', null, 'sum'); p.append(make('span', k), make('span', `₹${v}`)); sheet.append(p) }
  if (b.tax) { sum('Taxable value', b.tax.base); sum(`CGST ${b.tax.half}%`, b.tax.cgst); sum(`SGST ${b.tax.half}%`, b.tax.sgst) }
  if (b.round) sum('Round off', b.round)
  const total = make('p', null, 'total'); total.append(make('span', many ? `${b.items.length} cups` : 'Total'), make('b', `₹${b.total.toLocaleString('en-IN')}`))
  sheet.append(total, make('p', b.demo || b.paid, 'demo'))
  sheet.append(make('p', [`Bill ${b.bill_no}`, b.when, b.shop.address, b.shop.gstin && `GSTIN ${b.shop.gstin}`, b.shop.fssai && `FSSAI ${b.shop.fssai}`].filter(Boolean).join(', '), 'shop'))
  paper.append(sheet, make('span', b.cancelled ? 'Cancelled' : b.demo ? 'Demo' : 'Paid', b.cancelled ? 'stamp no' : 'stamp'))
  const parts = [cups(some), paper]
  if (b.mail) parts.push(mail())
  const text = `${b.shop.name}\n${b.items.map((i, n) => `${many ? `Cup ${n + 1}: ` : ''}${i.names.join(', ')}, ${i.grams} g: ₹${i.price}`).join('\n')}\nTotal ₹${b.total}\n${b.demo || b.paid}\nBill ${b.bill_no}\n${location.href}`
  const wa = make('a', 'Send it on WhatsApp', 'share'); wa.href = `https://wa.me/?text=${encodeURIComponent(text)}`; wa.rel = 'noreferrer'
  parts.push(wa)
  document.getElementById('wait').replaceWith(...parts)
}

function mail() {
  const f = make('form'), title = make('h2', 'Email me this bill'), box = make('input'), go = make('button', 'Send'), note = make('p', 'Only used to send this bill.', 'shop')
  Object.assign(box, { type: 'email', required: true, autocomplete: 'email', placeholder: 'you@example.com', inputMode: 'email' }); box.setAttribute('aria-label', 'Your email address'); note.style.margin = 0
  f.append(title, box, go, note)
  f.onsubmit = async (e) => {
    e.preventDefault(); go.disabled = true; go.textContent = 'Sending'
    try { await send('/mail', { address: box.value }); title.textContent = 'On its way'; note.textContent = `Look for it at ${box.value}`; note.className = 'shop'; box.remove(); go.remove() }
    catch (err) { note.textContent = err.message; note.className = 'bad'; go.disabled = false; go.textContent = 'Send' }
  }
  return f
}

let tries = 0
function open_() {
  send('/open').then(show).catch((e) => {
    if (e.status === undefined && ++tries < 6) return setTimeout(open_, 900)
    document.getElementById('wait').replaceWith(make('p', e.status === 404 ? e.message : 'Your phone could not reach the counter. Check your internet and scan again.', 'gone'))
  })
}
open_()
