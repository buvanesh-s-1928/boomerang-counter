import { Download, Printer } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, clock, isoDay, rupees, weigh, type Line, type Menu, type Payment } from './api'
import { printBill } from './Sell'
import { Badge, Btn, Dialog, Empty, Field, Mark, Panel, Scoop, Problem, Scoops, useAct } from './ui'

type Bill = { id: number; ts: number; bill_no: string; items: Line[]; grams: number; total: number; payment: Payment; status: 'paid' | 'void'; tax_rate: number; subtotal_p: number; cgst_p: number; sgst_p: number; round_p: number; tendered: number | null; change_due: number | null; staff: string | null; mail: 'waiting' | 'sent' | 'failed' | null }
const paise = (n: number) => `₹${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const HOW = { cash: 'Cash', upi: 'UPI', demo: 'Demo QR' }, MAIL = { waiting: 'Email waiting', sent: 'Emailed', failed: 'Email failed' }

export default function Bills({ owner, menu, shop }: { owner: boolean; menu: Menu; shop: string }) {
  const colour = (id: string) => menu.flavours.find((f) => f.id === id)?.color ?? '#EEEEEE'
  const [day, setDay] = useState(isoDay()), [bills, setBills] = useState<Bill[] | null>(null), [open, setOpen] = useState<Bill | null>(null), [cancel, setCancel] = useState(false), [why, setWhy] = useState('')
  const { busy, error, act } = useAct()
  const load = () => act(() => api<{ bills: Bill[] }>(`bills?day=${day}`).then((r) => { setBills(r.bills); setOpen((o) => r.bills.find((b) => b.id === o?.id) ?? r.bills[0] ?? null) }))
  useEffect(() => { load() }, [day])
  const good = bills?.filter((b) => b.status === 'paid') ?? [], sum = good.reduce((n, b) => n + b.total, 0)
  return (
    <main className="page bills">
      <header><div><h1>Bills</h1><p>{bills?.length ? `${good.length} ${good.length === 1 ? 'bill' : 'bills'}, ${rupees(sum)} in all.` : 'Every sale, with its bill.'}</p></div>
        <div className="row"><input className="input" type="date" aria-label="Day" value={day} max={isoDay()} onChange={(e) => e.target.value && setDay(e.target.value)} />
          {owner && <a className="btn" data-kind="outline" href={`/api/export.csv?month=${day.slice(0, 7)}`} download><Download size={20} />Export month</a>}</div></header>
      <Panel>
        <Problem>{!cancel && error}</Problem>
        {bills?.length === 0 && <Empty pic="vanilla" title="No bills on this day">Bills appear here as soon as a sale is finished.</Empty>}
        <ul className="list">{bills?.map((b) => (
          <li key={b.id}><button className="bill" aria-current={open?.id === b.id || undefined} data-void={b.status === 'void' || undefined} onClick={() => setOpen(b)}>
            <Scoops of={[...new Set(b.items.flatMap((i) => i.flavours))].map((id) => ({ id, color: colour(id) }))} /><span>{b.items.map((i) => i.names.join(', ')).join('; ')}<small>{[clock(b.ts), b.items.length > 1 && `${b.items.length} cups`, weigh(b.grams), HOW[b.payment], b.staff, b.status === 'void' ? 'Cancelled' : b.mail && MAIL[b.mail]].filter(Boolean).join(', ')}</small></span><b>{rupees(b.total)}</b></button></li>
        ))}</ul>
      </Panel>
      <Panel className="paper" title={open ? `Bill ${open.bill_no}` : 'The bill'} side={open && (open.status === 'void' ? <Badge tone="bad">Cancelled</Badge> : <Badge tone="good">Paid</Badge>)}>
        {open ? <>
          <article className="slip" key={open.id} data-void={open.status === 'void' || undefined}>
            <header><Mark size={36} /><h3>{shop}</h3><p>{new Date(open.ts * 1000).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</p></header>
            <ul>{open.items.map((i, n) => <li key={n}><span className="pics">{i.flavours.slice(0, 2).map((id) => <Scoop key={id} f={{ id, color: colour(id) }} />)}</span><span>{i.names.join(', ')}<small>{open.items.length > 1 && `Cup ${n + 1}, `}{i.grams} g at {rupees(i.rate)} for 100 g</small></span><b>{rupees(i.price)}</b></li>)}</ul>
            {open.tax_rate > 0 && <dl><dt>Taxable value</dt><dd>{paise(open.subtotal_p)}</dd><dt>CGST {open.tax_rate / 2}%</dt><dd>{paise(open.cgst_p)}</dd><dt>SGST {open.tax_rate / 2}%</dt><dd>{paise(open.sgst_p)}</dd>{!!open.round_p && <><dt>Round off</dt><dd>{paise(open.round_p)}</dd></>}</dl>}
            <p className="sum"><span>Total</span><b className="fig">{rupees(open.total)}</b></p>
            <p className="how">{open.payment === 'demo' ? 'Exhibition demo. No money was taken.' : open.tendered != null ? `Paid ${rupees(open.tendered)} in cash, change ${rupees(open.change_due ?? 0)}.` : open.payment === 'upi' ? 'Paid by UPI.' : 'Paid in cash.'}</p>
          </article>
          <div className="row"><Btn onClick={() => printBill(open.id)}><Printer size={20} />Print</Btn>{owner && open.status === 'paid' && <Btn kind="ghost" onClick={() => { setWhy(''); setCancel(true) }}>Cancel this bill</Btn>}</div>
        </> : <p className="muted">Choose a bill to see it here.</p>}
      </Panel>
      {cancel && open && <Dialog title={`Cancel bill ${open.bill_no}?`} onClose={() => setCancel(false)}>
        <form onSubmit={async (e) => { e.preventDefault(); if (await act(() => api(`bills/${open.id}/void`, { reason: why }))) { setCancel(false); load() } }}>
          <p className="muted">{rupees(open.total)} comes off the day’s sales. The bill stays in the records, marked as cancelled.</p>
          <Field label="Reason"><input className="input" autoFocus required minLength={3} maxLength={120} value={why} onChange={(e) => setWhy(e.target.value)} /></Field>
          <Problem>{error}</Problem>
          <Btn type="submit" kind="danger" size="l" disabled={busy}>Cancel the bill</Btn>
        </form>
      </Dialog>}
    </main>
  )
}
