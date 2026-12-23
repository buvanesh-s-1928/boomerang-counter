import { useCallback, useEffect, useMemo, useState } from 'react'
import { GelatoShell } from '../GelatoShell'
import { api, clock, day, rupees, useEvents, useLive } from '../live'
import { Field, Modal, useAction } from '../ui'

type BillSummary = {
  id: number
  ts: number
  bill_no: string
  label: string
  total: number
  payment: string
  status: 'paid' | 'void'
  phone: string | null
  void_reason: string | null
  staff: string | null
}

type BillDetail = BillSummary & {
  items: string
  subtotal_p: number
  tax_p: number
  cgst_p: number
  sgst_p: number
  round_p: number
  tendered: number | null
  change_due: number | null
}

const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)

export default function BillHistory() {
  const { pub, toast } = useLive()
  const { busy, run } = useAction(toast)
  const owner = pub!.user!.role === 'owner'

  const [date, setDate] = useState(todayIso())
  const [rows, setRows] = useState<BillSummary[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<BillDetail | null>(null)
  const [receiptHtml, setReceiptHtml] = useState<string | null>(null)
  const [waLink, setWaLink] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'void'>('all')
  const [voiding, setVoiding] = useState<BillSummary | null>(null)
  const [reason, setReason] = useState('')

  const load = useCallback(() => {
    api<{ day: string; bills: BillSummary[] }>(`/api/bills?day=${date}`)
      .then((r) => {
        setRows(r.bills)
        setSelectedId((cur) => (cur && r.bills.some((b) => b.id === cur) ? cur : r.bills[0]?.id ?? null))
      })
      .catch(() => {})
  }, [date])

  useEffect(load, [load])
  useEvents((e) => { if (e.type === 'bill' || e.type === 'changed') load() })

  useEffect(() => {
    if (!selectedId) {
      setDetail(null)
      setReceiptHtml(null)
      setWaLink(null)
      return
    }
    api<BillDetail>(`/api/bills/${selectedId}`).then(setDetail).catch(() => {})
    fetch(`/api/bills/${selectedId}/receipt`)
      .then((r) => (r.ok ? r.text() : ''))
      .then((html) => setReceiptHtml(html || null))
      .catch(() => {})
    api<{ text: string; wa_link: string | null }>(`/api/bills/${selectedId}/text`)
      .then((r) => setWaLink(r.wa_link))
      .catch(() => setWaLink(null))
  }, [selectedId])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((b) => {
      if (statusFilter !== 'all' && b.status !== statusFilter) return false
      if (q && !b.bill_no.toLowerCase().includes(q) && !b.label.toLowerCase().includes(q) && !(b.staff ?? '').toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [rows, query, statusFilter])

  const paidRows = rows.filter((b) => b.status === 'paid')
  const paidTotal = paidRows.reduce((s, b) => s + b.total, 0)

  const parsedItems = useMemo(() => {
    if (!detail) return []
    try {
      return JSON.parse(detail.items || '[]') as { label: string; qty?: number; price: number; net_g?: number }[]
    } catch {
      return []
    }
  }, [detail])

  return (
    <GelatoShell
      active="/bills"
      title="Bill History"
      subtitle="Browse completed transactions, inspect line-by-line receipts, and print or void bills."
      actions={
        <div className="row" style={{ gap: 10 }}>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            style={{ width: 'auto' }}
            aria-label="Filter date"
          />
          {owner && (
            <a className="g-btn" href={`/api/bills.csv?start=${date}&end=${date}`}>
              Export CSV
            </a>
          )}
        </div>
      }
    >
      <div className="g-bills-layout">
        {/* Left: Transaction List */}
        <section className="g-card">
          <div className="row between">
            <div className="row" style={{ gap: 8 }}>
              <span className="g-pill pistachio g-num">{paidRows.length} paid · {rupees(paidTotal)}</span>
              {rows.length - paidRows.length > 0 && (
                <span className="g-pill danger g-num">{rows.length - paidRows.length} void</span>
              )}
            </div>
            <div className="g-seg" role="group" aria-label="Status filter">
              {(['all', 'paid', 'void'] as const).map((k) => (
                <button key={k} className={statusFilter === k ? 'on' : ''} onClick={() => setStatusFilter(k)}>
                  {k[0].toUpperCase() + k.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <input
            placeholder="Search by bill number, flavour, or staff…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />

          {!filtered.length ? (
            <div style={{ padding: '32px 12px', textAlign: 'center', color: 'var(--g-cocoa-soft)' }}>
              <b style={{ display: 'block', color: 'var(--g-cocoa-deep)' }}>No bills found</b>
              <span>No matching transactions on {day(new Date(date).getTime() / 1000)}.</span>
            </div>
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {filtered.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={`g-bill-row${selectedId === b.id ? ' active' : ''}`}
                  style={b.status === 'void' ? { opacity: 0.65 } : undefined}
                  onClick={() => setSelectedId(b.id)}
                >
                  <div>
                    <div className="g-num" style={{ fontWeight: 800, fontSize: 14 }}>{b.bill_no}</div>
                    <div className="g-mute g-num" style={{ fontSize: 12 }}>
                      {clock(b.ts)} · {b.staff ?? 'Counter'}
                    </div>
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {b.label}
                    </div>
                    {b.void_reason && (
                      <div className="g-mute" style={{ fontSize: 12 }}>Void reason: {b.void_reason}</div>
                    )}
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="g-num" style={{ fontWeight: 800, fontSize: 15.5 }}>{rupees(b.total)}</div>
                    <div className="row" style={{ gap: 4, justifyContent: 'flex-end', marginTop: 3 }}>
                      <span className="g-pill" style={{ fontSize: 11, padding: '2px 7px' }}>{b.payment.toUpperCase()}</span>
                      <span className={`g-pill ${b.status === 'paid' ? 'pistachio' : 'danger'}`} style={{ fontSize: 11, padding: '2px 7px' }}>
                        {b.status === 'paid' ? 'Paid' : 'Void'}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Right: Receipt Detail Panel */}
        <aside className="g-card" aria-label="Receipt details">
          {!detail ? (
            <div style={{ padding: '28px 12px', textAlign: 'center', color: 'var(--g-cocoa-soft)' }}>
              <b style={{ display: 'block', color: 'var(--g-cocoa-deep)' }}>Select a bill</b>
              <span>Click any transaction on the left to inspect its receipt.</span>
            </div>
          ) : (
            <div className="stack" style={{ gap: 14 }}>
              <div className="row between">
                <div>
                  <h3 className="g-num">{detail.bill_no}</h3>
                  <span className="g-mute g-num" style={{ fontSize: 12.5 }}>
                    {day(detail.ts)} · {clock(detail.ts)}
                  </span>
                </div>
                <span className={`g-pill ${detail.status === 'paid' ? 'pistachio' : 'danger'}`}>
                  {detail.status === 'paid' ? 'Paid' : 'Voided'}
                </span>
              </div>

              <div className="g-receipt-paper">
                <div style={{ fontWeight: 800, fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--g-cocoa-soft)' }}>
                  Items Ordered
                </div>
                {parsedItems.map((it, idx) => (
                  <div key={idx} className="row between" style={{ fontSize: 14, alignItems: 'flex-start' }}>
                    <span style={{ flex: 1 }}>
                      {it.label}
                      {(it.qty ?? 1) > 1 ? ` × ${it.qty}` : ''}
                      {it.net_g ? ` (${it.net_g} g)` : ''}
                    </span>
                    <b className="g-num">{rupees(it.price * (it.qty ?? 1))}</b>
                  </div>
                ))}

                <div style={{ borderTop: '1px dashed #DECBC0', paddingTop: 10, display: 'grid', gap: 4, fontSize: 13.5 }}>
                  <div className="row between g-mute">
                    <span>Taxable subtotal</span>
                    <span className="g-num">₹{(detail.subtotal_p / 100).toFixed(2)}</span>
                  </div>
                  <div className="row between g-mute">
                    <span>GST (CGST + SGST)</span>
                    <span className="g-num">₹{(detail.tax_p / 100).toFixed(2)}</span>
                  </div>
                  <div className="row between" style={{ fontSize: 20, fontWeight: 800, paddingTop: 4 }}>
                    <span className="g-serif">Total</span>
                    <span className="g-num">{rupees(detail.total)}</span>
                  </div>
                  <div className="row between g-mute" style={{ fontSize: 12.5 }}>
                    <span>Payment method</span>
                    <span>{detail.payment.toUpperCase()}</span>
                  </div>
                  {detail.tendered != null && detail.change_due != null && (
                    <div className="row between g-mute" style={{ fontSize: 12.5 }}>
                      <span>Cash tendered / change</span>
                      <span className="g-num">{rupees(detail.tendered)} / {rupees(detail.change_due)}</span>
                    </div>
                  )}
                </div>
              </div>

              {receiptHtml && (
                <details>
                  <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 13.5, color: 'var(--g-cocoa-soft)' }}>
                    View formatted thermal receipt preview
                  </summary>
                  <iframe
                    title="Receipt preview"
                    srcDoc={receiptHtml}
                    style={{ width: '100%', height: 280, marginTop: 10, border: '1px solid var(--g-border)', borderRadius: 12, background: '#fff' }}
                  />
                </details>
              )}

              <div className="row">
                <button
                  type="button"
                  className="g-btn primary"
                  style={{ flex: 1 }}
                  onClick={() => window.open(`/api/bills/${detail.id}/receipt?print=true`, '_blank', 'width=420,height=640')}
                >
                  Print Receipt
                </button>
                {waLink && (
                  <a className="g-btn pistachio" href={waLink} target="_blank" rel="noreferrer">
                    WhatsApp
                  </a>
                )}
                {owner && detail.status === 'paid' && (
                  <button
                    type="button"
                    className="g-btn"
                    style={{ color: '#9F2A36' }}
                    onClick={() => { setVoiding(detail); setReason('') }}
                  >
                    Void
                  </button>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>

      <Modal open={!!voiding} onClose={() => setVoiding(null)}>
        <h3>Void {voiding?.bill_no}?</h3>
        <p className="mute">This keeps the bill on record marked void and updates daily reports.</p>
        <Field label="Reason">
          <input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus placeholder="e.g. Wrong flavour rung up" />
        </Field>
        <div className="row end">
          <button className="g-btn" onClick={() => setVoiding(null)}>Keep bill</button>
          <button
            className="g-btn primary"
            disabled={busy || reason.trim().length < 3}
            onClick={() =>
              run(async () => {
                await api(`/api/bills/${voiding!.id}/void`, { reason })
                setVoiding(null)
                load()
              }, 'Bill voided')
            }
          >
            Void bill
          </button>
        </div>
      </Modal>
    </GelatoShell>
  )
}
