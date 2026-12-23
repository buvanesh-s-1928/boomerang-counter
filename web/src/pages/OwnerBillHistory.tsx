import { useCallback, useEffect, useState } from 'react'
import { GelatoShell } from '../GelatoShell'
import { api, clock, day, rupees, useEvents } from '../live'

type Branch = { id: number; code: string; name: string; address: string; is_primary: number }

type BillLineItem = {
  label: string
  qty?: number
  price: number
  net_g?: number
  grams?: number
  discount_p?: number
}

type OwnerBill = {
  id: number
  ts: number
  bill_no: string
  label: string
  items: BillLineItem[]
  qty: number
  weight_g: number
  subtotal_p: number
  discount_p: number
  tax_p: number
  cgst_p: number
  sgst_p: number
  round_p: number
  total: number
  payment: string
  payment_status: string
  status: 'paid' | 'void'
  bill_status: string
  void_reason: string | null
  tendered: number | null
  change_due: number | null
  staff: string | null
  branch_id: number
  branch_code: string
  branch_name: string
}

type OwnerBillsResponse = {
  branches: Branch[]
  selected: Branch | 'all'
  summary: { count: number; paid_count: number; paid_total: number; void_count: number }
  bills: OwnerBill[]
}

const DATE_FILTERS = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: '7d', label: 'Last 7 days' },
  { id: 'all', label: 'All dates' },
  { id: 'custom', label: 'Custom range' },
] as const

const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const formatDateTime = (ts: number) =>
  new Date(ts * 1000).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })

export default function OwnerBillHistory() {
  const [branchParam, setBranchParam] = useState<string>(() => sessionStorage.getItem('owner_branch') || '1')
  const [dateRange, setDateRange] = useState<'today' | 'yesterday' | '7d' | 'all' | 'custom'>('today')
  const [startDate, setStartDate] = useState(todayIso)
  const [endDate, setEndDate] = useState(todayIso)
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'cash' | 'upi' | 'card'>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'void'>('all')
  const [query, setQuery] = useState('')
  const [data, setData] = useState<OwnerBillsResponse | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [loadErr, setLoadErr] = useState('')

  const load = useCallback(() => {
    const params = new URLSearchParams({
      branch: branchParam,
      date_range: dateRange,
      payment: paymentFilter,
      status: statusFilter,
      q: query.trim(),
    })
    if (dateRange === 'custom') {
      params.set('start', startDate)
      params.set('end', endDate)
    }
    api<OwnerBillsResponse>(`/api/owner/bills?${params.toString()}`)
      .then((res) => {
        setLoadErr('')
        setData(res)
        const nextVal = res.selected === 'all' ? 'all' : String(res.selected.id)
        sessionStorage.setItem('owner_branch', nextVal)
        setSelectedId((cur) => (cur && res.bills.some((b) => b.id === cur) ? cur : res.bills[0]?.id ?? null))
      })
      .catch((err) => {
        setLoadErr((err as Error).message || 'Could not load Bill History.')
      })
  }, [branchParam, dateRange, startDate, endDate, paymentFilter, statusFilter, query])

  useEffect(load, [load])
  useEvents((e) => {
    if (e.type === 'bill' || e.type === 'changed') load()
  })

  const selectBranch = (val: string) => {
    sessionStorage.setItem('owner_branch', val)
    setBranchParam(val)
  }

  const branches = data?.branches ?? []
  const selectedBranch = data?.selected
  const isAll = selectedBranch === 'all'
  const bills = data?.bills ?? []
  const activeBill = bills.find((b) => b.id === selectedId) ?? null

  const csvStart = dateRange === 'custom' ? startDate : dateRange === 'yesterday' ? new Date(Date.now() - 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10) : todayIso()
  const csvEnd = dateRange === 'custom' ? endDate : csvStart

  return (
    <GelatoShell
      active="/owner/bills"
      title="Bill History"
      subtitle="Review staff-generated bills, payment methods, taxes, and receipts for each store branch."
      actions={
        <div className="row" style={{ gap: 10 }}>
          <label className="row" style={{ gap: 8 }}>
            <span className="g-mute" style={{ fontSize: 12.5, fontWeight: 700 }}>Branch:</span>
            <select
              aria-label="Select store branch"
              style={{ width: 'auto', minWidth: 220 }}
              value={branchParam}
              onChange={(e) => selectBranch(e.target.value)}
            >
              {branches.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name} ({b.code})
                </option>
              ))}
              {branches.length > 1 && <option value="all">All Branches ({branches.length})</option>}
            </select>
          </label>
          {(!isAll && (!selectedBranch || selectedBranch.id === 1)) && (
            <a className="g-btn sm" href={`/api/bills.csv?start=${csvStart}&end=${csvEnd}`}>
              Export CSV
            </a>
          )}
        </div>
      }
    >
      {loadErr && (
        <div className="g-cash-warning" role="alert">
          Unable to load bills ({loadErr}).
        </div>
      )}

      {/* SEARCH & FILTERS */}
      <section className="g-card" aria-label="Bill Filters" style={{ gap: 12, padding: '16px 20px' }}>
        <div className="row between" style={{ gap: 12 }}>
          <div className="row" style={{ gap: 8, flex: 1, minWidth: 240 }}>
            <input
              aria-label="Search by bill number"
              placeholder="Search by bill number (e.g. BM/26-27/00001), flavour, or staff…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ maxWidth: 420 }}
            />
          </div>

          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {DATE_FILTERS.map((df) => (
              <button
                key={df.id}
                type="button"
                className={`g-btn sm${dateRange === df.id ? ' primary' : ''}`}
                onClick={() => setDateRange(df.id)}
              >
                {df.label}
              </button>
            ))}
          </div>
        </div>

        {dateRange === 'custom' && (
          <div className="row" style={{ gap: 12, padding: '10px 14px', borderRadius: 14, background: 'var(--g-cream)', border: '1px solid var(--g-border)' }}>
            <label className="row" style={{ gap: 6 }}>
              <span className="g-mute" style={{ fontSize: 12.5 }}>From</span>
              <input type="date" style={{ width: 'auto' }} value={startDate} onChange={(e) => setStartDate(e.target.value)} aria-label="From date" />
            </label>
            <label className="row" style={{ gap: 6 }}>
              <span className="g-mute" style={{ fontSize: 12.5 }}>To</span>
              <input type="date" style={{ width: 'auto' }} value={endDate} onChange={(e) => setEndDate(e.target.value)} aria-label="To date" />
            </label>
          </div>
        )}

        <div className="row between" style={{ gap: 12 }}>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <label className="row" style={{ gap: 6 }}>
              <span className="g-mute" style={{ fontSize: 12.5, fontWeight: 700 }}>Payment:</span>
              <select
                aria-label="Filter by payment method"
                style={{ width: 'auto', minWidth: 130 }}
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value as 'all' | 'cash' | 'upi' | 'card')}
              >
                <option value="all">All Methods</option>
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
                <option value="card">Card</option>
              </select>
            </label>

            <label className="row" style={{ gap: 6 }}>
              <span className="g-mute" style={{ fontSize: 12.5, fontWeight: 700 }}>Status:</span>
              <select
                aria-label="Filter by bill status"
                style={{ width: 'auto', minWidth: 140 }}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'paid' | 'void')}
              >
                <option value="all">All Statuses</option>
                <option value="paid">Paid / Completed</option>
                <option value="void">Voided / Cancelled</option>
              </select>
            </label>
          </div>

          <div className="row" style={{ gap: 8 }}>
            <span className="g-pill pistachio g-num">
              {data?.summary.paid_count ?? 0} paid · {rupees(data?.summary.paid_total ?? 0)}
            </span>
            {(data?.summary.void_count ?? 0) > 0 && (
              <span className="g-pill danger g-num">{data!.summary.void_count} voided</span>
            )}
          </div>
        </div>
      </section>

      {/* BILL LIST + DETAILS PANEL */}
      <div className="g-bills-layout">
        <section className="g-card" aria-label="Bills List">
          <div className="row between">
            <div>
              <h3 style={{ margin: 0 }}>Transactions</h3>
              <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13 }}>
                {isAll ? 'All Boomerang Branches' : selectedBranch ? `${selectedBranch.name} (${selectedBranch.code})` : 'Loading…'}
              </p>
            </div>
            <span className="g-pill g-num">{bills.length} {bills.length === 1 ? 'bill' : 'bills'}</span>
          </div>

          {!data && !loadErr ? (
            <p className="g-mute">Loading bills…</p>
          ) : !bills.length ? (
            <div
              className="g-mute"
              style={{
                padding: '32px 16px',
                borderRadius: 16,
                background: 'var(--g-cream)',
                border: '1px dashed var(--g-border)',
                textAlign: 'center',
              }}
            >
              <b style={{ display: 'block', color: 'var(--g-cocoa-deep)' }}>No bills found</b>
              <span>No bills match the selected branch and filters.</span>
            </div>
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {bills.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={`g-bill-row${selectedId === b.id ? ' active' : ''}`}
                  style={b.status === 'void' ? { opacity: 0.7 } : undefined}
                  onClick={() => setSelectedId(b.id)}
                >
                  <div>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="g-num" style={{ fontWeight: 800, fontSize: 14 }}>{b.bill_no}</span>
                      {isAll && <span className="g-pill" style={{ fontSize: 10.5, padding: '1px 6px' }}>{b.branch_code}</span>}
                    </div>
                    <div className="g-mute g-num" style={{ fontSize: 12 }}>
                      {formatDateTime(b.ts)} · {b.staff ?? 'Counter'}
                    </div>
                  </div>

                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {b.label}
                    </div>
                    <div className="g-mute g-num" style={{ fontSize: 12 }}>
                      Qty: {b.qty}{b.weight_g > 0 ? ` · ${b.weight_g} g` : ''} · Subtotal ₹{(b.subtotal_p / 100).toFixed(2)} · Tax ₹{(b.tax_p / 100).toFixed(2)}
                    </div>
                  </div>

                  <div style={{ textAlign: 'right' }}>
                    <div className="g-num" style={{ fontWeight: 800, fontSize: 15.5 }}>{rupees(b.total)}</div>
                    <div className="row" style={{ gap: 4, justifyContent: 'flex-end', marginTop: 3 }}>
                      <span className="g-pill" style={{ fontSize: 11, padding: '2px 7px' }}>{b.payment.toUpperCase()}</span>
                      <span className={`g-pill ${b.status === 'paid' ? 'pistachio' : 'danger'}`} style={{ fontSize: 11, padding: '2px 7px' }}>
                        {b.payment_status}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* BILL DETAILS PANEL (READ-ONLY MONITORING + EXISTING PRINT) */}
        <aside className="g-card" aria-label="Bill Details">
          {!activeBill ? (
            <div style={{ padding: '28px 12px', textAlign: 'center', color: 'var(--g-cocoa-soft)' }}>
              <b style={{ display: 'block', color: 'var(--g-cocoa-deep)' }}>Select a bill</b>
              <span>Click any transaction to view its full breakdown.</span>
            </div>
          ) : (
            <div className="stack" style={{ gap: 14 }}>
              <div className="row between">
                <div>
                  <div className="row" style={{ gap: 8 }}>
                    <h3 className="g-num" style={{ margin: 0 }}>{activeBill.bill_no}</h3>
                    <span className="g-pill" style={{ fontSize: 11 }}>{activeBill.branch_code}</span>
                  </div>
                  <span className="g-mute g-num" style={{ fontSize: 12.5 }}>
                    {day(activeBill.ts)} · {clock(activeBill.ts)}
                    {activeBill.staff ? ` · ${activeBill.staff}` : ''}
                  </span>
                </div>
                <span className={`g-pill ${activeBill.status === 'paid' ? 'pistachio' : 'danger'}`}>
                  {activeBill.bill_status}
                </span>
              </div>

              <div className="g-receipt-paper">
                <div style={{ fontWeight: 800, fontSize: 12.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--g-cocoa-soft)' }}>
                  Items & Flavours
                </div>

                {activeBill.items.map((it, idx) => (
                  <div key={idx} className="row between" style={{ fontSize: 14, alignItems: 'flex-start' }}>
                    <span style={{ flex: 1 }}>
                      {it.label}
                      {(it.qty ?? 1) > 1 ? ` × ${it.qty}` : ''}
                      {it.net_g ? ` (${it.net_g} g)` : it.grams ? ` (${it.grams} g)` : ''}
                    </span>
                    <b className="g-num">{rupees(it.price * (it.qty ?? 1))}</b>
                  </div>
                ))}

                <div style={{ borderTop: '1px dashed #DECBC0', paddingTop: 10, display: 'grid', gap: 5, fontSize: 13.5 }}>
                  <div className="row between g-mute">
                    <span>Subtotal</span>
                    <span className="g-num">₹{(activeBill.subtotal_p / 100).toFixed(2)}</span>
                  </div>
                  {activeBill.discount_p > 0 && (
                    <div className="row between g-mute">
                      <span>Discount</span>
                      <span className="g-num">-₹{(activeBill.discount_p / 100).toFixed(2)}</span>
                    </div>
                  )}
                  <div className="row between g-mute">
                    <span>Tax (CGST ₹{(activeBill.cgst_p / 100).toFixed(2)} + SGST ₹{(activeBill.sgst_p / 100).toFixed(2)})</span>
                    <span className="g-num">₹{(activeBill.tax_p / 100).toFixed(2)}</span>
                  </div>
                  {activeBill.round_p !== 0 && (
                    <div className="row between g-mute">
                      <span>Round off</span>
                      <span className="g-num">{activeBill.round_p > 0 ? '+' : ''}₹{(activeBill.round_p / 100).toFixed(2)}</span>
                    </div>
                  )}
                  <div className="row between" style={{ fontSize: 20, fontWeight: 800, paddingTop: 4 }}>
                    <span className="g-serif">Final Bill Amount</span>
                    <span className="g-num">{rupees(activeBill.total)}</span>
                  </div>
                  <div className="row between g-mute" style={{ fontSize: 12.5 }}>
                    <span>Payment method</span>
                    <span>{activeBill.payment.toUpperCase()}</span>
                  </div>
                  <div className="row between g-mute" style={{ fontSize: 12.5 }}>
                    <span>Payment status</span>
                    <span>{activeBill.payment_status}</span>
                  </div>
                  <div className="row between g-mute" style={{ fontSize: 12.5 }}>
                    <span>Bill status</span>
                    <span>{activeBill.bill_status}</span>
                  </div>
                  {activeBill.tendered != null && activeBill.change_due != null && (
                    <div className="row between g-mute" style={{ fontSize: 12.5 }}>
                      <span>Cash given / change</span>
                      <span className="g-num">{rupees(activeBill.tendered)} / {rupees(activeBill.change_due)}</span>
                    </div>
                  )}
                  {activeBill.void_reason && (
                    <div className="g-cash-warning" style={{ fontSize: 12.5, marginTop: 4 }}>
                      Void reason: {activeBill.void_reason}
                    </div>
                  )}
                </div>
              </div>

              <div className="row">
                <button
                  type="button"
                  className="g-btn primary"
                  style={{ flex: 1 }}
                  onClick={() => window.open(`/api/bills/${activeBill.id}/receipt?print=true`, '_blank', 'width=420,height=640')}
                >
                  Print / Receipt View
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>
    </GelatoShell>
  )
}
