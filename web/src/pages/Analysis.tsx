import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { Alerts } from '../Floor'
import { GelatoShell } from '../GelatoShell'
import { flavourPhoto } from '../flavourTheme'
import { api, initials, rupees, useEvents, useLive, type Flavour, type Incident } from '../live'
import { Bar, Field, Modal, useAction } from '../ui'
import Wizard from '../Wizard'

const Settings = lazy(() => import('../Settings'))

type TodayReport = {
  sales: {
    bills: number
    sales: number
    avg: number
    voids: number
    void_amount: number
    by_payment: Record<string, number>
    top: { name: string; count: number }[]
  }
  sales_change: number | null
  staff: { id: number; name: string; bills: number; sales: number; script: number | null; incidents: number }[]
  cash: { counted: number; net: number; cash_sales: number; off: { day: string; diff: number }[]; missing: boolean }
}

type Insights = {
  ready: boolean
  bills: number
  days: number
  hours: { hour: number; bills: number; sales: number; phone: number; empty: number }[]
  tips: string[]
  repeat_pct: number | null
}

type Drawer = {
  open: { amount: number } | null
  close: { amount: number; diff: number } | null
  cash_sales: number
  expected: number
}

type BillSummary = {
  id: number
  ts: number
  label: string
  total: number
  payment: string
  status: 'paid' | 'void'
}

type Member = { id: number; name: string; role: string }
type OwnerSub = 'analytics' | 'alerts' | 'team' | 'settings'

const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const PAY_COLORS: Record<string, string> = { cash: '#C7D9B6', upi: '#F3B7C3', card: '#D9C9E7' }

function TeamPanel() {
  const { toast, pub } = useLive()
  const { busy, run } = useAction(toast)
  const [list, setList] = useState<Member[]>([])
  const [f, setF] = useState({ name: '', pin: '', role: 'staff' })
  const [reset, setReset] = useState<Member | null>(null)
  const [pin, setPin] = useState('')
  const load = () => { api<Member[]>('/api/team').then(setList).catch(() => {}) }
  useEffect(() => { load() }, [])

  return (
    <div className="g-two-col">
      <section className="g-card">
        <h3>Your Team</h3>
        <table className="table">
          <tbody>
            {list.map((m) => (
              <tr key={m.id}>
                <td>
                  <span className="row" style={{ gap: 10 }}>
                    <span className="g-avatar">{initials(m.name)}</span>
                    <b>{m.name}</b>
                  </span>
                </td>
                <td>{m.role === 'owner' ? <span className="g-pill pink">Owner</span> : <span className="g-pill">Staff</span>}</td>
                <td className="r">
                  <span className="row end" style={{ flexWrap: 'nowrap' }}>
                    <button className="g-btn sm" onClick={() => { setReset(m); setPin('') }}>New PIN</button>
                    {m.id !== pub!.user!.id && (
                      <button
                        className="g-btn sm"
                        style={{ color: '#9F2A36' }}
                        onClick={() =>
                          confirm(`Remove ${m.name}?`) &&
                          run(async () => { await api(`/api/team/${m.id}`, undefined, 'DELETE'); load() }, 'Removed')
                        }
                      >
                        Remove
                      </button>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="g-card">
        <h3>Add Team Member</h3>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            run(async () => { await api('/api/team', f); setF({ name: '', pin: '', role: 'staff' }); load() }, 'Added')
          }}
        >
          <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={40} /></Field>
          <Field label="PIN" hint="4 to 8 digits">
            <input value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value })} required pattern="\d{4,8}" inputMode="numeric" type="password" autoComplete="new-password" />
          </Field>
          <Field label="Role">
            <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
              <option value="staff">Staff</option>
              <option value="owner">Owner</option>
            </select>
          </Field>
          <button className="g-btn primary" disabled={busy}>Add to team</button>
        </form>
      </section>

      <Modal open={!!reset} onClose={() => setReset(null)}>
        <h3>New PIN for {reset?.name}</h3>
        <Field label="PIN">
          <input value={pin} onChange={(e) => setPin(e.target.value)} pattern="\d{4,8}" inputMode="numeric" type="password" autoFocus />
        </Field>
        <div className="row end">
          <button className="g-btn" onClick={() => setReset(null)}>Cancel</button>
          <button
            className="g-btn primary"
            disabled={!/^\d{4,8}$/.test(pin)}
            onClick={() => run(async () => { await api(`/api/team/${reset!.id}/pin`, { pin }); setReset(null) }, 'PIN changed')}
          >
            Save PIN
          </button>
        </div>
      </Modal>
    </div>
  )
}

