import { ChevronLeft, ChevronRight, Download, Printer } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, clock, isoDay, rupees, weigh, type Line, type Menu, type Payment } from './api'
import { lookOf } from './film/looks'
import { Btn, Dialog, Field, Paper, printBill, Problem, Scoops, useAct } from './ui'
import { Roll } from './wall'

type Bill = { id: number; ts: number; bill_no: string; items: Line[]; grams: number; total: number; payment: Payment; status: 'paid' | 'void'; tax_rate: number; subtotal_p: number; cgst_p: number; sgst_p: number; round_p: number; tendered: number | null; change_due: number | null; ref: string | null; void_reason: string | null; staff: string | null }
type Entry = { id: number; ts: number; kind: string; staff: string | null; why: string | null; what: string | null; grams: number | null; value: number | null }
type Sum = {
  total: number; bills: number; grams: number; demo: { total: number; bills: number }; by: { cash: number; upi: number }; top: { id: string; name: string; color: string; grams: number }[]
  log: Entry[]; closes: { id: number; ts: number; staff: string | null; expected: number; counted: number; left_in: number }[]; phones: { id: number; ts: number; staff: string | null }[]; drawer: { since: number | null; expected: number; bills: number }
}
const PAID = { cash: 'Cash', upi: 'UPI', demo: 'Demo' }
const paise = (p: number) => `₹${(p / 100).toFixed(2)}`
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** Each odd thing as one plain sentence, and what it was worth if money is involved. */
function tell(e: Entry): [string, number | null] {
  const why = e.why ? `, ${e.why[0].toLowerCase()}${e.why.slice(1)}` : ''
  switch (e.kind) {
    case 'typed': return [`Weight typed in by hand: ${e.grams} g`, e.value]
    case 'removed': return [`Cup taken off the bill: ${e.what}${why}`, e.value]
    case 'cleared': return [`Order cleared: ${e.what}${why}`, e.value]
    case 'not_billed': return [`${e.grams} g left the scale without a bill`, e.value]
    case 'added_after': return [`${e.grams} g added after the cup was priced`, e.value]
    case 'cheaper': return [`Changed to a cheaper flavour: ${e.what}`, e.value]
    case 'cancelled': return [`${e.what}, cancelled${why}`, e.value]
    case 'cash_off': return [`Cash did not match. ${e.what}`, e.value]
    default: return [e.what ?? e.kind, null]
  }
}

