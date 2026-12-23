import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { GelatoShell } from '../GelatoShell'
import { api, clock, rupees, useEvents, useLive } from '../live'
import { Field, Modal, useAction } from '../ui'

type Branch = {
  id: number
  code: string
  name: string
  address: string
  is_primary: number
  soldout: string[]
}

type AttentionItem = {
  id: string
  title: string
  detail: string
  status: 'completed' | 'pending' | 'warning' | 'critical'
  ts?: number
}

type ActivityItem = {
  id: string
  title: string
  actor: string | null
  branch: string
  ts: number
}

type OverviewData = {
  branches: Branch[]
  selected: Branch | 'all'
  sales: { total: number; bills: number; voids: number; sales_change: number | null }
  drawer: { open_amount: number | null; close_amount: number | null; diff: number | null; cash_sales: number; expected: number }
  flavours: { total: number; available: number; unavailable: number; unavailable_names: string[] }
  attention: AttentionItem[]
  recent_activity: ActivityItem[]
}

const STATUS_PILL: Record<AttentionItem['status'], { cls: string; label: string }> = {
  completed: { cls: 'pistachio', label: 'Completed' },
  pending: { cls: 'lavender', label: 'Pending' },
  warning: { cls: 'peach', label: 'Warning' },
  critical: { cls: 'danger', label: 'Critical' },
}

