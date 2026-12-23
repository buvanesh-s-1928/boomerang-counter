import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { GelatoShell } from '../GelatoShell'
import { ScoopArt } from '../art'
import { flavourPhoto } from '../flavourTheme'
import { api, clock, day, rupees, useEvents, useLive } from '../live'
import { Field, Modal, useAction } from '../ui'

type Branch = { id: number; code: string; name: string; address: string; is_primary: number }
type DatePreset = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'custom'
type ReportType = 'daily' | 'weekly' | 'monthly' | 'custom' | 'payment' | 'tax' | 'branch'

type FinanceTransaction = {
  id: number
  ts: number
  bill_no: string
  label: string
  items: { label: string; qty?: number; price: number; net_g?: number; grams?: number }[]
  subtotal_p: number
  tax_p: number
  cgst_p: number
  sgst_p: number
  round_p: number
  total: number
  payment: string
  payment_status: string
  status: 'paid' | 'void'
  void_reason: string | null
  tendered: number | null
  change_due: number | null
  staff: string | null
  branch_id: number
  branch_code: string
  branch_name: string
}

type CashMovement = {
  id: number
  branch_id: number
  branch_code?: string
  day: string
  kind: 'refund' | 'expense'
  amount: number
  note: string
  ts: number
  staff?: string | null
}

type FinanceResponse = {
  brand: string
  branches: Branch[]
  selected: Branch | 'all'
  period_label: string
  comp_label: string
  flavours: { id: string; name: string }[]
  summary: {
    total_revenue: number
    total_bills: number
    avg_bill: number
    cash_collections: number
    digital_collections: number
    prev_revenue: number
    revenue_change_pct: number | null
  }
  trend: { label: string; date?: string; sales: number; bills: number }[]
  payment_breakdown: { method: string; amount: number; count: number; pct: number }[]
  cash_drawer: {
    day: string
    opening_cash: number | null
    cash_sales: number
    cash_refunds: number
    cash_expenses: number
    expected_closing: number
    closing_counted: number | null
    diff: number | null
    movements: CashMovement[]
  }
  tax_summary: {
    rate: number
    cgst_rate: number
    sgst_rate: number
    inclusive: boolean
    taxable_sales_p: number
    total_tax_p: number
    cgst_p: number
    sgst_p: number
    by_branch: { branch_id: number; branch_code: string; branch_name: string; bills: number; taxable_p: number; cgst_p: number; sgst_p: number; tax_p: number }[]
    by_date: { date: string; bills: number; taxable_p: number; tax_p: number }[]
  }
  product_performance: {
    best: { id: string; name: string; image: string | null; qty: number; revenue: number; pct: number }[]
    least: { id: string; name: string; image: string | null; qty: number; revenue: number; pct: number }[]
  }
  branch_performance: { id: number; code: string; name: string; revenue: number; bills: number; avg_bill: number; cash: number; digital: number }[]
  transactions: FinanceTransaction[]
}

const DATE_PRESETS: { id: DatePreset; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: '7d', label: 'Last 7 Days' },
  { id: '30d', label: 'Last 30 Days' },
  { id: 'month', label: 'This Month' },
  { id: 'custom', label: 'Custom Date Range' },
]

const REPORT_TYPES: { id: ReportType; label: string }[] = [
  { id: 'daily', label: 'Daily Sales' },
  { id: 'weekly', label: 'Weekly Sales' },
  { id: 'monthly', label: 'Monthly Sales' },
  { id: 'custom', label: 'Custom Date Range' },
  { id: 'payment', label: 'Payment Method' },
  { id: 'tax', label: 'Tax Summary' },
  { id: 'branch', label: 'Branch Performance' },
]

const PAY_COLORS: Record<string, string> = { cash: '#C7D9B6', upi: '#F3B7C3', card: '#D9C9E7' }
const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const formatDateTime = (ts: number) =>
  new Date(ts * 1000).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