export default function Day({ owner, menu, shop, rev, onSet }: { owner: boolean; menu: Menu; shop: string; rev: number; onSet: (set: string) => void }) {
  const today = isoDay(), [day, setDay] = useState(today), [bills, setBills] = useState<Bill[] | null>(null), [sum, setSum] = useState<Sum | null>(null), [open, setOpen] = useState<number | null>(null), [photo, setPhoto] = useState<number | null>(null), [all, setAll] = useState(false)
  const { error, act } = useAct()
  const load = useCallback(() => { api<{ bills: Bill[] }>(`bills?day=${day}`).then((r) => setBills(r.bills)).catch(() => {}); if (owner) api<Sum>(`day?day=${day}`).then(setSum).catch(() => {}) }, [day, owner])
  useEffect(() => { load(); if (day !== isoDay()) return; const t = setInterval(load, 15_000); return () => clearInterval(t) }, [load, rev])
  const top = sum?.top[0]; useEffect(() => onSet(top ? lookOf(top).set : '#DCE7EE'), [top?.id])
  const by = useMemo(() => new Map(menu.flavours.map((f) => [f.id, f])), [menu])
  const step = (n: number) => { const d = new Date(`${day}T12:00`); d.setDate(d.getDate() + n); setDay(isoDay(d)) }
  const bill = bills?.find((b) => b.id === open), shown = all ? bills : bills?.slice(0, 12), only = sum && !sum.bills && sum.demo.bills > 0
  const name = day === today ? 'Today' : new Date(`${day}T12:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })
  const best = sum?.top.slice(0, 5) ?? [], most = best[0]?.grams || 1

  return (
    <main className="page">
      <header className="day-top">
        <div>
          <div className="row when"><Btn kind="bare" icon aria-label="The day before" onClick={() => step(-1)}><ChevronLeft size={24} /></Btn><h1>{name}</h1><Btn kind="bare" icon aria-label="The day after" disabled={day >= today} onClick={() => step(1)}><ChevronRight size={24} /></Btn>
            <input className="input" type="date" aria-label="Pick a day" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} /></div>
          {owner && sum && <><p className="big"><Roll value={only ? sum.demo.total : sum.total} prefix="₹" /></p>
            <p>{only ? `${plural(sum.demo.bills, 'demo bill')}, ${weigh(sum.grams)}. No money was taken.` : sum.bills ? `${plural(sum.bills, 'bill')}, ${weigh(sum.grams)}. Cash ${rupees(sum.by.cash)}, UPI ${rupees(sum.by.upi)}.${sum.demo.bills ? ` Plus ${plural(sum.demo.bills, 'demo bill')}, not counted.` : ''}` : 'Nothing sold yet.'}</p></>}
        </div>
        {best.length > 0 && <ol className="best" aria-label="Best sellers">{best.map((f) => <li key={f.id} style={{ '--k': .62 + .38 * f.grams / most } as React.CSSProperties}><img src={by.get(f.id) && lookOf(f) && `/tubs/${f.id}.webp`} alt="" onError={(e) => { e.currentTarget.src = '/tubs/coconut.webp' }} />{f.name}<small>{weigh(f.grams)}</small></li>)}</ol>}
      </header>

      <Problem>{error}</Problem>
      <div className="day">
        <section className="box glass-box">
          <header><h2>Bills</h2>{owner && <a className="btn" data-size="s" href={`/api/export.csv?month=${day.slice(0, 7)}`} download><Download size={17} />Month for the CA</a>}</header>
          {bills && !bills.length && <p className="blank">No bills on this day.</p>}
          <ul className="lines">{shown?.map((b) => <li key={b.id} data-void={b.status === 'void' || undefined}><button className="line" onClick={() => setOpen(b.id)}>
            <Scoops of={[...new Set(b.items.flatMap((i) => i.flavours))].map((id) => by.get(id) ?? { id, color: '#F6DDAA' })} />
            <span><b>{b.items.length > 1 ? `${b.items.length} cups` : b.items[0]?.names.join(', ')}</b><small>{clock(b.ts)}, {weigh(b.grams)}, {b.status === 'void' ? 'cancelled' : PAID[b.payment]}{b.staff && `, ${b.staff}`}</small></span><b>{rupees(b.total)}</b></button></li>)}</ul>
          {bills && bills.length > 12 && !all && <Btn className="more" onClick={() => setAll(true)}>Show all {bills.length}</Btn>}
        </section>

        <div className="stack">
          {owner && sum && <section className="box glass-box">
            <header><h2>Worth a look</h2></header>
            {!sum.log.length && <p className="blank">Nothing unusual.</p>}
            <ul className="lines log">{sum.log.map((e) => { const [say, worth] = tell(e); return <li key={e.id}><div className="line"><time>{clock(e.ts)}</time><span>{say}{e.staff && <small>{e.staff}</small>}</span><b>{worth ? (worth < 0 ? `-${rupees(-worth)}` : rupees(worth)) : ''}</b></div></li> })}</ul>
          </section>}
          {day === today && <Cash owner={owner} drawer={sum?.drawer} closes={sum?.closes ?? []} onDone={load} />}
          {owner && !!sum?.phones.length && <section className="box glass-box">
            <header><h2>Phone in hand</h2></header>
            <p>The camera thought a phone was being used. It can be wrong, so look before you ask. Photos go after a week.</p>
            <ul className="shots">{sum.phones.map((p) => <li key={p.id}><button onClick={() => setPhoto(p.id)} aria-label={`Photo at ${clock(p.ts)}`}><img src={`/api/phones/${p.id}.jpg`} alt="" loading="lazy" /></button><span>{clock(p.ts)}<Btn size="s" kind="bare" onClick={async () => { await act(() => api(`phones/${p.id}`, undefined, 'DELETE')); load() }}>Not a phone</Btn></span></li>)}</ul>
          </section>}
        </div>
      </div>

      {bill && <Receipt b={bill} shop={shop} owner={owner} onClose={() => setOpen(null)} onChange={load} />}
      {photo && <Dialog bare title="Photo" onClose={() => setPhoto(null)}><img className="shot-big" src={`/api/phones/${photo}.jpg`} alt="What the camera saw" onClick={() => setPhoto(null)} /></Dialog>}
    </main>
  )
}

function Receipt({ b, shop, owner, onClose, onChange }: { b: Bill; shop: string; owner: boolean; onClose: () => void; onChange: () => void }) {
  const [asking, setAsking] = useState(false), [reason, setReason] = useState(''), { busy, error, act } = useAct(), gone = b.status === 'void', typed = b.items.some((i) => i.source === 'typed')
  return (
    <Dialog bare title={`Bill ${b.bill_no}`} onClose={onClose}>
      <div className="receipt">
        <Paper title={shop} rows={b.items} total={b.total} stamp={{ text: gone ? 'Cancelled' : b.payment === 'demo' ? 'Demo' : 'Paid', bad: gone }}
          extra={b.tax_rate > 0 ? <dl className="tax"><dt>Taxable value</dt><dd>{paise(b.subtotal_p)}</dd><dt>CGST {b.tax_rate / 2}%</dt><dd>{paise(b.cgst_p)}</dd><dt>SGST {b.tax_rate / 2}%</dt><dd>{paise(b.sgst_p)}</dd>{!!b.round_p && <><dt>Round off</dt><dd>{paise(b.round_p)}</dd></>}</dl> : undefined}
          foot={<>Bill {b.bill_no}, {clock(b.ts)}{b.staff && `, ${b.staff}`}. {b.payment === 'demo' ? 'Exhibition demo. No money was taken.' : b.payment === 'upi' ? `Paid by UPI${b.ref ? `, reference ending ${b.ref}` : ''}.` : `Paid by cash${b.tendered ? `. Gave ${rupees(b.tendered)}, got back ${rupees(b.change_due ?? 0)}` : ''}.`}{typed && ' The weight was typed in.'}{gone && b.void_reason && ` Cancelled: ${b.void_reason}.`}</>} />
        <Problem>{error}</Problem>
        {asking ? <form className="glass-box solid" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api(`bills/${b.id}/void`, { reason }))) { onChange(); setAsking(false) } }}>
          <Field label="Why is it cancelled?" help={b.payment === 'cash' ? `Give ${rupees(b.total)} back from the drawer.` : 'The bill stays in the record, marked as cancelled.'}><input className="input" autoFocus required minLength={3} maxLength={120} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <div className="row"><Btn onClick={() => setAsking(false)}>Keep it</Btn><Btn type="submit" kind="bad" disabled={busy}>Cancel this bill</Btn></div></form>
          : <div className="row"><Btn kind="glass" onClick={() => printBill(b.id)}><Printer size={19} />Print</Btn>{owner && !gone && <Btn kind="glass" onClick={() => setAsking(true)}>Cancel bill</Btn>}<Btn kind="go" onClick={onClose}>Close</Btn></div>}
      </div>
    </Dialog>
  )
}

/** Staff count first and are not told what it should be. Only the owner sees the difference. */
function Cash({ owner, drawer, closes, onDone }: { owner: boolean; drawer?: Sum['drawer']; closes: Sum['closes']; onDone: () => void }) {
  const [open, setOpen] = useState(false), [f, setF] = useState({ counted: '', left: '' }), [said, setSaid] = useState(''), { busy, error, act } = useAct()
  const num = (k: keyof typeof f) => ({ className: 'input', inputMode: 'numeric' as const, required: true, value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value.replace(/\D/g, '').slice(0, 7) }) })
  const save = async () => {
    const r = await act(() => api<{ counted: number; diff?: number }>('close', { counted: +f.counted, left_in: +f.left })); if (!r) return
    setSaid(r.diff === undefined ? `Saved. You counted ${rupees(r.counted)}.` : r.diff === 0 ? 'Saved. It matches exactly.' : `Saved. ${rupees(Math.abs(r.diff))} ${r.diff < 0 ? 'short' : 'over'}.`); setOpen(false); setF({ counted: '', left: '' }); onDone()
  }
  return (
    <section className="box glass-box">
      <header><h2>Cash drawer</h2>{!open && <Btn size="s" onClick={() => { setSaid(''); setOpen(true) }}>Count it</Btn>}</header>
      {owner && drawer && !open && <p>There should be <b>{rupees(drawer.expected)}</b> in it{drawer.since ? `, from ${plural(drawer.bills, 'cash bill')} since the last count` : ''}.</p>}
      {!owner && !open && !said && <p>Count the drawer at the end of the day.</p>}
      {said && <p role="status"><b>{said}</b></p>}
      {open && <form className="stack" onSubmit={(e) => { e.preventDefault(); save() }}><Field label="Cash you counted, in rupees"><input {...num('counted')} autoFocus /></Field><Field label="Left in the drawer for tomorrow"><input {...num('left')} /></Field><Problem>{error}</Problem><div className="row"><Btn onClick={() => setOpen(false)}>Not now</Btn><Btn type="submit" kind="go" disabled={busy}>Save the count</Btn></div></form>}
      {owner && closes.length > 0 && <ul className="lines">{closes.map((c) => <li key={c.id}><div className="line"><time>{clock(c.ts)}</time><span>Counted {rupees(c.counted)}, left {rupees(c.left_in)}{c.staff && <small>{c.staff}</small>}</span><b>{c.counted === c.expected ? 'Matches' : `${rupees(Math.abs(c.counted - c.expected))} ${c.counted < c.expected ? 'short' : 'over'}`}</b></div></li>)}</ul>}
    </section>
  )
}
