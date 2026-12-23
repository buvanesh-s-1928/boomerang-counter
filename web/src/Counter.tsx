import { useEffect, useState } from 'react'
import { api, clock, rupees, useEvents, useLive, type Flavour } from './live'
import { ScoopArt } from './art'
import { Qr, upiLink } from './qr'
import { Modal, useAction } from './ui'
import { useCounterMic } from './voice/counterMic'

type Weight = { enabled: boolean; per100g: number; min_g: number; max_g: number; tare_g: number }
type Menu = { flavours: Flavour[]; containers: Record<string, { name: string; price: number }>; soldout: string[]; weight: Weight; cash: { big_note: number; senior_mode: boolean } }
type Line = { key: string; flavour: Flavour; scoops: 1 | 2 | 3; container: string; qty: number; weigh?: { flavours: Flavour[]; grams: number } }
type Done = { id: number; bill_no: string; total: number; change: number | null; tendered: number | null; whatsapp_queued: boolean; wa_link: string | null; phone: string }
const SIZE = ['', 'single', 'double', 'triple']
const SCRIPT: [string, string][] = [['greeting', 'Greet the customer'], ['offer', 'Offer an add-on'], ['total', 'Say the total'], ['payment', 'Ask how they’ll pay'], ['thanks', 'Say thank you']]

const net = (grams: number, m: Menu) => grams - m.weight.tare_g
const weighPrice = (fl: Flavour[], grams: number, m: Menu) => Math.max(1, Math.round(Math.max(...fl.map((f) => f.per100g || m.weight.per100g)) * net(grams, m) / 100))
const price = (l: Line, m: Menu) => l.weigh ? weighPrice(l.weigh.flavours, l.weigh.grams, m) : l.flavour.price * l.scoops + m.containers[l.container].price
const labelOf = (l: Line, m: Menu) => l.weigh ? `${l.weigh.flavours.map((f) => f.name).join(' + ')}, by weight, ${net(l.weigh.grams, m)} g` : `${l.flavour.name}, ${SIZE[l.scoops]}, ${m.containers[l.container].name.toLowerCase()}`
const NOTES = [500, 200, 100, 50, 20, 10, 5, 2, 1]
const giveBack = (n: number) => NOTES.reduce<string[]>((out, d) => { const k = Math.floor(n / d); n -= k * d; return k ? [...out, `${k} × ₹${d}`] : out }, []).join(' + ')
const itemBody = (l: Line, m: Menu) => l.weigh
  ? { label: labelOf(l, m), price: price(l, m), qty: 1, flavours: l.weigh.flavours.map((f) => f.id), grams: l.weigh.grams }
  : { label: labelOf(l, m), price: price(l, m), qty: l.qty, flavours: Array(l.scoops).fill(l.flavour.id) }