export default function Analysis() {
  const { pub, state, toast } = useLive()
  const { busy, run } = useAction(toast)
  const owner = pub!.user!.role === 'owner'

  const [sub, setSub] = useState<OwnerSub>(location.hash === '#settings' ? 'settings' : 'analytics')
  const [drawer, setDrawer] = useState<Drawer | null>(null)
  const [amt, setAmt] = useState('')
  const [note, setNote] = useState('')
  const [bills, setBills] = useState<BillSummary[]>([])
  const [flavours, setFlavours] = useState<Flavour[]>([])
  const [ownerToday, setOwnerToday] = useState<{ report: TodayReport; text: string } | null>(null)
  const [insights, setInsights] = useState<Insights | null>(null)
  const [cfg, setCfg] = useState<any>(null)

  const loadData = useCallback(() => {
    if (!pub?.user) return
    api<Drawer>('/api/drawer').then(setDrawer).catch(() => {})
    api<{ bills: BillSummary[] }>(`/api/bills?day=${todayIso()}`).then((r) => setBills(r.bills)).catch(() => {})
    api<{ flavours: Flavour[] }>('/api/menu').then((m) => setFlavours(m.flavours)).catch(() => {})
    if (owner) {
      api<{ report: TodayReport; text: string }>('/api/owner/today').then(setOwnerToday).catch(() => {})
      api<Insights>('/api/owner/insights').then(setInsights).catch(() => {})
      api('/api/settings').then(setCfg).catch(() => {})
    }
  }, [owner, pub?.user?.id])

  useEffect(loadData, [loadData])
  useEvents((e) => { if (['bill', 'changed', 'alert'].includes(e.type)) loadData() })
  useEffect(() => {
    const onHash = () => { if (owner && location.hash === '#settings') setSub('settings') }
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [owner])

  const paidBills = useMemo(() => bills.filter((b) => b.status === 'paid'), [bills])
  const voidBills = useMemo(() => bills.filter((b) => b.status === 'void'), [bills])

  // Real revenue & stats (owner uses /api/owner/today when loaded, staff derives from today's paid bills + state.report)
  const rep = ownerToday?.report
  const todayRevenue = rep ? rep.sales.sales : paidBills.reduce((s, b) => s + b.total, 0)
  const totalOrders = rep ? rep.sales.bills : paidBills.length
  const avgOrder = rep ? rep.sales.avg : totalOrders ? Math.round(todayRevenue / totalOrders) : 0
  const voidsCount = rep ? rep.sales.voids : voidBills.length

  // Payment breakdown from real data
  const payTotals = useMemo(() => {
    if (rep?.sales.by_payment && Object.keys(rep.sales.by_payment).length > 0) return rep.sales.by_payment
    const out: Record<string, number> = {}
    for (const b of paidBills) out[b.payment] = (out[b.payment] || 0) + b.total
    return out
  }, [rep, paidBills])

  // Hourly sales chart from 30d insights (owner) or today's paid bills (staff / fallback)
  const hourlySeries = useMemo(() => {
    if (insights?.hours?.length && insights.hours.some((h) => h.sales > 0)) {
      return insights.hours.slice(10, 23).map((h) => ({ label: `${(h.hour % 12) || 12}${h.hour < 12 ? 'a' : 'p'}`, val: h.sales, bills: h.bills }))
    }
    const buckets = Array.from({ length: 13 }, (_, idx) => ({ hour: idx + 10, val: 0, bills: 0 }))
    for (const b of paidBills) {
      const hr = new Date(b.ts * 1000).getHours()
      const slot = buckets.find((x) => x.hour === hr)
      if (slot) { slot.val += b.total; slot.bills += 1 }
    }
    return buckets.map((h) => ({ label: `${(h.hour % 12) || 12}${h.hour < 12 ? 'a' : 'p'}`, val: h.val, bills: h.bills }))
  }, [insights, paidBills])

  // Best-selling flavours computed from real paid bills + owner report top list
  const bestFlavours = useMemo(() => {
    const counts = new Map<string, { name: string; qty: number; revenue: number; id?: string }>()
    for (const b of paidBills) {
      for (const fl of flavours) {
        if (b.label.toLowerCase().includes(fl.name.toLowerCase())) {
          const cur = counts.get(fl.id) ?? { name: fl.name, qty: 0, revenue: 0, id: fl.id }
          cur.qty += 1
          cur.revenue += b.total
          counts.set(fl.id, cur)
        }
      }
    }
    if (!counts.size && rep?.sales.top.length) {
      for (const t of rep.sales.top) {
        const match = flavours.find((f) => f.name.toLowerCase() === t.name.toLowerCase())
        counts.set(t.name, { name: t.name, qty: t.count, revenue: 0, id: match?.id })
      }
    }
    return [...counts.values()].sort((a, b) => b.qty - a.qty).slice(0, 6)
  }, [paidBills, flavours, rep])

  const drawerKind = drawer ? (!drawer.open ? 'open' : !drawer.close ? 'close' : null) : null
  const submitDrawer = () =>
    run(async () => {
      await api('/api/drawer', { kind: drawerKind, amount: +amt, note })
      setAmt('')
      setNote('')
      loadData()
    }, drawerKind === 'open' ? 'Opening cash saved' : 'Closing cash saved')

  const openAlerts = state!.report.incidents.filter((i) => i.source !== 'sample').slice(0, 12)
  const reviewIncident = (i: Incident, status: string) =>
    run(() => api(`/api/incidents/${i.id}/review`, { status }), status === 'confirmed' ? 'Marked as real' : 'Dismissed')

  // Donut chart geometry
  const payEntries = Object.entries(payTotals).filter(([, v]) => v > 0)
  const paySum = payEntries.reduce((s, [, v]) => s + v, 0)
  const trend = state!.report.trend

  return (
    <GelatoShell
      active="/analysis"
      title="Analysis"
      subtitle="Today's revenue, physical cash drawer reconciliation, and parlour performance."
      actions={
        owner && (
          <div className="g-seg" role="tablist" aria-label="Owner views">
            {(
              [
                ['analytics', 'Analytics'],
                ['alerts', `Alerts (${openAlerts.filter((i) => i.status === 'open').length})`],
                ['team', 'Team'],
                ['settings', 'Settings'],
              ] as [OwnerSub, string][]
            ).map(([k, label]) => (
              <button key={k} role="tab" className={sub === k ? 'on' : ''} onClick={() => setSub(k)}>
                {label}
              </button>
            ))}
          </div>
        )
      }
    >
      {owner && sub === 'alerts' && (
        <section className="g-card">
          <div className="row between">
            <h3>Needs Your Review</h3>
            <span className="g-pill peach">{openAlerts.filter((i) => i.status === 'open').length} open</span>
          </div>
          {!openAlerts.length ? (
            <p className="g-mute">Nothing to review — alerts from the camera and counter appear here.</p>
          ) : (
            openAlerts.map((i) => (
              <div key={i.id}>
                <Alerts list={[i]} empty="" />
                {i.status === 'open' ? (
                  <div className="row" style={{ margin: '4px 0 12px 24px' }}>
                    <button className="g-btn sm" onClick={() => reviewIncident(i, 'confirmed')}>Real problem</button>
                    <button className="g-btn ghost sm" onClick={() => reviewIncident(i, 'dismissed')}>False alarm</button>
                  </div>
                ) : (
                  <p className="g-mute" style={{ margin: '0 0 10px 24px', fontSize: 13 }}>
                    {i.status === 'confirmed' ? 'Marked as a real problem' : 'Dismissed'}
                  </p>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {owner && sub === 'team' && <TeamPanel />}

      {owner && sub === 'settings' && (
        <div className="stack" style={{ gap: 20 }}>
          {!pub!.onboarding_done && cfg && <Wizard cfg={cfg} onDone={loadData} />}
          <Suspense fallback={<div className="g-card">Loading settings…</div>}>
            <Settings onChange={loadData} />
          </Suspense>
        </div>
      )}

      {sub === 'analytics' && (
        <div className="stack" style={{ gap: 20 }}>
          {/* MANDATORY SECTION A (VERY TOP): TODAY'S TOTAL REVENUE */}
          <section className="g-revenue-hero" aria-label="Today's total revenue">
            <div className="stack" style={{ gap: 6 }}>
              <span className="g-pill pink" style={{ width: 'fit-content' }}>Today's Total Revenue</span>
              <div className="g-revenue-amount">{rupees(todayRevenue)}</div>
              <div className="row" style={{ gap: 10 }}>
                <span className="g-mute" style={{ fontSize: 14 }}>
                  Across <b className="g-num">{totalOrders}</b> paid {totalOrders === 1 ? 'bill' : 'bills'} today
                </span>
                {rep?.sales_change != null && (
                  <span className={`g-pill ${rep.sales_change >= 0 ? 'pistachio' : 'danger'} g-num`}>
                    {rep.sales_change >= 0 ? '▲' : '▼'} {Math.abs(rep.sales_change)}% vs yesterday
                  </span>
                )}
              </div>
            </div>
            <div className="row" style={{ gap: 12 }}>
              <div className="g-kpi-box" style={{ minWidth: 140 }}>
                <span className="g-mute" style={{ fontSize: 12.5 }}>Average Order</span>
                <b>{rupees(avgOrder)}</b>
              </div>
              <div className="g-kpi-box" style={{ minWidth: 130 }}>
                <span className="g-mute" style={{ fontSize: 12.5 }}>SOP Score</span>
                <b>{state!.report.total ?? '–'}</b>
              </div>
            </div>
          </section>

          {/* MANDATORY SECTION B (IMMEDIATELY BELOW REVENUE): CASH DRAWER INFORMATION */}
          <section className="g-cash-drawer-card" aria-label="Cash drawer">
            <div className="row between">
              <div>
                <h2 style={{ margin: 0 }}>Cash Drawer</h2>
                <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13.5 }}>
                  Physical cash reconciliation — tracked separately from UPI and card sales.
                </p>
              </div>
              <span className={`g-pill ${drawer?.close ? (drawer.close.diff === 0 ? 'pistachio' : 'peach') : drawer?.open ? 'pistachio' : 'peach'}`}>
                {drawer?.close
                  ? drawer.close.diff === 0
                    ? 'Drawer Balanced'
                    : `${rupees(Math.abs(drawer.close.diff))} ${drawer.close.diff < 0 ? 'Short' : 'Over'}`
                  : drawer?.open
                    ? 'Shift Open'
                    : 'Awaiting Opening Float'}
              </span>
            </div>

            {drawer ? (
              <>
                <div className="g-kpi-strip">
                  <div className="g-kpi-box">
                    <span className="g-mute" style={{ fontSize: 12.5 }}>Opening Cash</span>
                    <b>{drawer.open ? rupees(drawer.open.amount) : '—'}</b>
                  </div>
                  <div className="g-kpi-box">
                    <span className="g-mute" style={{ fontSize: 12.5 }}>Cash Sales Received</span>
                    <b>{rupees(drawer.cash_sales)}</b>
                  </div>
                  <div className="g-kpi-box">
                    <span className="g-mute" style={{ fontSize: 12.5 }}>Expected Drawer Balance</span>
                    <b>{rupees(drawer.expected)}</b>
                  </div>
                  <div className="g-kpi-box">
                    <span className="g-mute" style={{ fontSize: 12.5 }}>Closing Count</span>
                    <b>{drawer.close ? rupees(drawer.close.amount) : 'Pending'}</b>
                  </div>
                </div>

                {drawerKind && (
                  <div className="row" style={{ background: 'rgba(255,255,255,0.72)', padding: 12, borderRadius: 14, border: '1px solid var(--g-border)' }}>
                    <input
                      style={{ width: 220 }}
                      inputMode="numeric"
                      value={amt}
                      onChange={(e) => setAmt(e.target.value.replace(/\D/g, '').slice(0, 7))}
                      placeholder={drawerKind === 'open' ? 'Opening cash (₹)' : 'Closing cash counted (₹)'}
                    />
                    {drawerKind === 'close' && (
                      <input
                        style={{ flex: 1, minWidth: 180 }}
                        value={note}
                        maxLength={120}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="Note if any difference (optional)"
                      />
                    )}
                    <button type="button" className="g-btn pistachio" disabled={busy || amt === ''} onClick={submitDrawer}>
                      {drawerKind === 'open' ? 'Save Opening Cash' : 'Save Closing Count'}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <p className="g-mute">Loading cash drawer…</p>
            )}
          </section>

          {/* SECTION C: SALES ANALYTICS & CHARTS */}
          <div className="g-kpi-strip">
            <div className="g-kpi-box">
              <span className="g-mute" style={{ fontSize: 12.5 }}>Total Orders</span>
              <b>{totalOrders}</b>
            </div>
            <div className="g-kpi-box">
              <span className="g-mute" style={{ fontSize: 12.5 }}>Average Order Value</span>
              <b>{rupees(avgOrder)}</b>
            </div>
            <div className="g-kpi-box">
              <span className="g-mute" style={{ fontSize: 12.5 }}>Voided Bills</span>
              <b>{voidsCount}</b>
            </div>
            <div className="g-kpi-box">
              <span className="g-mute" style={{ fontSize: 12.5 }}>Customers Greeted</span>
              <b>{state!.report.kpis.customers}</b>
            </div>
          </div>

          <div className="g-two-col">
            {/* Bar Chart: Hourly Sales */}
            <section className="g-card">
              <div className="row between">
                <h3>{insights ? `Hourly Sales (${insights.days}-Day Pattern)` : "Today's Sales by Hour"}</h3>
                <span className="g-pill peach">Bar Chart</span>
              </div>
              {(() => {
                const maxV = Math.max(1, ...hourlySeries.map((x) => x.val))
                return (
                  <svg viewBox="0 0 520 180" width="100%" role="img" aria-label="Hourly sales bar chart">
                    {hourlySeries.map((h, i) => {
                      const bw = 26
                      const gap = 13
                      const x = 12 + i * (bw + gap)
                      const barH = Math.max(4, Math.round((h.val / maxV) * 124))
                      const y = 142 - barH
                      return (
                        <g key={h.label}>
                          <rect x={x} y={y} width={bw} height={barH} rx="7" fill={h.val > 0 ? '#F3B7C3' : '#EFE2D2'} />
                          <text x={x + bw / 2} y="164" textAnchor="middle" fontSize="11" fill="#876B60">
                            {h.label}
                          </text>
                        </g>
                      )
                    })}
                  </svg>
                )
              })()}
            </section>

            {/* Donut Chart: Payment Breakdown */}
            <section className="g-card">
              <div className="row between">
                <h3>Payment Breakdown</h3>
                <span className="g-pill lavender">Donut</span>
              </div>
              {!payEntries.length ? (
                <p className="g-mute" style={{ padding: '24px 0', textAlign: 'center' }}>
                  No paid bills recorded yet today.
                </p>
              ) : (
                <div className="row" style={{ gap: 24, alignItems: 'center' }}>
                  <svg viewBox="0 0 140 140" width="140" height="140" aria-label="Payment method breakdown">
                    {(() => {
                      const r = 48
                      const circ = 2 * Math.PI * r
                      let offset = 0
                      return payEntries.map(([method, val]) => {
                        const frac = val / paySum
                        const dash = frac * circ
                        const el = (
                          <circle
                            key={method}
                            cx="70"
                            cy="70"
                            r={r}
                            fill="none"
                            stroke={PAY_COLORS[method] ?? '#F6D4A5'}
                            strokeWidth="22"
                            strokeDasharray={`${dash} ${circ - dash}`}
                            strokeDashoffset={-offset}
                            transform="rotate(-90 70 70)"
                          />
                        )
                        offset += dash
                        return el
                      })
                    })()}
                    <text x="70" y="74" textAnchor="middle" fontSize="14" fontWeight="700" fill="#4A332A">
                      {rupees(paySum)}
                    </text>
                  </svg>
                  <div className="stack" style={{ flex: 1, gap: 8 }}>
                    {payEntries.map(([method, val]) => (
                      <div key={method} className="row between">
                        <span className="row" style={{ gap: 8 }}>
                          <span style={{ width: 12, height: 12, borderRadius: 4, background: PAY_COLORS[method] ?? '#F6D4A5', display: 'inline-block' }} />
                          <b style={{ textTransform: 'uppercase', fontSize: 13 }}>{method}</b>
                        </span>
                        <span className="g-num" style={{ fontWeight: 700 }}>
                          {rupees(val)} ({Math.round((val / paySum) * 100)}%)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>

          <div className="g-two-col">
            {/* Line Chart: 8-Day Score Trend */}
            <section className="g-card">
              <div className="row between">
                <h3>8-Day Performance Trend</h3>
                <span className="g-pill pistachio">Line Chart</span>
              </div>
              {(() => {
                const pts = trend.map((d, i) => {
                  const x = 24 + i * ((472) / Math.max(1, trend.length - 1))
                  const y = 136 - ((d.score ?? 0) / 100) * 106
                  return { ...d, x, y }
                })
                const valid = pts.filter((p) => p.score !== null)
                const pathD = valid.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
                return (
                  <svg viewBox="0 0 520 175" width="100%" role="img" aria-label="8-day performance line chart">
                    <line x1="20" y1="30" x2="500" y2="30" stroke="#EFE2D2" strokeDasharray="4 4" />
                    <line x1="20" y1="83" x2="500" y2="83" stroke="#EFE2D2" strokeDasharray="4 4" />
                    <line x1="20" y1="136" x2="500" y2="136" stroke="#EFE2D2" />
                    {pathD && <path d={pathD} fill="none" stroke="#C96A7E" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />}
                    {pts.map((p) => (
                      <g key={p.date}>
                        {p.score !== null && <circle cx={p.x} cy={p.y} r="5.5" fill="#F3B7C3" stroke="#65483D" strokeWidth="2" />}
                        <text x={p.x} y="160" textAnchor="middle" fontSize="11" fill="#876B60">{p.label}</text>
                      </g>
                    ))}
                  </svg>
                )
              })()}
            </section>

            {/* SOP Checkpoints */}
            <section className="g-card">
              <h3>SOP Checkpoints</h3>
              <div className="bars">
                {state!.report.checkpoints.map((c) => (
                  <Bar
                    key={c.key}
                    label={c.name}
                    value={c.score}
                    note={c.checks ? `${c.passes} of ${c.checks} checks passed · weight ${c.weight}%` : `weight ${c.weight}%`}
                  />
                ))}
              </div>
            </section>
          </div>

          {/* SECTION D: BEST-SELLING FLAVOURS */}
          <section className="g-card">
            <div className="row between">
              <div>
                <h3>Best-Selling Flavours</h3>
                <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13.5 }}>
                  Calculated from actual paid bills{rep?.sales.top.length ? ' and store history' : ''}.
                </p>
              </div>
              <span className="g-pill peach">Horizontal Ranking</span>
            </div>

            {!bestFlavours.length ? (
              <p className="g-mute" style={{ padding: '16px 0', textAlign: 'center' }}>
                Flavour rankings will appear once bills are completed today.
              </p>
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {(() => {
                  const maxQty = Math.max(1, ...bestFlavours.map((x) => x.qty))
                  return bestFlavours.map((item) => (
                    <div key={item.name} className="row" style={{ gap: 12, flexWrap: 'nowrap' }}>
                      {item.id ? (
                        <img
                          src={flavourPhoto({ id: item.id, image: null })}
                          alt={item.name}
                          style={{ width: 52, height: 34, objectFit: 'cover', borderRadius: 10, border: '1px solid var(--g-border)', flex: 'none' }}
                        />
                      ) : (
                        <span className="g-avatar" style={{ borderRadius: 10 }}>{initials(item.name)}</span>
                      )}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="row between" style={{ marginBottom: 4 }}>
                          <b style={{ fontSize: 14.5 }}>{item.name}</b>
                          <span className="g-num g-mute" style={{ fontSize: 13 }}>
                            {item.qty} {item.qty === 1 ? 'order' : 'orders'}
                            {item.revenue > 0 ? ` · ${rupees(item.revenue)}` : ''}
                          </span>
                        </div>
                        <div style={{ height: 9, borderRadius: 999, background: 'var(--g-cream)', overflow: 'hidden' }}>
                          <div style={{ height: '100%', width: `${(item.qty / maxQty) * 100}%`, background: '#F3B7C3', borderRadius: 999 }} />
                        </div>
                      </div>
                    </div>
                  ))
                })()}
              </div>
            )}
          </section>

          {owner && rep && rep.staff.length > 0 && (
            <section className="g-card">
              <h3>Team Performance Today</h3>
              <table className="table">
                <thead>
                  <tr><th>Staff</th><th className="r">Bills</th><th className="r">Sales</th><th className="r">Script</th><th className="r">Alerts</th></tr>
                </thead>
                <tbody>
                  {rep.staff.map((x) => (
                    <tr key={x.id}>
                      <td><span className="row" style={{ gap: 8 }}><span className="g-avatar">{initials(x.name)}</span>{x.name}</span></td>
                      <td className="r g-num">{x.bills}</td>
                      <td className="r g-num">{rupees(x.sales)}</td>
                      <td className="r g-num">{x.script === null ? '–' : `${x.script}%`}</td>
                      <td className="r g-num">{x.incidents}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      )}
    </GelatoShell>
  )
}