export default function OwnerOverview() {
  const { toast, go } = useLive()
  const { busy, run } = useAction(toast)

  const [branchParam, setBranchParam] = useState<string>(() => sessionStorage.getItem('owner_branch') || '1')
  const [data, setData] = useState<OverviewData | null>(null)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ name: '', address: '', code: '' })

  const load = useCallback(() => {
    api<OverviewData>(`/api/owner/overview?branch=${encodeURIComponent(branchParam)}`)
      .then((res) => {
        setData(res)
        const nextVal = res.selected === 'all' ? 'all' : String(res.selected.id)
        sessionStorage.setItem('owner_branch', nextVal)
      })
      .catch(() => {
        if (branchParam !== '1') setBranchParam('1')
      })
  }, [branchParam])

  useEffect(load, [load])
  useEvents((e) => {
    if (['bill', 'changed', 'alert', 'handover', 'order', 'sop'].includes(e.type)) load()
  })

  const selectBranch = (val: string) => {
    sessionStorage.setItem('owner_branch', val)
    setBranchParam(val)
  }

  const createBranch = (e: FormEvent) => {
    e.preventDefault()
    run(async () => {
      const created = await api<Branch>('/api/owner/branches', form)
      setForm({ name: '', address: '', code: '' })
      setAdding(false)
      selectBranch(String(created.id))
    }, 'Store branch registered')
  }

  const branches = data?.branches ?? []
  const selected = data?.selected
  const isAll = selected === 'all'

  const drawerBadge = data
    ? data.drawer.close_amount != null
      ? data.drawer.diff === 0
        ? { cls: 'pistachio', text: 'Drawer Balanced' }
        : { cls: 'peach', text: `${rupees(Math.abs(data.drawer.diff ?? 0))} ${(data.drawer.diff ?? 0) < 0 ? 'Short' : 'Over'}` }
      : data.drawer.open_amount != null
        ? { cls: 'pistachio', text: 'Shift Open' }
        : { cls: 'peach', text: 'Awaiting Opening Cash' }
    : { cls: 'lavender', text: 'Loading' }

  return (
    <GelatoShell
      active="/owner"
      title="Overview"
      subtitle="Select a store branch to review today's sales, physical cash drawer, and daily operations."
      actions={
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="g-btn sm" onClick={() => setAdding(true)}>
            + Add Branch
          </button>
          <button type="button" className="g-btn primary sm" onClick={() => go('/analysis')}>
            Full Analysis →
          </button>
        </div>
      }
    >
      {/* STORE BRANCH SELECTION */}
      <section
        className="g-card"
        aria-label="Store Branch Selection"
        style={{ background: 'linear-gradient(135deg, #FFFDF9 0%, var(--g-cream) 100%)', padding: '18px 22px' }}
      >
        <div className="row between" style={{ gap: 16 }}>
          <div className="stack" style={{ gap: 4 }}>
            <div className="row" style={{ gap: 8 }}>
              <span className="g-pill pink">Store Branch</span>
              <span className="g-pill pistachio g-num">
                {isAll ? `${branches.length} Branches` : selected ? selected.code : 'BR-01'}
              </span>
            </div>
            <h2 style={{ margin: 0, fontSize: 22 }}>
              {isAll ? 'All Boomerang Branches' : selected ? selected.name : 'Loading branch…'}
            </h2>
            <p className="g-mute" style={{ margin: 0, fontSize: 13.5 }}>
              {isAll
                ? `Combined totals across ${branches.length} registered stores.`
                : selected
                  ? `${selected.address} · Branch ID: ${selected.code}`
                  : 'Loading branch details…'}
            </p>
          </div>

          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ gap: 4, minWidth: 250 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--g-cocoa-soft)' }}>Switch store branch</span>
              <select
                aria-label="Select store branch"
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
          </div>
        </div>
      </section>

      {/* CORE METRICS: SALES, CASH DRAWER, FLAVOUR AVAILABILITY */}
      <div className="g-kpi-strip" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
        {/* A. TODAY'S SALES */}
        <section className="g-card" aria-label="Today's Sales" style={{ gap: 10 }}>
          <div className="row between">
            <span className="g-pill pink">Today's Sales</span>
            {data?.sales.sales_change != null && (
              <span className={`g-pill ${data.sales.sales_change >= 0 ? 'pistachio' : 'danger'} g-num`}>
                {data.sales.sales_change >= 0 ? '▲' : '▼'} {Math.abs(data.sales.sales_change)}% vs yesterday
              </span>
            )}
          </div>
          <div className="g-revenue-amount" style={{ fontSize: 34 }}>
            {data ? rupees(data.sales.total) : '—'}
          </div>
          <div className="row between" style={{ fontSize: 13.5 }}>
            <span className="g-mute">
              <b className="g-num" style={{ color: 'var(--g-cocoa-deep)' }}>{data?.sales.bills ?? 0}</b>{' '}
              {(data?.sales.bills ?? 0) === 1 ? 'bill' : 'bills'} today
            </span>
            {!!data?.sales.voids && (
              <span className="g-mute g-num">{data.sales.voids} voided</span>
            )}
          </div>
        </section>

        {/* B. CASH DRAWER */}
        <section className="g-card" aria-label="Cash Drawer" style={{ gap: 10 }}>
          <div className="row between">
            <span className="g-pill pistachio">Cash Drawer</span>
            <span className={`g-pill ${drawerBadge.cls}`}>{drawerBadge.text}</span>
          </div>
          <div className="g-revenue-amount" style={{ fontSize: 34 }}>
            {data ? rupees(data.drawer.expected) : '—'}
          </div>
          <div className="row between" style={{ fontSize: 13 }}>
            <span className="g-mute">
              Opening:{' '}
              <b className="g-num" style={{ color: 'var(--g-cocoa-deep)' }}>
                {data?.drawer.open_amount != null ? rupees(data.drawer.open_amount) : '—'}
              </b>
            </span>
            <span className="g-mute">
              Cash sales:{' '}
              <b className="g-num" style={{ color: 'var(--g-cocoa-deep)' }}>
                {data ? rupees(data.drawer.cash_sales) : '—'}
              </b>
            </span>
          </div>
        </section>

        {/* C. FLAVOUR AVAILABILITY */}
        <section className="g-card" aria-label="Flavour Availability" style={{ gap: 10 }}>
          <div className="row between">
            <span className="g-pill lavender">Flavour Availability</span>
            <span className={`g-pill ${(data?.flavours.unavailable ?? 0) === 0 ? 'pistachio' : 'peach'}`}>
              {(data?.flavours.unavailable ?? 0) === 0
                ? 'All Available'
                : `${data?.flavours.unavailable} Unavailable`}
            </span>
          </div>
          <div className="row" style={{ gap: 18, alignItems: 'baseline' }}>
            <div>
              <span className="g-revenue-amount" style={{ fontSize: 34 }}>
                {data ? data.flavours.available : '—'}
              </span>
              <span className="g-mute" style={{ fontSize: 13, marginLeft: 6 }}>available</span>
            </div>
            <div>
              <b className="g-num" style={{ fontSize: 22, color: (data?.flavours.unavailable ?? 0) > 0 ? '#9F2A36' : 'var(--g-cocoa-deep)' }}>
                {data ? data.flavours.unavailable : '—'}
              </b>
              <span className="g-mute" style={{ fontSize: 13, marginLeft: 6 }}>unavailable</span>
            </div>
          </div>
          <div className="g-mute" style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {data?.flavours.unavailable_names.length
              ? `Out today: ${data.flavours.unavailable_names.join(', ')}`
              : `All ${data?.flavours.total ?? 0} menu flavours ready to scoop`}
          </div>
        </section>
      </div>

      {/* ATTENTION REQUIRED + RECENT ACTIVITY */}
      <div className="g-two-col">
        {/* D. ATTENTION REQUIRED */}
        <section className="g-card" aria-label="Attention Required">
          <div className="row between">
            <div>
              <h3 style={{ margin: 0 }}>Attention Required</h3>
              <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13 }}>
                Genuine routine, cash, flavour, and operational statuses.
              </p>
            </div>
          </div>

          {!data ? (
            <p className="g-mute">Loading operational checks…</p>
          ) : !data.attention.length ? (
            <div className="g-drawer-row">
              <span>All operations look clear</span>
              <span className="g-pill pistachio">Completed</span>
            </div>
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {data.attention.map((item) => {
                const badge = STATUS_PILL[item.status]
                return (
                  <div key={item.id} className="g-drawer-row" style={{ alignItems: 'flex-start', gap: 12 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--g-cocoa-deep)' }}>
                        {item.title}
                      </div>
                      <div className="g-mute" style={{ fontSize: 12.5, marginTop: 2 }}>
                        {item.detail}
                      </div>
                    </div>
                    <span className={`g-pill ${badge.cls}`} style={{ flex: 'none' }}>
                      {badge.label}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* E. RECENT ACTIVITY */}
        <section className="g-card" aria-label="Recent Activity">
          <div className="row between">
            <div>
              <h3 style={{ margin: 0 }}>Recent Activity</h3>
              <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 13 }}>
                Latest recorded events for {isAll ? 'all branches' : selected ? selected.name : 'this branch'}.
              </p>
            </div>
          </div>

          {!data ? (
            <p className="g-mute">Loading recent activity…</p>
          ) : !data.recent_activity.length ? (
            <div
              className="g-mute"
              style={{
                padding: '24px 16px',
                borderRadius: 16,
                background: 'var(--g-cream)',
                border: '1px dashed var(--g-border)',
                textAlign: 'center',
              }}
            >
              No activity recorded yet today for this branch.
            </div>
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {data.recent_activity.map((act) => (
                <div key={act.id} className="g-drawer-row" style={{ gap: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--g-cocoa-deep)' }}>
                      {act.title}
                    </div>
                    <div className="g-mute" style={{ fontSize: 12 }}>
                      {act.actor ? `By ${act.actor}` : 'Store event'}
                      {isAll ? ` · ${act.branch}` : ''}
                    </div>
                  </div>
                  <span className="g-mute g-num" style={{ fontSize: 12.5, flex: 'none' }}>
                    {clock(act.ts)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* ADD BRANCH MODAL */}
      <Modal open={adding} onClose={() => setAdding(false)}>
        <h3 style={{ marginTop: 0 }}>Add Store Branch</h3>
        <p className="g-mute" style={{ fontSize: 13.5, marginTop: -4 }}>
          Register another Boomerang store branch under your Owner account.
        </p>
        <form className="stack" onSubmit={createBranch}>
          <Field label="Branch Name">
            <input
              required
              maxLength={60}
              placeholder="e.g. Boomerang — Branch 02"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              autoFocus
            />
          </Field>
          <Field label="Location or Address">
            <input
              required
              maxLength={120}
              placeholder="e.g. Indiranagar 100ft Road"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </Field>
          <Field label="Unique Branch ID" hint="Optional (auto-generated like BR-02 if left blank)">
            <input
              maxLength={16}
              placeholder="e.g. BR-02"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
            />
          </Field>
          <div className="row end">
            <button type="button" className="g-btn" onClick={() => setAdding(false)}>
              Cancel
            </button>
            <button type="submit" className="g-btn primary" disabled={busy}>
              Register Branch
            </button>
          </div>
        </form>
      </Modal>
    </GelatoShell>
  )
}