function Sale({ menu }: { menu: Menu }) {
  const { pub, toast } = useLive(), { busy, run } = useAction(toast)
  const [lines, setLines] = useState<Line[]>([])
  const [pay, setPay] = useState<'cash' | 'upi' | 'card' | ''>(''), [phone, setPhone] = useState(''), [given, setGiven] = useState(''), [mode, setMode] = useState<'scoops' | 'weight'>('scoops'), [mix, setMix] = useState<Flavour[]>([]), [grams, setGrams] = useState('')
  const [done, setDone] = useState<Done | null>(null), [preview, setPreview] = useState<string | null>(null)

  const gross = lines.reduce((s, l) => s + price(l, menu) * l.qty, 0)
  const tax = pub!.tax, gst = tax.inclusive ? gross - gross / (1 + tax.rate / 100) : gross * tax.rate / 100
  const total = tax.inclusive ? gross : Math.round(gross + gst)
  const add = (f: Flavour) => setLines((ls) => {
    const hit = ls.find((l) => l.flavour.id === f.id && l.scoops === 1 && l.container === 'cup')
    return hit ? ls.map((l) => (l === hit ? { ...l, qty: l.qty + 1 } : l)) : [...ls, { key: Math.random().toString(36), flavour: f, scoops: 1, container: 'cup', qty: 1 }]
  })
  const edit = (key: string, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)))
  const reset = () => { setLines([]); setPay(''); setPhone(''); setGiven(''); setMix([]); setGrams(''); setDone(null) }

  const body = () => ({ payment: pay || 'cash', phone: phone || null, items: lines.map((l) => itemBody(l, menu)) })
  const showPreview = () => run(async () => { const r = await api<{ html: string }>('/api/bills/preview', body()); setPreview(r.html) })
  const charge = () => run(async () => {
    const req: Record<string, unknown> = { payment: pay, phone: phone || null, items: lines.map((l) => itemBody(l, menu)) }
    if (pay === 'cash' && given !== '') req.tendered = +given
    const r = await api<Done>('/api/bills', req)
    setDone({ ...r, phone }); scrollTo({ top: 0, behavior: 'smooth' })
    return r
  })

  if (done) return (
    <section className="card done-card"><div className="tick">✓</div><h2>{rupees(done.total)} received</h2><p className="mute num">{done.bill_no}</p>
      {done.change ? <div className="change"><span>Give back</span><b className="num">{rupees(done.change)}</b><small>{giveBack(done.change)}</small>{menu.cash.senior_mode && <p className="mute">Count it out slowly and place it in their hand. Offer to help put it in their wallet.</p>}</div> : null}
      <div className="row" style={{ justifyContent: 'center' }}>
        <button className="btn" onClick={() => window.open(`/api/bills/${done.id}/receipt?print=true`, '_blank', 'width=420,height=640')}>Print bill</button>
        {done.whatsapp_queued ? <span className="chip ok">WhatsApp bill on its way</span> : done.wa_link ? <a className="btn" href={done.wa_link} target="_blank" rel="noreferrer">Send on WhatsApp</a> : null}
      </div>
      {!done.whatsapp_queued && !done.wa_link && <div className="row"><input style={{ width: 190 }} placeholder="Customer’s mobile number" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        <button className="btn" disabled={busy || phone.replace(/\D/g, '').length < 10} onClick={() => run(async () => { const r = await api(`/api/bills/${done.id}/phone`, { phone }); setDone({ ...done, whatsapp_queued: r.whatsapp_queued, wa_link: r.wa_link }) }, 'Number saved')}>Send bill</button></div>}
      <button className="btn primary big" onClick={reset}>New sale</button></section>
  )

  return (
    <section className="card">
      <div className="row between"><h3>New sale</h3>{lines.length > 0 && <button className="btn ghost sm" onClick={reset}>Clear</button>}</div>
      {menu.weight.enabled && <div className="seg" role="group" aria-label="Sell by"><button className={mode === 'scoops' ? 'on' : ''} onClick={() => setMode('scoops')}>Scoops</button><button className={mode === 'weight' ? 'on' : ''} onClick={() => setMode('weight')}>By weight</button></div>}
      {mode === 'weight' && <div className="weigh"><p className="sub" style={{ margin: 0 }}>Pick up to four flavours, put the tub on the scale and type the reading. Tub weight ({menu.weight.tare_g} g) is taken off. Rate {rupees(menu.weight.per100g)} per 100 g.</p>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{mix.map((f) => <span key={f.id} className="chip info">{f.name}</span>)}{!mix.length && <span className="mute">Tap flavours below</span>}</div>
        <div className="row"><input style={{ width: 165 }} inputMode="numeric" placeholder="Scale reading, g" value={grams} onChange={(e) => setGrams(e.target.value.replace(/\D/g, '').slice(0, 5))} />
          {[100, 250, 500, 1000].map((g) => <button key={g} className="btn sm" onClick={() => setGrams(String(g + menu.weight.tare_g))}>{g} g</button>)}
          <button className="btn primary" disabled={!mix.length || !grams || net(+grams, menu) < menu.weight.min_g || net(+grams, menu) > menu.weight.max_g} onClick={() => { setLines((ls) => [...ls, { key: Math.random().toString(36), flavour: mix[0], scoops: 1, container: 'cup', qty: 1, weigh: { flavours: mix, grams: +grams } }]); setMix([]); setGrams('') }}>Add {grams && mix.length ? rupees(weighPrice(mix, +grams, menu)) : ''}</button></div>
        {grams !== '' && (net(+grams, menu) < menu.weight.min_g || net(+grams, menu) > menu.weight.max_g) && <p className="error">Net weight must be {menu.weight.min_g} to {menu.weight.max_g} g.</p>}</div>}
      <div className="tiles">{menu.flavours.map((f) => <button key={f.id} className="tile" disabled={menu.soldout.includes(f.id)} style={{ ['--c' as string]: f.color, opacity: menu.soldout.includes(f.id) ? .4 : 1 }} onClick={() => mode === 'weight' ? setMix((m) => m.includes(f) ? m.filter((x) => x !== f) : m.length < 4 ? [...m, f] : m) : add(f)}><div className="tile-top"><b>{mix.includes(f) ? '✓ ' : ''}{f.name}</b><span className="tart"><ScoopArt color={f.color} id={f.id} src={f.image} size={28} /></span></div><span className="num">{menu.soldout.includes(f.id) ? 'Sold out' : rupees(f.price)}</span></button>)}</div>
      {lines.map((l) => <div key={l.key} className="line"><div>{l.weigh ? labelOf(l, menu) : l.flavour.name}{!l.weigh && <small className="row" style={{ gap: 6, marginTop: 4 }}>
          <select style={{ width: 'auto', padding: '4px 8px' }} value={l.scoops} onChange={(e) => edit(l.key, { scoops: +e.target.value as 1 | 2 | 3 })}><option value={1}>Single</option><option value={2}>Double</option><option value={3}>Triple</option></select>
          <select style={{ width: 'auto', padding: '4px 8px' }} value={l.container} onChange={(e) => edit(l.key, { container: e.target.value })}>{Object.entries(menu.containers).map(([k, c]) => <option key={k} value={k}>{c.name}{c.price ? ` +${c.price}` : ''}</option>)}</select></small>}</div>
          <span className="qty"><button aria-label="Fewer" onClick={() => l.qty > 1 ? edit(l.key, { qty: l.qty - 1 }) : setLines((ls) => ls.filter((x) => x !== l))}>−</button><b className="num" style={{ minWidth: 20, textAlign: 'center' }}>{l.qty}</b><button aria-label="More" onClick={() => edit(l.key, { qty: l.qty + 1 })}>+</button></span>
          <b className="num">{rupees(price(l, menu) * l.qty)}</b></div>)}
      {gross > 0 && <>
        <div className="sum"><div><span>{tax.inclusive ? 'Includes GST' : 'GST'} {tax.rate}%</span><span className="num">₹{gst.toFixed(2)}</span></div><div className="total"><span>Total</span><span className="num">{rupees(total)}</span></div></div>
        <div className="pay" role="group" aria-label="Payment">{(['cash', 'upi', 'card'] as const).map((p) => <button key={p} aria-pressed={pay === p} onClick={() => setPay(p)}>{p === 'upi' ? 'UPI' : p[0].toUpperCase() + p.slice(1)}</button>)}</div>
        {pay === 'cash' && <div className="cashbox"><label className="field">Cash received<input inputMode="numeric" placeholder={`Exact ${total}`} value={given} onChange={(e) => setGiven(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><button className="btn sm" onClick={() => setGiven(String(total))}>Exact</button>{[50, 100, 200, 500].filter((n) => n >= total).slice(0, 3).map((n) => <button key={n} className="btn sm" onClick={() => setGiven(String(n))}>₹{n}</button>)}{[100, 200, 500, 2000].filter((n) => n < total).length > 0 && <button className="btn sm" onClick={() => setGiven(String(Math.ceil(total / 100) * 100))}>₹{Math.ceil(total / 100) * 100}</button>}</div>
          {given !== '' && +given < total && <p className="error">₹{total - +given} short.</p>}
          {given !== '' && +given >= total && <div className="change"><span>Change to give</span><b className="num">{rupees(+given - total)}</b>{+given > total && <small>{giveBack(+given - total)}</small>}</div>}
          {given !== '' && +given >= menu.cash.big_note && <p className="mute">Large note: check it before accepting.</p>}</div>}
        {pay === 'upi' && (pub!.payment.upi_id
          ? <div className="upiqr"><Qr value={upiLink(pub!.payment, total, 'Boomerang')} size={160} label={`Pay ${rupees(total)} by UPI`} /><div><b>{rupees(total)} by UPI</b><p className="mute" style={{ margin: '4px 0 0' }}>Ask the customer to scan, then check the payment arrived in your bank or UPI app before you press the button.</p></div></div>
          : <p className="mute">Add your UPI ID in Settings to show a payment QR here.</p>)}
        <label className="field">Bill on WhatsApp (optional)<input inputMode="tel" placeholder="Customer’s mobile number" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
        <div className="row"><button className="btn primary big" style={{ flex: 1 }} disabled={!pay || busy || !total || (pay === 'cash' && given !== '' && +given < total)} onClick={charge}>{pay === 'upi' ? `Payment received · ${rupees(total)}` : pay ? `Charge ${rupees(total)}` : 'Choose how they’re paying'}</button>
          <button className="btn" disabled={busy} onClick={showPreview}>Preview bill</button></div>
        <Modal open={preview !== null} onClose={() => setPreview(null)}><h3>Bill preview</h3><p className="mute">This is how the bill will look. Nothing is saved or charged yet.</p>
          <iframe title="Bill preview" srcDoc={preview ?? ''} style={{ width: '100%', height: 360, border: '1px solid var(--line)', borderRadius: 12, background: '#fff' }} />
          <div className="row end"><button className="btn primary" onClick={() => setPreview(null)}>Looks right</button></div></Modal></>}
      {gross === 0 && <div className="empty"><b>Tap a flavour to start</b>Choose scoops or sell by weight above.</div>}
    </section>
  )
}

type Drawer = { open: { amount: number } | null; close: { amount: number; diff: number } | null; cash_sales: number; expected: number }

function CashDrawer() {
  const { toast } = useLive(), { busy, run } = useAction(toast)
  const [d, setD] = useState<Drawer | null>(null), [amt, setAmt] = useState(''), [note, setNote] = useState('')
  const load = () => api<Drawer>('/api/drawer').then(setD).catch(() => {})
  useEffect(() => { load() }, [])
  useEvents((e) => { if (e.type === 'changed' || e.type === 'bill') load() })
  if (!d) return null
  const kind = !d.open ? 'open' : !d.close ? 'close' : null
  const submit = () => run(async () => { await api('/api/drawer', { kind, amount: +amt, note }); setAmt(''); setNote(''); load() }, kind === 'open' ? 'Opening cash saved' : 'Closing count saved')
  return (
    <section className="card"><h3>Cash drawer</h3>
      {d.open && <p className="sub" style={{ margin: 0 }}>Opened with {rupees(d.open.amount)}. Cash sales today {rupees(d.cash_sales)}. The drawer should hold <b>{rupees(d.expected)}</b>.</p>}
      {d.close && <div className={`change`} style={{ background: d.close.diff === 0 ? '#e9f9f1' : '#fff3d6' }}><span>Closing count {rupees(d.close.amount)}</span><b className="num">{d.close.diff === 0 ? 'Matches' : `${rupees(Math.abs(d.close.diff))} ${d.close.diff < 0 ? 'short' : 'over'}`}</b>{d.close.diff !== 0 && <small>The owner has been told.</small>}</div>}
      {kind && <div className="cashbox"><label className="field">{kind === 'open' ? 'Count the cash in the drawer now (opening float)' : 'Count all the cash in the drawer (do not subtract anything)'}<input inputMode="numeric" value={amt} onChange={(e) => setAmt(e.target.value.replace(/\D/g, '').slice(0, 7))} placeholder="₹" /></label>
        {kind === 'close' && <label className="field">Anything to explain? (optional)<input value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} /></label>}
        <button className="btn primary" disabled={busy || amt === ''} onClick={submit}>{kind === 'open' ? 'Save opening cash' : 'Save closing count'}</button></div>}
    </section>
  )
}

