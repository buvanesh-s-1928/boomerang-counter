import { useCallback, useEffect, useMemo, useState } from 'react'
import { GelatoShell } from '../GelatoShell'
import { api, clock, useEvents } from '../live'

type Branch = { id: number; code: string; name: string; address: string; is_primary: number }
type ActiveSession = { staff_id: number; name: string; started_at: number; expires: number }
type ScriptStatus = { key: string; label: string; done: boolean }
type ActivityRow = {
  id: number
  ts: number
  branch_id: number
  branch_code: string
  branch_name: string
  staff_id: number | null
  staff_name: string | null
  category: 'routines' | 'scripts' | 'billing' | 'cash_drawer' | 'stock' | 'sessions'
  title: string
  detail: string
  status: 'completed' | 'pending' | 'warning' | 'critical' | 'info'
}

type ActivityResponse = {
  branches: Branch[]
  selected: Branch | 'all'
  active_sessions: ActiveSession[]
  today_count: number
  latest: { id: number; ts: number; title: string; staff_name: string | null; category: string; status: string } | null
  scripts: ScriptStatus[]
  activities: ActivityRow[]
}

type ViewTab = 'live' | 'calendar' | 'reports'
type GroupKey = 'routine' | 'billing' | 'stock' | 'service'

const DATE_FILTERS = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: '7d', label: 'Last 7 days' },
  { id: 'custom', label: 'Custom' },
] as const

const CATEGORY_FILTERS = [
  { id: 'all', label: 'All Activities' },
  { id: 'routines', label: 'Routines' },
  { id: 'scripts', label: 'Service Scripts' },
  { id: 'billing', label: 'Billing' },
  { id: 'cash_drawer', label: 'Cash Drawer' },
  { id: 'stock', label: 'Stock' },
  { id: 'sessions', label: 'Sessions' },
] as const

const CAT_BADGE: Record<string, { label: string; cls: string }> = {
  routines: { label: 'Routine Activity', cls: 'pistachio' },
  scripts: { label: 'Service Activity', cls: 'pink' },
  billing: { label: 'Bill Generated', cls: 'lavender' },
  cash_drawer: { label: 'Cash Drawer', cls: 'peach' },
  stock: { label: 'Stock Updated', cls: 'peach' },
  sessions: { label: 'Staff Session', cls: 'pistachio' },
}

const STATUS_BADGE: Record<ActivityRow['status'], { label: string; cls: string }> = {
  completed: { label: 'Completed', cls: 'pistachio' },
  pending: { label: 'Pending', cls: 'lavender' },
  warning: { label: 'Warning', cls: 'peach' },
  critical: { label: 'Critical', cls: 'danger' },
  info: { label: 'Recorded', cls: '' },
}

const SHORT_SCRIPT_LABEL: Record<string, string> = {
  greeting: 'Greeting',
  offer: 'Assistance',
  total: 'Order',
  farewell: 'Farewell',
}

const RING_GROUPS: { key: GroupKey; label: string; color: string; cats: ActivityRow['category'][] }[] = [
  { key: 'routine', label: 'Routine', color: '#8FBF73', cats: ['routines'] },
  { key: 'billing', label: 'Billing', color: '#E8839B', cats: ['billing', 'cash_drawer'] },
  { key: 'stock', label: 'Stock', color: '#E5A952', cats: ['stock'] },
  { key: 'service', label: 'Service', color: '#A98FD1', cats: ['scripts', 'sessions'] },
]

const RING_R = 58
const RING_CIRC = 2 * Math.PI * RING_R
const INITIAL_VISIBLE = 12

const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const formatDateTime = (ts: number) =>
  new Date(ts * 1000).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })

const formatDayKey = (ts: number) => {
  const d = new Date(ts * 1000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const formatDayHeading = (dayKey: string) =>
  new Date(`${dayKey}T12:00:00`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'ST'

function extractBillMeta(detail: string) {
  const billMatch = detail.match(/BM\/\d{2}-\d{2}\/\d+|[A-Z]{2,4}-\d{3,}/)
  const amtMatch = detail.match(/₹[\d,]+(?:\.\d+)?/)
  const payMatch = detail.match(/\b(cash|upi|card)\b/i)
  return {
    billNo: billMatch?.[0] ?? null,
    amount: amtMatch?.[0] ?? null,
    method: payMatch?.[1]?.toUpperCase() ?? null,
  }
}

export default function StaffActivity() {
  const [view, setView] = useState<ViewTab>('live')
  const [branchParam, setBranchParam] = useState<string>(() => sessionStorage.getItem('owner_branch') || '1')
  const [dateRange, setDateRange] = useState<'today' | 'yesterday' | '7d' | 'custom'>('today')
  const [startDate, setStartDate] = useState(todayIso)
  const [endDate, setEndDate] = useState(todayIso)
  const [category, setCategory] = useState<string>('all')
  const [ringGroup, setRingGroup] = useState<GroupKey | null>(null)
  const [staffFilter, setStaffFilter] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE)
  const [data, setData] = useState<ActivityResponse | null>(null)
  const [loadErr, setLoadErr] = useState('')

  const load = useCallback(() => {
    const q = new URLSearchParams({
      branch: branchParam,
      date_range: dateRange,
      category: 'all',
    })
    if (dateRange === 'custom') {
      q.set('start', startDate)
      q.set('end', endDate)
    }
    api<ActivityResponse>(`/api/owner/activity?${q.toString()}`)
      .then((res) => {
        setLoadErr('')
        setData(res)
        const nextVal = res.selected === 'all' ? 'all' : String(res.selected.id)
        sessionStorage.setItem('owner_branch', nextVal)
      })
      .catch((err) => {
        setLoadErr((err as Error).message || 'Could not load Staff activity feed.')
      })
  }, [branchParam, dateRange, startDate, endDate])

  useEffect(load, [load])
  useEvents((e) => {
    if (['activity', 'bill', 'changed', 'alert', 'sop'].includes(e.type)) load()
  })

  const selectBranch = (val: string) => {
    sessionStorage.setItem('owner_branch', val)
    setBranchParam(val)
    setVisibleCount(INITIAL_VISIBLE)
  }

  const switchView = (next: ViewTab) => {
    setView(next)
    if (next === 'calendar' && dateRange === 'today') {
      setDateRange('7d')
    }
  }

  const branches = data?.branches ?? []
  const selected = data?.selected
  const isAll = selected === 'all'
  const sessions = data?.active_sessions ?? []
  const allActivities = data?.activities ?? []

  // Staff list combining active sessions + staff seen in recorded activities
  const staffSummary = useMemo(() => {
    const activeMap = new Map<string, ActiveSession>()
    for (const s of sessions) activeMap.set(s.name, s)

    const lastMap = new Map<string, ActivityRow>()
    for (const a of allActivities) {
      if (a.staff_name && !lastMap.has(a.staff_name)) lastMap.set(a.staff_name, a)
    }

    const names = Array.from(new Set([...activeMap.keys(), ...lastMap.keys()]))
    return names.map((name) => {
      const sess = activeMap.get(name)
      const last = lastMap.get(name)
      return {
        name,
        active: !!sess,
        startedAt: sess?.started_at ?? null,
        lastTitle: last?.title ?? (sess ? 'Active counter session' : 'Recorded activity'),
        lastTs: last?.ts ?? sess?.started_at ?? null,
      }
    })
  }, [sessions, allActivities])

  // Donut Ring segment counts from full unfiltered date-range dataset
  const ringData = useMemo(() => {
    const counts = RING_GROUPS.map((g) => ({
      ...g,
      count: allActivities.filter((a) => g.cats.includes(a.category)).length,
    }))
    const total = counts.reduce((s, c) => s + c.count, 0)
    let offset = 0
    const segments = counts.map((item) => {
      const len = total > 0 ? (item.count / total) * RING_CIRC : 0
      const seg = { ...item, len, offset }
      offset += len
      return seg
    })
    return { total, segments }
  }, [allActivities])

  // Filtered timeline items
  const filteredActivities = useMemo(() => {
    const q = search.trim().toLowerCase()
    const allowedByRing = ringGroup ? RING_GROUPS.find((g) => g.key === ringGroup)?.cats ?? null : null
    return allActivities.filter((act) => {
      if (category !== 'all' && act.category !== category) return false
      if (allowedByRing && !allowedByRing.includes(act.category)) return false
      if (staffFilter !== 'all' && act.staff_name !== staffFilter) return false
      if (q) {
        const hay = `${act.title} ${act.detail} ${act.staff_name ?? ''} ${act.category}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [allActivities, category, ringGroup, staffFilter, search])

  const shownActivities = useMemo(
    () => filteredActivities.slice(0, visibleCount),
    [filteredActivities, visibleCount],
  )

  const scripts = data?.scripts ?? []
  const completedScripts = scripts.filter((s) => s.done).length
  const firstPendingIdx = scripts.findIndex((s) => !s.done)
  const trackerPct = scripts.length ? Math.round((completedScripts / scripts.length) * 100) : 0

  // Calendar grouping by day
  const calendarDays = useMemo(() => {
    const groups = new Map<string, ActivityRow[]>()
    for (const act of filteredActivities) {
      const k = formatDayKey(act.ts)
      const cur = groups.get(k)
      if (cur) cur.push(act)
      else groups.set(k, [act])
    }
    return Array.from(groups.entries()).map(([dayKey, items]) => ({
      dayKey,
      label: formatDayHeading(dayKey),
      items,
    }))
  }, [filteredActivities])

  // Reports summary
  const reportStats = useMemo(() => {
    const byCategory = CATEGORY_FILTERS.filter((c) => c.id !== 'all').map((c) => ({
      id: c.id,
      label: c.label,
      count: filteredActivities.filter((a) => a.category === c.id).length,
    }))
    const byStatus = (['completed', 'warning', 'critical', 'info'] as ActivityRow['status'][]).map((st) => ({
      status: st,
      label: STATUS_BADGE[st].label,
      cls: STATUS_BADGE[st].cls,
      count: filteredActivities.filter((a) => a.status === st).length,
    }))
    const byStaff = staffSummary.map((st) => ({
      ...st,
      count: filteredActivities.filter((a) => a.staff_name === st.name).length,
    }))
    return { byCategory, byStatus, byStaff }
  }, [filteredActivities, staffSummary])

  const hasActiveFilters = category !== 'all' || ringGroup !== null || staffFilter !== 'all' || search.trim() !== ''

  const clearFilters = () => {
    setCategory('all')
    setRingGroup(null)
    setStaffFilter('all')
    setSearch('')
    setVisibleCount(INITIAL_VISIBLE)
  }

  return (
    <GelatoShell
      active="/owner/activity"
      title="Staff Activity Monitor"
      subtitle="Live activity overview, service compliance, and chronological event flow."
      actions={
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <span className={`g-pill ${sessions.length ? 'pistachio' : ''}`} style={{ gap: 6 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: sessions.length ? '#4F8A47' : '#B8A498',
                display: 'inline-block',
              }}
            />
            {sessions.length ? `${sessions.length} Active Session${sessions.length > 1 ? 's' : ''}` : 'Staff Signed Out'}
          </span>

          <label className="row" style={{ gap: 8, maxWidth: '100%' }}>
            <span className="g-mute" style={{ fontSize: 12.5, fontWeight: 700 }}>Branch:</span>
            <select
              aria-label="Select store branch"
              style={{ width: 'auto', minWidth: 0, maxWidth: '100%' }}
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
      }
    >
      {loadErr && (
        <div className="g-cash-warning" role="alert">
          Unable to connect to the Staff activity feed ({loadErr}).
        </div>
      )}

      {/* VIEW NAVIGATION + COMPACT DATE FILTERS */}
      <div className="g-act-toolbar">
        <div className="g-seg" role="tablist" aria-label="Staff activity view">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'live'}
            className={view === 'live' ? 'on' : ''}
            onClick={() => switchView('live')}
          >
            Live Feed
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'calendar'}
            className={view === 'calendar' ? 'on' : ''}
            onClick={() => switchView('calendar')}
          >
            Calendar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'reports'}
            className={view === 'reports' ? 'on' : ''}
            onClick={() => switchView('reports')}
          >
            Reports
          </button>
        </div>

        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} aria-label="Date range filters">
          {DATE_FILTERS.map((df) => (
            <button
              key={df.id}
              type="button"
              className={`g-btn sm${dateRange === df.id ? ' primary' : ''}`}
              onClick={() => {
                setDateRange(df.id)
                setVisibleCount(INITIAL_VISIBLE)
              }}
            >
              {df.label}
            </button>
          ))}
        </div>
      </div>

      {dateRange === 'custom' && (
        <div
          className="row"
          style={{
            gap: 12,
            padding: '10px 14px',
            borderRadius: 14,
            background: 'var(--g-surface)',
            border: '1px solid var(--g-border)',
            flexWrap: 'wrap',
          }}
        >
          <label className="row" style={{ gap: 6 }}>
            <span className="g-mute" style={{ fontSize: 12.5, fontWeight: 700 }}>From</span>
            <input type="date" style={{ width: 'auto', padding: '6px 10px' }} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </label>
          <label className="row" style={{ gap: 6 }}>
            <span className="g-mute" style={{ fontSize: 12.5, fontWeight: 700 }}>To</span>
            <input type="date" style={{ width: 'auto', padding: '6px 10px' }} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </label>
        </div>
      )}

      {/* TOP SECTION: TWO-COLUMN STAFF ACTIVITY OVERVIEW */}
      <section className="g-act-overview-card" aria-label="Staff Activity Overview">
        {/* LEFT COLUMN: INTERACTIVE CIRCULAR ACTIVITY RING + STAFF INDICATORS */}
        <div className="g-act-pane">
          <div className="row between" style={{ gap: 8 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 17 }}>Activity Overview</h3>
              <span className="g-mute" style={{ fontSize: 12.5 }}>
                {isAll ? 'All Branches' : selected ? `${selected.name} (${selected.code})` : 'Selected branch'}
              </span>
            </div>
            <span className="g-pill pink g-num">
              {dateRange === 'today' ? `${data?.today_count ?? 0} today` : `${ringData.total} recorded`}
            </span>
          </div>

          <div className="g-act-ring-row">
            <div className="g-act-ring-box" aria-label="Activity breakdown ring">
              <svg viewBox="0 0 158 158" className="g-act-ring-svg">
                <circle cx="79" cy="79" r={RING_R} fill="none" stroke="var(--g-surface-soft)" strokeWidth="15" />
                {ringData.total > 0 &&
                  ringData.segments.map((seg) =>
                    seg.count > 0 ? (
                      <circle
                        key={seg.key}
                        cx="79"
                        cy="79"
                        r={RING_R}
                        className={`g-act-ring-seg${ringGroup === seg.key ? ' active' : ''}`}
                        stroke={seg.color}
                        strokeDasharray={`${Math.max(2, seg.len - 4)} ${RING_CIRC}`}
                        strokeDashoffset={-seg.offset}
                        opacity={ringGroup && ringGroup !== seg.key ? 0.38 : 1}
                        onClick={() => setRingGroup((cur) => (cur === seg.key ? null : seg.key))}
                      >
                        <title>{`${seg.label}: ${seg.count}`}</title>
                      </circle>
                    ) : null,
                  )}
              </svg>
              <div className="g-act-ring-center">
                <span className="g-act-ring-num">
                  {dateRange === 'today' ? data?.today_count ?? 0 : ringData.total}
                </span>
                <span className="g-act-ring-sub">
                  {dateRange === 'today' ? 'Activities Today' : 'Activities'}
                </span>
              </div>
            </div>

            <div className="g-act-legend-col">
              <div className="g-act-legend-grid">
                {ringData.segments.map((seg) => (
                  <button
                    key={seg.key}
                    type="button"
                    className={`g-act-legend-item${ringGroup === seg.key ? ' active' : ''}`}
                    onClick={() => {
                      setRingGroup((cur) => (cur === seg.key ? null : seg.key))
                      setVisibleCount(INITIAL_VISIBLE)
                    }}
                  >
                    <span className="row" style={{ gap: 6 }}>
                      <span className="g-act-swatch" style={{ background: seg.color }} />
                      <span>{seg.label}</span>
                    </span>
                    <span className="g-num">{seg.count}</span>
                  </button>
                ))}
              </div>

              <div className="g-act-staff-strip" aria-label="Staff session indicators">
                {staffSummary.length === 0 ? (
                  <span className="g-mute" style={{ fontSize: 12 }}>
                    No staff activity recorded in this window yet
                  </span>
                ) : (
                  staffSummary.map((st) => (
                    <button
                      key={st.name}
                      type="button"
                      className={`g-act-staff-chip${staffFilter === st.name ? ' active' : ''}`}
                      title={
                        st.active && st.startedAt
                          ? `${st.name} · Active since ${clock(st.startedAt)} · Last: ${st.lastTitle}`
                          : `${st.name} · Signed out · Last: ${st.lastTitle}`
                      }
                      onClick={() => {
                        setStaffFilter((cur) => (cur === st.name ? 'all' : st.name))
                        setVisibleCount(INITIAL_VISIBLE)
                      }}
                    >
                      <span className="g-act-staff-avatar">
                        {initials(st.name)}
                        <span className={`g-act-live-dot ${st.active ? 'is-live' : 'is-off'}`} />
                      </span>
                      <span>{st.name}</span>
                      <span className="g-mute" style={{ fontSize: 11 }}>
                        {st.active ? 'Live' : 'Off'}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: SERVICE SCRIPT COMPLIANCE TRACKER */}
        <div className="g-act-pane g-act-pane-right">
          <div className="row between" style={{ gap: 8 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 17 }}>Service Script Compliance Tracker</h3>
              <span className="g-mute" style={{ fontSize: 12.5 }}>
                Customer counter script completion today
              </span>
            </div>
            <span className="g-pill pistachio g-num">
              {completedScripts}/{scripts.length || 4} done ({trackerPct}%)
            </span>
          </div>

          <div className="g-act-tracker" aria-label="Service script stages">
            <div className="g-act-track-rail">
              <div className="g-act-track-fill" style={{ width: `${trackerPct}%` }} />
            </div>

            {scripts.map((sc, idx) => {
              const isCurrent = !sc.done && idx === firstPendingIdx && (sessions.length > 0 || completedScripts > 0)
              return (
                <div
                  key={sc.key}
                  className={`g-act-stage${sc.done ? ' done' : isCurrent ? ' current' : ''}`}
                >
                  <div className="g-act-stage-node">{sc.done ? '✓' : idx + 1}</div>
                  <div className="g-act-stage-label">{SHORT_SCRIPT_LABEL[sc.key] ?? sc.label}</div>
                  <div className="g-act-stage-sub">
                    {sc.done ? 'Completed' : isCurrent ? 'In Progress' : 'Pending'}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="g-act-latest-banner">
            <div style={{ minWidth: 0 }}>
              <span className="g-mute" style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                Latest Activity:{' '}
              </span>
              <strong style={{ color: 'var(--g-cocoa-deep)' }}>
                {data?.latest ? data.latest.title : 'No activity recorded yet today'}
              </strong>
              {data?.latest?.staff_name && <span className="g-mute"> · {data.latest.staff_name}</span>}
            </div>
            {data?.latest && (
              <span className="g-mute g-num" style={{ flex: 'none', fontWeight: 700 }}>
                {clock(data.latest.ts)}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* MAIN SECTION: TIMELINE / CALENDAR / REPORTS */}
      <section className="g-card" aria-label="Staff Activity Details" style={{ gap: 16 }}>
        <div className="g-act-filter-bar">
          <div>
            <h3 style={{ margin: 0 }}>
              {view === 'live' ? 'Staff Activity Timeline' : view === 'calendar' ? 'Activity Calendar' : 'Activity Reports'}
            </h3>
            <p className="g-mute" style={{ margin: '2px 0 0', fontSize: 12.5 }}>
              Showing <strong className="g-num">{filteredActivities.length}</strong> event{filteredActivities.length === 1 ? '' : 's'} · click any activity to view details
            </p>
          </div>

          <div className="row" style={{ gap: 8, flexWrap: 'wrap', maxWidth: '100%' }}>
            <select
              aria-label="Filter by staff member"
              value={staffFilter}
              onChange={(e) => {
                setStaffFilter(e.target.value)
                setVisibleCount(INITIAL_VISIBLE)
              }}
              style={{ width: 'auto', minWidth: 0, maxWidth: '100%', padding: '7px 10px', fontSize: 13 }}
            >
              <option value="all">All Staff</option>
              {staffSummary.map((st) => (
                <option key={st.name} value={st.name}>{st.name}</option>
              ))}
            </select>

            <input
              aria-label="Search activities"
              placeholder="Search event, staff, bill…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setVisibleCount(INITIAL_VISIBLE)
              }}
              style={{ width: 200, maxWidth: '100%', padding: '7px 11px', fontSize: 13 }}
            />

            {hasActiveFilters && (
              <button type="button" className="g-btn sm" onClick={clearFilters}>
                Clear filters
              </button>
            )}
          </div>
        </div>

        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} role="tablist" aria-label="Category filter">
          {CATEGORY_FILTERS.map((cf) => (
            <button
              key={cf.id}
              type="button"
              role="tab"
              aria-selected={category === cf.id}
              className={`g-pill ${category === cf.id ? 'pink' : ''}`}
              style={{
                cursor: 'pointer',
                padding: '5px 12px',
                fontSize: 12,
                border: category === cf.id ? '1px solid var(--g-pink-deep)' : '1px solid var(--g-border)',
              }}
              onClick={() => {
                setCategory(cf.id)
                setRingGroup(null)
                setVisibleCount(INITIAL_VISIBLE)
              }}
            >
              {cf.label}
            </button>
          ))}
        </div>

        {!data && !loadErr ? (
          <p className="g-mute">Loading Staff activities…</p>
        ) : filteredActivities.length === 0 ? (
          <div
            className="g-mute"
            style={{
              padding: '28px 16px',
              borderRadius: 16,
              background: 'var(--g-cream)',
              border: '1px dashed var(--g-border)',
              textAlign: 'center',
            }}
          >
            {hasActiveFilters ? 'No Staff activities match the selected filters.' : 'No Staff activities recorded yet.'}
          </div>
        ) : view === 'live' ? (
          <>
            <div className="g-act-timeline">
              {shownActivities.map((act) => {
                const catInfo = CAT_BADGE[act.category] ?? { label: act.category, cls: '' }
                const statusInfo = STATUS_BADGE[act.status] ?? { label: act.status, cls: '' }
                const isOpen = expandedId === act.id
                const meta = extractBillMeta(act.detail || '')
                const nodeTone =
                  act.status === 'critical'
                    ? 'st-critical'
                    : act.status === 'warning'
                    ? 'st-warning'
                    : `cat-${act.category}`

                return (
                  <div key={act.id} className="g-act-event">
                    <div className="g-act-event-time">
                      {dateRange === 'today' ? clock(act.ts) : formatDateTime(act.ts)}
                    </div>

                    <div className="g-act-spine" aria-hidden="true">
                      <span className={`g-act-node ${nodeTone}`} />
                    </div>

                    <div
                      role="button"
                      tabIndex={0}
                      aria-expanded={isOpen}
                      className={`g-act-event-body${isOpen ? ' open' : ''}`}
                      onClick={() => setExpandedId((cur) => (cur === act.id ? null : act.id))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setExpandedId((cur) => (cur === act.id ? null : act.id))
                        }
                      }}
                    >
                      <div className="g-act-event-head">
                        <div className="row" style={{ gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
                          <span className={`g-pill ${catInfo.cls}`} style={{ fontSize: 11 }}>{catInfo.label}</span>
                          {act.staff_name && (
                            <span className="g-pill" style={{ fontSize: 11, padding: '2px 8px' }}>
                              {act.staff_name}
                            </span>
                          )}
                          {isAll && <span className="g-pill" style={{ fontSize: 11 }}>{act.branch_code}</span>}
                          <b style={{ fontSize: 14, color: 'var(--g-cocoa-deep)' }}>{act.title}</b>
                        </div>

                        <div className="row" style={{ gap: 8, flex: 'none' }}>
                          <span className={`g-pill ${statusInfo.cls}`} style={{ fontSize: 11 }}>{statusInfo.label}</span>
                          <span className="g-mute" style={{ fontSize: 11.5 }}>{isOpen ? 'Hide ▴' : 'Details ▾'}</span>
                        </div>
                      </div>

                      <div className="g-mute" style={{ fontSize: 12.5, marginTop: 4 }}>
                        {act.detail || 'Recorded application event.'}
                      </div>

                      {isOpen && (
                        <div className="g-act-event-detail" onClick={(e) => e.stopPropagation()}>
                          <div className="g-act-detail-kv">
                            <span>Staff Member</span>
                            <strong>{act.staff_name || 'System / Unassigned'}</strong>
                          </div>
                          <div className="g-act-detail-kv">
                            <span>Category & Status</span>
                            <strong>{catInfo.label} · {statusInfo.label}</strong>
                          </div>
                          <div className="g-act-detail-kv">
                            <span>Timestamp</span>
                            <strong className="g-num">{formatDateTime(act.ts)}</strong>
                          </div>
                          <div className="g-act-detail-kv">
                            <span>Branch</span>
                            <strong>{act.branch_name} ({act.branch_code})</strong>
                          </div>
                          {(meta.billNo || meta.amount || meta.method) && (
                            <div className="g-act-detail-kv">
                              <span>Transaction Reference</span>
                              <strong className="g-num">
                                {[meta.billNo, meta.amount, meta.method].filter(Boolean).join(' · ')}
                              </strong>
                            </div>
                          )}
                          <div className="g-act-detail-kv" style={{ gridColumn: '1 / -1' }}>
                            <span>Event Record</span>
                            <div>{act.detail || act.title}</div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {filteredActivities.length > shownActivities.length && (
              <div className="row center" style={{ paddingTop: 6 }}>
                <button
                  type="button"
                  className="g-btn sm"
                  onClick={() => setVisibleCount((c) => c + INITIAL_VISIBLE)}
                >
                  Load more ({filteredActivities.length - shownActivities.length} remaining)
                </button>
              </div>
            )}
          </>
        ) : view === 'calendar' ? (
          <div className="stack" style={{ gap: 14 }}>
            {calendarDays.map((day) => (
              <div
                key={day.dayKey}
                style={{
                  padding: '14px 16px',
                  borderRadius: 16,
                  background: 'var(--g-cream)',
                  border: '1px solid var(--g-border)',
                }}
              >
                <div className="row between" style={{ marginBottom: 10 }}>
                  <b style={{ fontSize: 15, color: 'var(--g-cocoa-deep)' }}>{day.label}</b>
                  <span className="g-pill pink g-num">{day.items.length} events</span>
                </div>
                <div className="stack" style={{ gap: 6 }}>
                  {day.items.slice(0, 8).map((act) => (
                    <div key={act.id} className="row between" style={{ fontSize: 13, gap: 10 }}>
                      <div className="row" style={{ gap: 8, minWidth: 0 }}>
                        <span className="g-mute g-num" style={{ minWidth: 62 }}>{clock(act.ts)}</span>
                        <strong style={{ color: 'var(--g-cocoa-deep)' }}>{act.title}</strong>
                        {act.staff_name && <span className="g-mute">· {act.staff_name}</span>}
                      </div>
                      <span className={`g-pill ${(STATUS_BADGE[act.status] ?? { cls: '' }).cls}`} style={{ fontSize: 11 }}>
                        {(STATUS_BADGE[act.status] ?? { label: act.status }).label}
                      </span>
                    </div>
                  ))}
                  {day.items.length > 8 && (
                    <span className="g-mute" style={{ fontSize: 12 }}>
                      + {day.items.length - 8} earlier events (switch to Live Feed to inspect all)
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="g-two-col">
            <div style={{ padding: 16, borderRadius: 16, background: 'var(--g-cream)', border: '1px solid var(--g-border)' }}>
              <h4 style={{ margin: '0 0 12px', fontSize: 15 }}>By Activity Category</h4>
              <div className="stack" style={{ gap: 8 }}>
                {reportStats.byCategory.map((c) => (
                  <div key={c.id} className="row between" style={{ fontSize: 13.5 }}>
                    <span>{c.label}</span>
                    <strong className="g-num">{c.count}</strong>
                  </div>
                ))}
              </div>
            </div>

            <div style={{ padding: 16, borderRadius: 16, background: 'var(--g-cream)', border: '1px solid var(--g-border)' }}>
              <h4 style={{ margin: '0 0 12px', fontSize: 15 }}>By Staff & Status</h4>
              <div className="stack" style={{ gap: 8 }}>
                {reportStats.byStaff.length === 0 ? (
                  <span className="g-mute" style={{ fontSize: 13 }}>No staff attribution in current range.</span>
                ) : (
                  reportStats.byStaff.map((s) => (
                    <div key={s.name} className="row between" style={{ fontSize: 13.5 }}>
                      <span>{s.name} ({s.active ? 'Active' : 'Signed out'})</span>
                      <strong className="g-num">{s.count} events</strong>
                    </div>
                  ))
                )}
                <hr style={{ border: 0, borderTop: '1px solid var(--g-border)', margin: '4px 0' }} />
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {reportStats.byStatus.map((st) => (
                    <span key={st.status} className={`g-pill ${st.cls}`} style={{ fontSize: 11.5 }}>
                      {st.label}: {st.count}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </GelatoShell>
  )
}
