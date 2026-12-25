import { useEffect, useState } from 'react'
import { api, clock, isoDay, rupees, weigh, type Line, type Payment } from './api'
import { printBill } from './Sell'
import { Dialog, Problem, useAct } from './ui'

type Bill = { id: number; ts: number; bill_no: string; items: Line[]; grams: number; total: number; payment: Payment; status: 'paid' | 'void'; staff: string | null; mail: 'waiting' | 'sent' | 'failed' | null }
const HOW = { cash: 'Cash', upi: 'UPI', demo: 'Demo QR' }, MAIL = { waiting: 'Email waiting', sent: 'Emailed', failed: 'Email failed' }

export default function Bills({ owner }: { owner: boolean }) {
  const [day, setDay] = useState(isoDay()), [bills, setBills] = useState<Bill[] | null>(null), [open, setOpen] = useState<Bill | null>(null), [cancel, setCancel] = useState(false), [why, setWhy] = useState('')
  const { busy, error, act } = useAct()
  const load = () => act(() => api<{ bills: Bill[] }>(`bills?day=${day}`).then((r) => { setBills(r.bills); setOpen((o) => r.bills.find((b) => b.id === o?.id) ?? r.bills[0] ?? null) }))
  useEffect(() => { load() }, [day])
  return (
    <main className="page bills">
      <section>
        <div className="row between"><h1>Bills</h1><div className="row"><input type="date" aria-label="Day" value={day} max={isoDay()} onChange={(e) => e.target.value && setDay(e.target.value)} />
          {owner && <a className="button" href={`/api/export.csv?month=${day.slice(0, 7)}`} download>Export this month</a>}</div></div>
        <Problem>{!cancel && error}</Problem>
        {bills?.length === 0 && <p className="hint">No bills on this day.</p>}
        <ul className="list">{bills?.map((b) => (
          <li key={b.id}><button aria-current={open?.id === b.id || undefined} data-void={b.status === 'void' || undefined} onClick={() => setOpen(b)}>
            <span className="time">{clock(b.ts)}</span><span>{b.items.map((i) => i.names.join(', ')).join('; ')}<small>{[weigh(b.grams), HOW[b.payment], b.staff, b.status === 'void' ? 'Cancelled' : b.mail && MAIL[b.mail]].filter(Boolean).join(', ')}</small></span><b>{rupees(b.total)}</b></button></li>
        ))}</ul>
      </section>
      {open && <section className="paper">
        <iframe key={open.id + open.status} src={`/api/bills/${open.id}/receipt`} title={`Bill ${open.bill_no}`} />
        <div className="row"><button onClick={() => printBill(open.id)}>Print</button>{owner && open.status === 'paid' && <button onClick={() => { setWhy(''); setCancel(true) }}>Cancel this bill</button>}</div>
      </section>}
      {cancel && open && <Dialog title={`Cancel bill ${open.bill_no}?`} onClose={() => setCancel(false)}>
        <form className="fields" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api(`bills/${open.id}/void`, { reason: why }))) { setCancel(false); load() } }}>
          <p>{rupees(open.total)} comes off the day’s sales. The bill stays in the records, marked as cancelled.</p>
          <label>Reason<input autoFocus required minLength={3} maxLength={120} value={why} onChange={(e) => setWhy(e.target.value)} /></label>
          <Problem>{error}</Problem>
          <button className="main" disabled={busy}>Cancel the bill</button>
        </form>
      </Dialog>}
    </main>
  )
}