function Availability({ menu, onChange }: { menu: Menu; onChange: () => void }) {
  const { toast } = useLive(), { run } = useAction(toast)
  const flip = (id: string) => run(async () => { const out = menu.soldout.includes(id) ? menu.soldout.filter((x) => x !== id) : [...menu.soldout, id]; await api('/api/menu/soldout', { ids: out }, 'PUT'); onChange() })
  return (
    <section className="card"><h3>Today’s flavours</h3><p className="sub">Tap a flavour when the tub runs out so staff cannot ring it up.</p>
      <div className="seg wrap" role="group" aria-label="Flavour availability">{menu.flavours.map((f) => <button key={f.id} className={menu.soldout.includes(f.id) ? '' : 'on'} aria-pressed={!menu.soldout.includes(f.id)} onClick={() => flip(f.id)}>{menu.soldout.includes(f.id) ? '✕ ' : ''}{f.name}</button>)}</div></section>
  )
}

function Shift() {
  const { state, pub, toast } = useLive()
  const mic = useCounterMic(!!pub!.sop.listen)
  const [said, setSaid] = useState<Set<string>>(new Set()), [notice, setNotice] = useState(false)
  const hour = new Date().getHours(), [tab, setTab] = useState<'opening' | 'closing'>(hour < 15 ? 'opening' : 'closing')
  useEvents((e) => {
    if (e.type === 'sop') setSaid((s) => new Set([...s, ...e.data.hits]))
    if (e.type === 'bill') setTimeout(() => setSaid(new Set()), 30000)
  })
  const list = state!.checklists[tab], doneN = list.items.filter((i) => i.done).length
  const tick = (text: string, done: boolean) => api('/api/checklists/tick', { kind: tab, item: text, done }).catch((e) => toast(e.message, true))
  const k = state!.report.kpis

  return (
    <div className="stack">
      <section className="card"><h3>Today</h3>
        <div className="stats"><div className="stat"><b className="num">{rupees(k.sales)}</b><span>Sales</span></div><div className="stat"><b className="num">{k.orders}</b><span>Bills</span></div><div className="stat"><b className="num">{state!.report.total ?? '–'}</b><span>SOP score</span></div></div></section>
      {pub!.sop.listen && <section className="card"><h3>Service script</h3>
        <p className="sub">Say these with each customer. Ticks appear as the counter microphone hears them.</p>
        <div className="checklist">{SCRIPT.map(([key, text]) => <div key={key} className="check" style={{ padding: '4px 10px' }}><span style={{ color: said.has(key) ? 'var(--mint)' : 'var(--line)', fontSize: 20 }}>●</span><span style={{ fontWeight: said.has(key) ? 600 : 500 }}>{text}</span></div>)}</div>
        <div className="mic">{mic.state === 'on' ? <><span className="dot">Listening</span><div className="lvl" style={{ ['--level' as string]: mic.level }}><i /></div><button className="btn sm" onClick={mic.stop}>Turn off</button></>
          : <><span className="dot off">Microphone off</span><span style={{ flex: 1 }} /><button className="btn primary sm" disabled={mic.state === 'starting'} onClick={() => (sessionStorage.getItem('noticed') ? mic.start() : setNotice(true))}>{mic.state === 'starting' ? 'Starting…' : 'Start listening'}</button></>}</div>
        {mic.error && <p className="error">{mic.error}</p>}
        <Modal open={notice} onClose={() => setNotice(false)}><h3>Before the microphone starts</h3><p>{pub!.sop.notice}</p>
          <div className="row end"><button className="btn" onClick={() => setNotice(false)}>Cancel</button><button className="btn primary" onClick={() => { sessionStorage.setItem('noticed', '1'); setNotice(false); mic.start() }}>I understand</button></div></Modal>
      </section>}
      <section className="card"><div className="row between"><h3>Routines</h3><div className="tabs" role="tablist" style={{ boxShadow: 'none', background: 'var(--bg)' }}>{(['opening', 'closing'] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t === 'opening' ? 'Opening' : 'Closing'}</button>)}</div></div>
        <div className="meter"><i style={{ width: `${(doneN / Math.max(1, list.items.length)) * 100}%` }} /></div><p className="sub" style={{ marginTop: 0 }}>{doneN} of {list.items.length} done · due by {clock(list.due)}</p>
        <div className="checklist">{list.items.map((i) => <label key={i.text}><input type="checkbox" checked={i.done} onChange={(e) => tick(i.text, e.target.checked)} />{i.text}{i.by && <span className="by">{i.by}</span>}</label>)}</div></section>
      <section className="card"><h3>Recent bills</h3>{!state!.bills.length ? <div className="empty">No bills yet today.</div> :
        <table className="table"><tbody>{state!.bills.slice(0, 6).map((b) => <tr key={b.id}><td><b className="num">{b.bill_no.split('/').pop()}</b><div className="mute" style={{ fontSize: 12 }}>{clock(b.ts)} · {b.payment.toUpperCase()}</div></td>
          <td className="r num">{b.status === 'void' ? <span className="chip bad">Void</span> : rupees(b.total)}</td><td className="r"><button className="btn ghost sm" onClick={() => window.open(`/api/bills/${b.id}/receipt?print=true`, '_blank', 'width=420,height=640')}>Print</button></td></tr>)}</tbody></table>}</section>
    </div>
  )
}