function ProductThumb({ item }: { item: { id: string; name: string; image: string | null } }) {
  const [err, setErr] = useState(false)
  if (err) {
    return (
      <div style={{ width: 44, height: 32, borderRadius: 8, background: 'var(--g-cream)', display: 'grid', placeItems: 'center', flex: 'none' }}>
        <ScoopArt color="#F3B7C3" id={item.id} size={26} />
      </div>
    )
  }
  return (
    <img
      src={flavourPhoto({ id: item.id, image: item.image })}
      alt={item.name}
      onError={() => setErr(true)}
      style={{ width: 44, height: 32, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--g-border)', flex: 'none' }}
    />
  )
}

export default function AnalysisFinance() {
  const { toast } = useLive()
  const { busy, run } = useAction(toast)

  const [branchParam, setBranchParam] = useState<string>(() => sessionStorage.getItem('owner_branch') || '1')
  const [dateRange, setDateRange] = useState<DatePreset>('today')
  const [startDate, setStartDate] = useState(todayIso)
  const [endDate, setEndDate] = useState(todayIso)
  const [cashDay, setCashDay] = useState(todayIso)
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'cash' | 'upi' | 'card'>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'void'>('all')
  const [flavourFilter, setFlavourFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [prodTab, setProdTab] = useState<'best' | 'least'>('best')
  const [reportType, setReportType] = useState<ReportType>('daily')
  const [data, setData] = useState<FinanceResponse | null>(null)
  const [loadErr, setLoadErr] = useState('')
  const [detailBill, setDetailBill] = useState<FinanceTransaction | null>(null)
  const [addingMov, setAddingMov] = useState(false)
  const [movForm, setMovForm] = useState<{ kind: 'refund' | 'expense'; amount: string; note: string }>({ kind: 'expense', amount: '', note: '' })

  const buildQuery = useCallback(() => {
    const p = new URLSearchParams({
      branch: branchParam,
      date_range: dateRange,
      cash_day: cashDay,
      payment: paymentFilter,
      status: statusFilter,
      flavour: flavourFilter,
      q: query.trim(),
    })
    if (dateRange === 'custom') {
      p.set('start', startDate)
      p.set('end', endDate)
    }
    return p
  }, [branchParam, dateRange, startDate, endDate, cashDay, paymentFilter, statusFilter, flavourFilter, query])

  const load = useCallback(() => {
    api<FinanceResponse>(`/api/owner/finance?${buildQuery().toString()}`)
      .then((res) => {
        setLoadErr('')
        setData(res)
        const nextVal = res.selected === 'all' ? 'all' : String(res.selected.id)
        sessionStorage.setItem('owner_branch', nextVal)
      })
      .catch((err) => {
        setLoadErr((err as Error).message || 'Could not load Analysis & Finance data.')
      })
  }, [buildQuery])

  useEffect(load, [load])
  useEvents((e) => {
    if (['bill', 'changed', 'reset'].includes(e.type)) load()
  })

  const selectBranch = (val: string) => {
    sessionStorage.setItem('owner_branch', val)
    setBranchParam(val)
  }

  const submitMovement = (e: FormEvent) => {
    e.preventDefault()
    const amt = Number(movForm.amount)
    if (!Number.isInteger(amt) || amt <= 0) return
    const targetBranch = data?.selected && data.selected !== 'all' ? data.selected.id : 1
    run(async () => {
      await api('/api/owner/finance/cash-movement', {
        branch_id: targetBranch,
        day: cashDay,
        kind: movForm.kind,
        amount: amt,
        note: movForm.note,
      })
      setMovForm({ kind: 'expense', amount: '', note: '' })
      setAddingMov(false)
      load()
    }, movForm.kind === 'refund' ? 'Cash refund recorded' : 'Cash expense recorded')
  }

  const branches = data?.branches ?? []
  const selectedBranch = data?.selected
  const isAll = selectedBranch === 'all'
  const sum = data?.summary ?? {
    total_revenue: 0,
    total_bills: 0,
    avg_bill: 0,
    cash_collections: 0,
    digital_collections: 0,
    prev_revenue: 0,
    revenue_change_pct: null,
  }
  const payList = (data?.payment_breakdown ?? []).filter((p) => p.amount > 0)
  const paySum = payList.reduce((s, p) => s + p.amount, 0)
  const cd = data?.cash_drawer
  const tax = data?.tax_summary
  const prodItems = data ? (prodTab === 'best' ? data.product_performance.best : data.product_performance.least) : []
  const trend = data?.trend ?? []
  const maxTrend = Math.max(1, ...trend.map((t) => t.sales))

  const reportHref = (ext: 'pdf' | 'csv') => {
    const p = buildQuery()
    p.set('report', reportType)
    return `/api/owner/finance/export.${ext}?${p.toString()}`
  }

  return (
    <GelatoShell
      active="/owner/finance"
      title="Analysis & Finance"
      subtitle="Track sales, monitor financial performance and understand your business."
      actions={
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
      }
    >
      {loadErr && (
        <div className="g-cash-warning" role="alert">
          Unable to load financial data ({loadErr}).
        </div>
      )}

      {/* DATE & FILTER CONTROLS */}
      <section className="g-card" aria-label="Financial Filters" style={{ gap: 12, padding: '16px 20px' }}>
        <div className="row between" style={{ gap: 12 }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {DATE_PRESETS.map((dp) => (
              <button
                key={dp.id}
                type="button"
                className={`g-btn sm${dateRange === dp.id ? ' primary' : ''}`}
                onClick={() => setDateRange(dp.id)}
              >
                {dp.label}
              </button>
            ))}
          </div>

          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <select
              aria-label="Filter by payment method"
              style={{ width: 'auto', minWidth: 130 }}
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as 'all' | 'cash' | 'upi' | 'card')}
            >
              <option value="all">All Payments</option>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="card">Card</option>
            </select>
            <select
              aria-label="Filter by transaction status"
              style={{ width: 'auto', minWidth: 135 }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'paid' | 'void')}
            >
              <option value="all">All Statuses</option>
              <option value="paid">Paid Bills</option>
              <option value="void">Voided Bills</option>
            </select>
            <select
              aria-label="Filter by flavour"
              style={{ width: 'auto', minWidth: 160 }}
              value={flavourFilter}
              onChange={(e) => setFlavourFilter(e.target.value)}
            >
              <option value="all">All Flavours</option>
              {(data?.flavours ?? []).map((fl) => (
                <option key={fl.id} value={fl.id}>{fl.name}</option>
              ))}
            </select>
          </div>
        </div>

        {dateRange === 'custom' && (
          <div className="row" style={{ gap: 12, padding: '10px 14px', borderRadius: 14, background: 'var(--g-cream)', border: '1px solid var(--g-border)' }}>
            <label className="row" style={{ gap: 6 }}>
              <span className="g-mute" style={{ fontSize: 12.5 }}>Start Date</span>
              <input type="date" style={{ width: 'auto' }} value={startDate} onChange={(e) => setStartDate(e.target.value)} aria-label="Custom start date" />
            </label>
            <label className="row" style={{ gap: 6 }}>
              <span className="g-mute" style={{ fontSize: 12.5 }}>End Date</span>
              <input type="date" style={{ width: 'auto' }} value={endDate} onChange={(e) => setEndDate(e.target.value)} aria-label="Custom end date" />
            </label>
          </div>
        )}
      </section>

      {/* FIVE FINANCIAL OVERVIEW CARDS */}
      <div className="g-kpi-strip" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))' }}>
        <section className="g-card" aria-label="Total Revenue" style={{ gap: 6 }}>
          <span className="g-pill pink" style={{ width: 'fit-content' }}>Total Revenue</span>
          <div className="g-revenue-amount g-num" style={{ fontSize: 28 }}>{data ? rupees(sum.total_revenue) : '—'}</div>
          <span className="g-mute" style={{ fontSize: 12.5 }}>
            {sum.revenue_change_pct !== null
              ? `${sum.revenue_change_pct >= 0 ? '▲' : '▼'} ${Math.abs(sum.revenue_change_pct)}% ${data?.comp_label}`
              : data?.period_label ?? 'Selected period'}
          </span>
        </section>

        <section className="g-card" aria-label="Total Bills" style={{ gap: 6 }}>
          <span className="g-pill lavender" style={{ width: 'fit-content' }}>Total Bills</span>
          <div className="g-revenue-amount g-num" style={{ fontSize: 28 }}>{data ? sum.total_bills : '—'}</div>
          <span className="g-mute" style={{ fontSize: 12.5 }}>Completed paid bills</span>
        </section>

        <section className="g-card" aria-label="Average Bill Value" style={{ gap: 6 }}>
          <span className="g-pill peach" style={{ width: 'fit-content' }}>Average Bill Value</span>
          <div className="g-revenue-amount g-num" style={{ fontSize: 28 }}>{data ? rupees(sum.avg_bill) : '—'}</div>
          <span className="g-mute" style={{ fontSize: 12.5 }}>Total revenue / completed bills</span>
        </section>

        <section className="g-card" aria-label="Cash Collections" style={{ gap: 6 }}>
          <span className="g-pill pistachio" style={{ width: 'fit-content' }}>Cash Collections</span>
          <div className="g-revenue-amount g-num" style={{ fontSize: 28 }}>{data ? rupees(sum.cash_collections) : '—'}</div>
          <span className="g-mute" style={{ fontSize: 12.5 }}>Physical cash bills</span>
        </section>

        <section className="g-card" aria-label="Digital Collections" style={{ gap: 6 }}>
          <span className="g-pill pink" style={{ width: 'fit-content' }}>Digital Collections</span>
          <div className="g-revenue-amount g-num" style={{ fontSize: 28 }}>{data ? rupees(sum.digital_collections) : '—'}</div>
          <span className="g-mute" style={{ fontSize: 12.5 }}>UPI & Card payments</span>
        </section>
      </div>

      {/* SALES PERFORMANCE + PAYMENT BREAKDOWN */}
      <div className="g-two-col">
        <section className="g-card" aria-label="Sales Performance">
          <div className="row between">
            <div>
              <h3 style={{ margin: 0 }}>Sales Performance</h3>
              <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13 }}>
                {data?.period_label ?? 'Selected period'} · {isAll ? 'All Branches' : selectedBranch ? selectedBranch.name : 'Branch'}
              </p>
            </div>
            {sum.revenue_change_pct !== null && (
              <span className={`g-pill ${sum.revenue_change_pct >= 0 ? 'pistachio' : 'danger'} g-num`}>
                {sum.revenue_change_pct >= 0 ? '▲' : '▼'} {Math.abs(sum.revenue_change_pct)}% {data?.comp_label}
              </span>
            )}
          </div>

          {!trend.some((t) => t.sales > 0) ? (
            <div className="g-mute" style={{ padding: '32px 12px', textAlign: 'center', background: 'var(--g-cream)', borderRadius: 14, border: '1px dashed var(--g-border)' }}>
              No completed sales recorded for {data?.period_label ?? 'this period'}.
            </div>
          ) : (
            <svg viewBox="0 0 540 185" width="100%" role="img" aria-label="Sales trend chart">
              {trend.map((pt, i) => {
                const slotW = 516 / Math.max(1, trend.length)
                const bw = Math.min(28, Math.max(6, slotW * 0.65))
                const x = 12 + i * slotW + (slotW - bw) / 2
                const bh = pt.sales > 0 ? Math.max(6, Math.round((pt.sales / maxTrend) * 124)) : 3
                const y = 144 - bh
                const showLabel = trend.length <= 15 || i % Math.ceil(trend.length / 8) === 0
                return (
                  <g key={`${pt.label}-${i}`}>
                    <rect x={x} y={y} width={bw} height={bh} rx="6" fill={pt.sales > 0 ? '#F3B7C3' : '#EFE2D2'}>
                      <title>{`${pt.date || pt.label}: ${rupees(pt.sales)} (${pt.bills} bills)`}</title>
                    </rect>
                    {showLabel && (
                      <text x={x + bw / 2} y="168" textAnchor="middle" fontSize="10.5" fill="#876B60">
                        {pt.label}
                      </text>
                    )}
                  </g>
                )
              })}
            </svg>
          )}
        </section>

        <section className="g-card" aria-label="Payment Breakdown">
          <div className="row between">
            <div>
              <h3 style={{ margin: 0 }}>Payment Breakdown</h3>
              <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13 }}>
                Supported methods: Cash, UPI, and Card.
              </p>
            </div>
            <span className="g-pill lavender g-num">{sum.total_bills} paid</span>
          </div>

          {!payList.length ? (
            <div className="g-mute" style={{ padding: '32px 12px', textAlign: 'center', background: 'var(--g-cream)', borderRadius: 14, border: '1px dashed var(--g-border)' }}>
              No payment collections recorded in this range.
            </div>
          ) : (
            <div className="row" style={{ gap: 22, alignItems: 'center' }}>
              <svg viewBox="0 0 140 140" width="136" height="136" aria-label="Payment breakdown donut chart">
                {(() => {
                  const r = 46
                  const circ = 2 * Math.PI * r
                  let offset = 0
                  return payList.map((p) => {
                    const frac = p.amount / paySum
                    const dash = frac * circ
                    const el = (
                      <circle
                        key={p.method}
                        cx="70"
                        cy="70"
                        r={r}
                        fill="none"
                        stroke={PAY_COLORS[p.method] ?? '#F6D4A5'}
                        strokeWidth="20"
                        strokeDasharray={`${dash} ${circ - dash}`}
                        strokeDashoffset={-offset}
                        transform="rotate(-90 70 70)"
                      />
                    )
                    offset += dash
                    return el
                  })
                })()}
                <text x="70" y="74" textAnchor="middle" fontSize="13.5" fontWeight="800" fill="#4A332A">
                  {rupees(paySum)}
                </text>
              </svg>
              <div className="stack" style={{ flex: 1, gap: 10 }}>
                {(data?.payment_breakdown ?? []).map((p) => (
                  <div key={p.method} className="g-drawer-row" style={{ padding: '8px 12px' }}>
                    <span className="row" style={{ gap: 8 }}>
                      <span style={{ width: 12, height: 12, borderRadius: 4, background: PAY_COLORS[p.method] ?? '#F6D4A5', display: 'inline-block' }} />
                      <b style={{ textTransform: 'uppercase', fontSize: 13 }}>{p.method}</b>
                      <span className="g-mute g-num" style={{ fontSize: 12 }}>({p.count} {p.count === 1 ? 'bill' : 'bills'})</span>
                    </span>
                    <span className="g-num" style={{ fontWeight: 700 }}>
                      {rupees(p.amount)} · {p.pct}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* CASH DRAWER MANAGEMENT + TAX SUMMARY */}
      <div className="g-two-col">
        <section className="g-card" aria-label="Cash Drawer Management">
          <div className="row between" style={{ gap: 10 }}>
            <div>
              <h3 style={{ margin: 0 }}>Cash Drawer</h3>
              <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13 }}>
                Expected = Opening + Cash Sales − Refunds − Expenses.
              </p>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <input
                type="date"
                aria-label="Cash drawer business date"
                style={{ width: 'auto' }}
                value={cashDay}
                onChange={(e) => setCashDay(e.target.value)}
              />
              {!isAll && (
                <button type="button" className="g-btn sm" onClick={() => setAddingMov(true)}>
                  + Refund / Expense
                </button>
              )}
            </div>
          </div>

          {cd ? (
            <div className="stack" style={{ gap: 8 }}>
              <div className="g-drawer-row">
                <span className="g-mute">Opening Cash (Recorded)</span>
                <b className="g-num">{cd.opening_cash != null ? rupees(cd.opening_cash) : 'Not recorded'}</b>
              </div>
              <div className="g-drawer-row">
                <span className="g-mute">Cash Sales (Completed Bills)</span>
                <b className="g-num">{rupees(cd.cash_sales)}</b>
              </div>
              <div className="g-drawer-row">
                <span className="g-mute">Cash Refunds (Recorded)</span>
                <b className="g-num">−{rupees(cd.cash_refunds)}</b>
              </div>
              <div className="g-drawer-row">
                <span className="g-mute">Cash Expenses (Recorded)</span>
                <b className="g-num">−{rupees(cd.cash_expenses)}</b>
              </div>
              <div className="g-drawer-row" style={{ background: 'var(--g-pistachio-soft)', borderColor: 'var(--g-pistachio)' }}>
                <b>Expected Closing Cash (Calculated)</b>
                <b className="g-num" style={{ fontSize: 18 }}>{rupees(cd.expected_closing)}</b>
              </div>
              <div className="g-drawer-row">
                <span className="g-mute">Closing Cash Count (Physically Verified)</span>
                <span className="row" style={{ gap: 6 }}>
                  <b className="g-num">{cd.closing_counted != null ? rupees(cd.closing_counted) : 'Pending verification'}</b>
                  {cd.diff != null && (
                    <span className={`g-pill ${cd.diff === 0 ? 'pistachio' : 'peach'} g-num`}>
                      {cd.diff === 0 ? 'Matched' : `${rupees(Math.abs(cd.diff))} ${cd.diff < 0 ? 'Short' : 'Over'}`}
                    </span>
                  )}
                </span>
              </div>
              {cd.movements.length > 0 && (
                <div className="stack" style={{ gap: 4, marginTop: 4 }}>
                  <span className="g-mute" style={{ fontSize: 12, fontWeight: 700 }}>Cash Adjustments ({cd.day})</span>
                  {cd.movements.map((m) => (
                    <div key={m.id} className="row between" style={{ fontSize: 12.5 }}>
                      <span>
                        <span className="g-pill peach" style={{ fontSize: 10.5, marginRight: 6 }}>{m.kind.toUpperCase()}</span>
                        {m.note || 'No note'}
                      </span>
                      <b className="g-num">−{rupees(m.amount)}</b>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="g-mute">Loading cash drawer…</p>
          )}
        </section>

        <section className="g-card" aria-label="Tax Summary">
          <div className="row between">
            <div>
              <h3 style={{ margin: 0 }}>Tax Summary</h3>
              <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13 }}>
                Recorded GST from completed bills ({tax ? `${tax.rate}% ${tax.inclusive ? 'inclusive' : 'exclusive'}` : '…'}).
              </p>
            </div>
            <span className="g-pill lavender">GST</span>
          </div>

          {tax ? (
            <div className="stack" style={{ gap: 8 }}>
              <div className="g-drawer-row">
                <span className="g-mute">Total Taxable Sales</span>
                <b className="g-num">₹{(tax.taxable_sales_p / 100).toFixed(2)}</b>
              </div>
              <div className="g-drawer-row">
                <span className="g-mute">CGST ({tax.cgst_rate}%)</span>
                <b className="g-num">₹{(tax.cgst_p / 100).toFixed(2)}</b>
              </div>
              <div className="g-drawer-row">
                <span className="g-mute">SGST ({tax.sgst_rate}%)</span>
                <b className="g-num">₹{(tax.sgst_p / 100).toFixed(2)}</b>
              </div>
              <div className="g-drawer-row" style={{ background: 'var(--g-lavender-soft)', borderColor: 'var(--g-lavender)' }}>
                <b>Total Tax Collected</b>
                <b className="g-num" style={{ fontSize: 18 }}>₹{(tax.total_tax_p / 100).toFixed(2)}</b>
              </div>

              {tax.by_branch.length > 1 && (
                <div className="stack" style={{ gap: 4, marginTop: 4 }}>
                  <span className="g-mute" style={{ fontSize: 12, fontWeight: 700 }}>Tax by Branch</span>
                  {tax.by_branch.map((tb) => (
                    <div key={tb.branch_id} className="row between" style={{ fontSize: 12.5 }}>
                      <span>{tb.branch_code} · {tb.branch_name}</span>
                      <span className="g-num">₹{(tb.tax_p / 100).toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              )}

              {tax.by_date.length > 1 && (
                <div className="stack" style={{ gap: 4, marginTop: 4 }}>
                  <span className="g-mute" style={{ fontSize: 12, fontWeight: 700 }}>Tax by Date (Latest)</span>
                  {tax.by_date.slice(0, 5).map((td) => (
                    <div key={td.date} className="row between" style={{ fontSize: 12.5 }}>
                      <span className="g-num">{td.date} ({td.bills} bills)</span>
                      <span className="g-num">₹{(td.tax_p / 100).toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="g-mute">Loading tax summary…</p>
          )}
        </section>
      </div>

      {/* PRODUCT PERFORMANCE + BRANCH PERFORMANCE */}
      <div className={data && data.branch_performance.length > 1 ? 'g-two-col' : 'stack'}>
        <section className="g-card" aria-label="Product Performance">
          <div className="row between">
            <div>
              <h3 style={{ margin: 0 }}>Product Performance</h3>
              <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13 }}>
                Calculated from actual completed bill line items.
              </p>
            </div>
            <div className="g-seg" role="tablist" aria-label="Product ranking view">
              <button type="button" role="tab" aria-selected={prodTab === 'best'} className={prodTab === 'best' ? 'on' : ''} onClick={() => setProdTab('best')}>
                Best-Selling
              </button>
              <button type="button" role="tab" aria-selected={prodTab === 'least'} className={prodTab === 'least' ? 'on' : ''} onClick={() => setProdTab('least')}>
                Least-Selling
              </button>
            </div>
          </div>

          {!prodItems.length ? (
            <div className="g-mute" style={{ padding: '24px 12px', textAlign: 'center', background: 'var(--g-cream)', borderRadius: 14, border: '1px dashed var(--g-border)' }}>
              No flavour sales recorded in {data?.period_label ?? 'this period'}.
            </div>
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {prodItems.map((p) => (
                <div key={p.id} className="g-drawer-row" style={{ padding: '8px 12px' }}>
                  <div className="row" style={{ gap: 10 }}>
                    <ProductThumb item={p} />
                    <div>
                      <b style={{ fontSize: 14 }}>{p.name}</b>
                      <div className="g-mute g-num" style={{ fontSize: 12 }}>
                        {p.qty} {p.qty === 1 ? 'scoop/unit' : 'scoops/units'} sold
                      </div>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <b className="g-num">{rupees(p.revenue)}</b>
                    <div className="g-mute g-num" style={{ fontSize: 12 }}>{p.pct}% share</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {data && data.branch_performance.length > 1 && (
          <section className="g-card" aria-label="Branch Performance">
            <div className="row between">
              <div>
                <h3 style={{ margin: 0 }}>Branch Performance</h3>
                <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13 }}>
                  Branch-wise comparison for {data.period_label} (no double-counting).
                </p>
              </div>
              <span className="g-pill pistachio">{data.branch_performance.length} Branches</span>
            </div>

            {(() => {
              const maxRev = Math.max(1, ...data.branch_performance.map((b) => b.revenue))
              return (
                <div className="stack" style={{ gap: 10 }}>
                  {data.branch_performance.map((bp) => (
                    <div key={bp.id} className="stack" style={{ gap: 4 }}>
                      <div className="row between" style={{ fontSize: 13.5 }}>
                        <b>{bp.name} ({bp.code})</b>
                        <b className="g-num">{rupees(bp.revenue)}</b>
                      </div>
                      <div style={{ height: 10, borderRadius: 999, background: 'var(--g-cream)', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${bp.revenue > 0 ? Math.max(3, (bp.revenue / maxRev) * 100) : 0}%`, background: '#F3B7C3', borderRadius: 999 }} />
                      </div>
                      <div className="row between g-mute g-num" style={{ fontSize: 12 }}>
                        <span>{bp.bills} bills · Avg {rupees(bp.avg_bill)}</span>
                        <span>Cash {rupees(bp.cash)} · Digital {rupees(bp.digital)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )
            })()}
          </section>
        )}
      </div>

      {/* FINANCIAL REPORTS & EXPORTS */}
      <section className="g-card" aria-label="Financial Reports">
        <div className="row between" style={{ gap: 12 }}>
          <div>
            <h3 style={{ margin: 0 }}>Financial Reports</h3>
            <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13 }}>
              Download verified PDF or Excel (CSV) reports matching current branch and date filters.
            </p>
          </div>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <select
              aria-label="Report type"
              style={{ width: 'auto', minWidth: 190 }}
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReportType)}
            >
              {REPORT_TYPES.map((rt) => (
                <option key={rt.id} value={rt.id}>{rt.label}</option>
              ))}
            </select>
            <a className="g-btn primary sm" href={reportHref('pdf')} download={`boomerang-${reportType}-report.pdf`}>
              Download as PDF
            </a>
            <a className="g-btn pistachio sm" href={reportHref('csv')} download={`boomerang-${reportType}-report.csv`}>
              Download as Excel
            </a>
          </div>
        </div>
      </section>

      {/* FINANCIAL TRANSACTIONS (REUSING REAL BILL RECORDS) */}
      <section className="g-card" aria-label="Financial Transactions">
        <div className="row between" style={{ gap: 12 }}>
          <div>
            <h3 style={{ margin: 0 }}>Financial Transactions</h3>
            <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13 }}>
              Click any bill to inspect full line items, taxes, and receipt details.
            </p>
          </div>
          <input
            aria-label="Search financial transactions by bill ID"
            placeholder="Search by Bill ID, flavour, or staff…"
            style={{ width: 260 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {!data?.transactions.length ? (
          <div className="g-mute" style={{ padding: '24px 12px', textAlign: 'center', background: 'var(--g-cream)', borderRadius: 14, border: '1px dashed var(--g-border)' }}>
            No financial transactions match the selected filters.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Bill ID</th>
                  <th>Date & Time</th>
                  <th>Branch</th>
                  <th>Method</th>
                  <th className="r">Subtotal</th>
                  <th className="r">Tax</th>
                  <th className="r">Final Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.transactions.map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => setDetailBill(t)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td className="g-num"><b>{t.bill_no}</b></td>
                    <td className="g-num g-mute">{formatDateTime(t.ts)}</td>
                    <td>{t.branch_code}</td>
                    <td><span className="g-pill" style={{ fontSize: 11 }}>{t.payment.toUpperCase()}</span></td>
                    <td className="r g-num">₹{(t.subtotal_p / 100).toFixed(2)}</td>
                    <td className="r g-num">₹{(t.tax_p / 100).toFixed(2)}</td>
                    <td className="r g-num"><b>{rupees(t.total)}</b></td>
                    <td>
                      <span className={`g-pill ${t.status === 'paid' ? 'pistachio' : 'danger'}`} style={{ fontSize: 11 }}>
                        {t.payment_status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* BILL DETAIL MODAL */}
      <Modal open={!!detailBill} onClose={() => setDetailBill(null)}>
        {detailBill && (
          <div className="stack" style={{ gap: 12 }}>
            <div className="row between">
              <div>
                <h3 className="g-num" style={{ margin: 0 }}>{detailBill.bill_no}</h3>
                <span className="g-mute g-num" style={{ fontSize: 12.5 }}>
                  {day(detailBill.ts)} · {clock(detailBill.ts)} · {detailBill.branch_name} ({detailBill.branch_code})
                </span>
              </div>
              <span className={`g-pill ${detailBill.status === 'paid' ? 'pistachio' : 'danger'}`}>
                {detailBill.payment_status}
              </span>
            </div>
            <div className="g-receipt-paper">
              {detailBill.items.map((it, idx) => (
                <div key={idx} className="row between" style={{ fontSize: 14 }}>
                  <span>{it.label}{(it.qty ?? 1) > 1 ? ` × ${it.qty}` : ''}</span>
                  <b className="g-num">{rupees(it.price * (it.qty ?? 1))}</b>
                </div>
              ))}
              <div style={{ borderTop: '1px dashed #DECBC0', paddingTop: 8, display: 'grid', gap: 4, fontSize: 13 }}>
                <div className="row between g-mute"><span>Subtotal</span><span className="g-num">₹{(detailBill.subtotal_p / 100).toFixed(2)}</span></div>
                <div className="row between g-mute"><span>CGST + SGST</span><span className="g-num">₹{(detailBill.tax_p / 100).toFixed(2)}</span></div>
                <div className="row between" style={{ fontSize: 18, fontWeight: 800 }}><span>Total</span><span className="g-num">{rupees(detailBill.total)}</span></div>
                <div className="row between g-mute"><span>Payment</span><span>{detailBill.payment.toUpperCase()}</span></div>
              </div>
            </div>
            <div className="row end">
              <button type="button" className="g-btn" onClick={() => setDetailBill(null)}>Close</button>
              <button
                type="button"
                className="g-btn primary"
                onClick={() => window.open(`/api/bills/${detailBill.id}/receipt?print=true`, '_blank', 'width=420,height=640')}
              >
                Print Receipt
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* RECORD CASH REFUND / EXPENSE MODAL */}
      <Modal open={addingMov} onClose={() => setAddingMov(false)}>
        <h3 style={{ marginTop: 0 }}>Record Cash Adjustment</h3>
        <p className="g-mute" style={{ fontSize: 13.5, marginTop: -4 }}>
          Record an actual cash refund or expense for {cashDay}.
        </p>
        <form className="stack" onSubmit={submitMovement}>
          <Field label="Type">
            <select value={movForm.kind} onChange={(e) => setMovForm({ ...movForm, kind: e.target.value as 'refund' | 'expense' })}>
              <option value="expense">Cash Expense</option>
              <option value="refund">Cash Refund</option>
            </select>
          </Field>
          <Field label="Amount (₹)">
            <input
              required
              inputMode="numeric"
              placeholder="e.g. 150"
              value={movForm.amount}
              onChange={(e) => setMovForm({ ...movForm, amount: e.target.value.replace(/\D/g, '').slice(0, 6) })}
            />
          </Field>
          <Field label="Reason / Note">
            <input
              maxLength={120}
              placeholder="e.g. Ice cubes purchase"
              value={movForm.note}
              onChange={(e) => setMovForm({ ...movForm, note: e.target.value })}
            />
          </Field>
          <div className="row end">
            <button type="button" className="g-btn" onClick={() => setAddingMov(false)}>Cancel</button>
            <button type="submit" className="g-btn primary" disabled={busy || !movForm.amount || Number(movForm.amount) <= 0}>
              Save Entry
            </button>
          </div>
        </form>
      </Modal>
    </GelatoShell>
  )
}