export default function Counter() {
  const { state } = useLive()
  const [tour, setTour] = useState(!localStorage.getItem('tour'))
  const [menu, setMenu] = useState<Menu | null>(null)
  const loadMenu = () => { api<Menu>('/api/menu').then(setMenu).catch(() => {}) }
  useEffect(() => { loadMenu() }, [])
  useEvents((e) => { if (e.type === 'changed') loadMenu() })
  const alerts = state!.report.incidents.filter((i) => i.status === 'open' && new Date(i.ts * 1000).toDateString() === new Date().toDateString())
  return (
    <main className="page">
      {tour && <section className="tour"><h3>Welcome. Here is your day in three steps</h3>
        <ol style={{ margin: 0 }}><li>Start the routine below when you open: tick each item as you do it.</li><li>Say the five script lines with every customer. They tick on the right as you speak.</li><li>Tap a flavour <b>Sold out</b> the moment a tub finishes.</li></ol>
        <div className="row"><button className="btn sm" onClick={() => { localStorage.setItem('tour', '1'); setTour(false) }}>Got it</button></div></section>}
      {state!.outbox.failed > 0 && <div className="banner bad" style={{ borderRadius: 12 }}>{state!.outbox.failed} message(s) could not be sent. Tell the owner.</div>}
      {alerts.some((a) => a.severity === 'critical') && <div className="banner bad" style={{ borderRadius: 12 }} role="alert">{alerts.find((a) => a.severity === 'critical')!.title}. Check it now.</div>}
      <div className="split"><div className="stack">{menu && <Sale menu={menu} />}<CashDrawer />{menu && <Availability menu={menu} onChange={loadMenu} />}</div><Shift /></div>
    </main>
  )
}
