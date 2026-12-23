import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, rupees } from './live'
import { Logo } from './ui'

type Node = { id: number; name: string }
type Tree = { regions: Node[]; districts: (Node & { region_id: number })[]; branches: (Node & { city: string; district_id: number; active: number; last_seen: number | null })[] }
type Row = {
  id: number; name: string; city: string; district: string; region: string; rank: number | null; moved: number | null; days: number; sales: number; bills: number; avg: number; per_day: number
  sop: number | null; growth: number | null; cash: number | null; routines: number | null; upsell: number | null; void_rate: number; score: number | null; critical: number; prev_sales: number
}
type Board = { from: string; to: string; prev_from: string; prev_to: string; metric: string; metrics: Record<string, string>; lower_is_better: string[]; weights: Record<string, number>; rows: Row[]; average: Record<string, number | null>; totals: { sales: number; bills: number; prev_sales: number; branches: number } }
type Group = { id: number; name: string; branches: number; sales: number; per_day: number; score: number | null; growth: number | null; sop: number | null }
type Attn = { branch_id: number; branch: string; level: 'critical' | 'warning'; text: string }
type Person = { name: string; branch: string; sales: number; bills: number; script: number | null }
type Trend = { series: { day: string; sales: number; bills: number; sop: number | null }[]; hours: { hour: number; sales: number }[] }
type Compare = { branches: Row[]; district_average: Record<string, number | null>; company_average: Record<string, number | null>; series: Record<string, { day: string; sales: number }[]>; metrics: Record<string, string> }
type Me = { user: { id: number; name: string; role: string } | null; setup_needed: boolean }

const PERIODS: [string, string][] = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', '7 days'], ['30d', '30 days'], ['mtd', 'This month']]
const fmt = (k: string, v: number | null | undefined) => v === null || v === undefined ? '–' : k === 'sales' || k === 'per_day' || k === 'avg' ? rupees(v) : k === 'score' ? String(v) : k === 'growth' ? `${v > 0 ? '+' : ''}${v}%` : `${v}%`
const medal = ['🥇', '🥈', '🥉']

function Move({ n }: { n: number | null }) {
  if (n === null || n === 0) return <span className="mute" aria-label="No change">–</span>
  return <span style={{ color: n > 0 ? 'var(--mint)' : 'var(--red)', fontWeight: 700 }} aria-label={n > 0 ? `Up ${n}` : `Down ${-n}`}>{n > 0 ? '▲' : '▼'}{Math.abs(n)}</span>
}

function Bars({ data, label, height = 120 }: { data: { k: string; v: number }[]; label: (d: { k: string; v: number }) => string; height?: number }) {
  const max = Math.max(1, ...data.map((d) => d.v)), w = Math.max(6, Math.floor(560 / Math.max(1, data.length)) - 3)
  return (
    <svg viewBox={`0 0 ${data.length * (w + 3) + 4} ${height + 6}`} width="100%" role="img" aria-label="Bar chart" style={{ maxHeight: height + 20 }}>
      {data.map((d, i) => <g key={d.k}><title>{label(d)}</title><rect x={i * (w + 3) + 2} y={height - (d.v / max) * height + 3} width={w} height={Math.max(2, (d.v / max) * height)} rx={3} fill="var(--blue)" opacity={.85} /></g>)}
    </svg>
  )
}

function Lines({ series, names }: { series: Record<string, { day: string; sales: number }[]>; names: Record<string, string> }) {
  const all = Object.values(series).flat(), max = Math.max(1, ...all.map((p) => p.sales)), days = [...new Set(all.map((p) => p.day))].sort()
  const colors = ['#0b8a74', '#e23d78', '#ffb020', '#4a2a22']
  if (days.length < 2) return <p className="mute">Needs at least two days of reports to draw a line.</p>
  const X = (d: string) => 10 + days.indexOf(d) * (540 / (days.length - 1)), Y = (v: number) => 110 - (v / max) * 100
  return (
    <div><svg viewBox="0 0 560 120" width="100%" role="img" aria-label="Daily sales by branch">
      {Object.entries(series).map(([id, pts], n) => <polyline key={id} fill="none" stroke={colors[n % 4]} strokeWidth={2.5} points={pts.map((p) => `${X(p.day)},${Y(p.sales)}`).join(' ')} />)}</svg>
      <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>{Object.keys(series).map((id, n) => <span key={id} style={{ color: colors[n % 4], fontWeight: 600 }}>● {names[id]}</span>)}</div></div>
  )
}

function Sign({ me, reload }: { me: Me; reload: () => void }) {
  const [name, setName] = useState(''), [pw, setPw] = useState(''), [err, setErr] = useState('')
  const go = async () => { try { if (me.setup_needed) await api('/api/hq/setup', { name, password: pw }); await api('/api/hq/login', { name, password: pw }); reload() } catch (e) { setErr((e as Error).message) } }
  return (
    <main className="page" style={{ maxWidth: 420, margin: '8vh auto' }}><section className="card">
      <div className="brand"><Logo id="hqlogo" />Boomerang HQ</div><h2>{me.setup_needed ? 'Create the head office owner' : 'Sign in'}</h2>
      <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" /></label>
      <label className="field">Password{me.setup_needed && ' (at least 8 characters)'}<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete={me.setup_needed ? 'new-password' : 'current-password'} onKeyDown={(e) => e.key === 'Enter' && go()} /></label>
      {err && <p className="error" role="alert">{err}</p>}
      <button className="btn primary big" disabled={!name || pw.length < 8} onClick={go}>{me.setup_needed ? 'Create and sign in' : 'Sign in'}</button></section></main>
  )
}

function Setup({ tree, reload }: { tree: Tree; reload: () => void }) {
  const [kind, setKind] = useState<'region' | 'district' | 'branch'>('region'), [name, setName] = useState(''), [parent, setParent] = useState(''), [city, setCity] = useState('')
  const [shown, setShown] = useState<{ name: string; key: string } | null>(null), [err, setErr] = useState('')
  const [users, setUsers] = useState<{ id: number; name: string; role: string; scope_id: number | null; active: number }[]>([])
  const [u, setU] = useState({ name: '', password: '', role: 'district', scope_id: '' })
  const loadUsers = () => api('/api/hq/users').then(setUsers).catch(() => {})
  useEffect(() => { loadUsers() }, [])
  const parents = kind === 'district' ? tree.regions : kind === 'branch' ? tree.districts : []
  const add = async () => {
    setErr('')
    try { const r = await api('/api/hq/tree', { kind, name, parent_id: parent ? +parent : null, city }); if (r.branch_key) setShown({ name, key: r.branch_key }); setName(''); setCity(''); reload() } catch (e) { setErr((e as Error).message) }
  }
  const scopeList = u.role === 'region' ? tree.regions : u.role === 'district' ? tree.districts : u.role === 'branch' ? tree.branches : []
  return (
    <div className="stack">
      <section className="card"><h3>Add to the tree</h3><p className="sub">Company, then regions, then districts, then branches. Add them in that order.</p>
        <div className="seg" role="group" aria-label="What to add">{(['region', 'district', 'branch'] as const).map((k) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); setParent('') }}>{k[0].toUpperCase() + k.slice(1)}</button>)}</div>
        <div className="mform"><label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          {kind !== 'region' && <label className="field">{kind === 'district' ? 'Region' : 'District'}<select value={parent} onChange={(e) => setParent(e.target.value)}><option value="">Choose…</option>{parents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
          {kind === 'branch' && <label className="field">City<input value={city} onChange={(e) => setCity(e.target.value)} /></label>}</div>
        {err && <p className="error">{err}</p>}
        <div><button className="btn primary" disabled={name.trim().length < 2 || (kind !== 'region' && !parent)} onClick={add}>Add {kind}</button></div>
        {shown && <div className="banner warn" style={{ borderRadius: 10, textAlign: 'left' }}><b>Key for {shown.name}. It is shown only once.</b><br /><code style={{ wordBreak: 'break-all', userSelect: 'all' }}>{shown.key}</code><br />At the branch: Owner &gt; Settings &gt; Head office. Paste this key and this server’s address there.</div>}
      </section>
      <section className="card"><h3>Branches</h3>
        <table className="table"><tbody>{tree.branches.map((b) => <tr key={b.id}><td><b>{b.name}</b><div className="mute" style={{ fontSize: 12 }}>{tree.districts.find((d) => d.id === b.district_id)?.name} · {b.city}</div></td>
          <td>{b.last_seen ? `Last report ${new Date(b.last_seen * 1000).toLocaleString('en-IN')}` : <span className="chip warn">Never reported</span>}</td>
          <td className="r"><button className="btn sm" onClick={async () => { if (confirm(`Make a new key for ${b.name}? The old key stops working.`)) { const r = await api(`/api/hq/branches/${b.id}/key`, {}); setShown({ name: b.name, key: r.branch_key }) } }}>New key</button></td></tr>)}</tbody></table></section>
      <section className="card"><h3>Managers</h3><p className="sub">A regional or district manager sees only their own branches.</p>
        <table className="table"><tbody>{users.filter((x) => x.active).map((x) => <tr key={x.id}><td><b>{x.name}</b></td><td>{x.role}</td><td className="r">{x.role !== 'owner' && <button className="btn sm danger" onClick={async () => { await api(`/api/hq/users/${x.id}`, undefined, 'DELETE'); loadUsers() }}>Remove</button>}</td></tr>)}</tbody></table>
        <div className="mform"><label className="field">Name<input value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} /></label>
          <label className="field">Password<input type="password" value={u.password} onChange={(e) => setU({ ...u, password: e.target.value })} autoComplete="new-password" /></label>
          <label className="field">Role<select value={u.role} onChange={(e) => setU({ ...u, role: e.target.value, scope_id: '' })}><option value="region">Regional manager</option><option value="district">District manager</option><option value="branch">Branch manager</option><option value="owner">Owner (sees everything)</option></select></label>
          {u.role !== 'owner' && <label className="field">Looks after<select value={u.scope_id} onChange={(e) => setU({ ...u, scope_id: e.target.value })}><option value="">Choose…</option>{scopeList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}</div>
        <div><button className="btn primary" disabled={u.name.length < 2 || u.password.length < 8 || (u.role !== 'owner' && !u.scope_id)} onClick={async () => { try { await api('/api/hq/users', { ...u, scope_id: u.scope_id ? +u.scope_id : null }); setU({ name: '', password: '', role: 'district', scope_id: '' }); loadUsers() } catch (e) { setErr((e as Error).message) } }}>Add manager</button></div></section>
    </div>
  )
}

export default function Hq() {
  const [me, setMe] = useState<Me | null>(null), [tree, setTree] = useState<Tree | null>(null)
  const [period, setPeriod] = useState('7d'), [metric, setMetric] = useState('score'), [region, setRegion] = useState(''), [district, setDistrict] = useState(''), [tab, setTab] = useState('board')
  const [board, setBoard] = useState<Board | null>(null), [groups, setGroups] = useState<Group[]>([]), [by, setBy] = useState<'district' | 'region'>('district')
  const [attn, setAttn] = useState<Attn[]>([]), [staff, setStaff] = useState<Person[]>([]), [trend, setTrend] = useState<Trend | null>(null), [digest, setDigest] = useState('')
  const [picked, setPicked] = useState<number[]>([]), [cmp, setCmp] = useState<Compare | null>(null), [err, setErr] = useState('')

  const loadMe = useCallback(() => api<Me>('/api/hq/me').then(setMe).catch(() => setMe({ user: null, setup_needed: false })), [])
  useEffect(() => { loadMe() }, [loadMe])
  const loadTree = useCallback(() => api<Tree>('/api/hq/tree').then(setTree), [])
  useEffect(() => { if (me?.user) loadTree() }, [me, loadTree])

  const q = useMemo(() => `period=${period}${region ? `&region=${region}` : ''}${district ? `&district=${district}` : ''}`, [period, region, district])
  useEffect(() => {
    if (!me?.user) return
    setErr('')
    api<Board>(`/api/hq/board?${q}&metric=${metric}`).then(setBoard).catch((e) => setErr(e.message))
    api<Trend>(`/api/hq/trend?${q}`).then(setTrend).catch(() => {})
    api<{ rows: Person[] }>(`/api/hq/staff?${q}`).then((r) => setStaff(r.rows)).catch(() => {})
  }, [me, q, metric])
  useEffect(() => { if (me?.user) api<{ rows: Group[] }>(`/api/hq/groups?period=${period}&by=${by}`).then((r) => setGroups(r.rows)).catch(() => {}) }, [me, period, by])
  useEffect(() => { if (me?.user) { api<Attn[]>('/api/hq/attention').then(setAttn).catch(() => {}); api<{ text: string }>(`/api/hq/digest?period=${period}`).then((r) => setDigest(r.text)).catch(() => {}) } }, [me, period])
  useEffect(() => { if (tab === 'compare' && picked.length) api<Compare>(`/api/hq/compare?branches=${picked.join(',')}&period=${period}`).then(setCmp).catch((e) => setErr(e.message)); else setCmp(null) }, [tab, picked, period])

  if (!me) return null
  if (!me.user) return <Sign me={me} reload={loadMe} />
  const owner = me.user.role === 'owner', higher = (k: string) => !(board?.lower_is_better ?? []).includes(k)
  const t = board?.totals, growth = t && t.prev_sales ? Math.round((t.sales - t.prev_sales) / t.prev_sales * 100) : null
  const toggle = (id: number) => setPicked((p) => p.includes(id) ? p.filter((x) => x !== id) : p.length < 4 ? [...p, id] : p)
  const tabs: [string, string][] = [['board', 'Leaderboard'], ['groups', 'Districts and regions'], ['compare', `Compare${picked.length ? ` (${picked.length})` : ''}`], ['staff', 'Top performers'], ...(owner ? [['setup', 'Setup'] as [string, string]] : [])]

  return (
    <>
      <header className="top"><span className="brand"><Logo id="hqtop" />Boomerang HQ</span><span style={{ flex: 1 }} />
        <span className="avatar" aria-hidden>{me.user.name.slice(0, 2).toUpperCase()}</span><span>{me.user.name}</span>
        <button className="btn ghost sm" onClick={async () => { await api('/api/hq/logout', {}); loadMe() }}>Sign out</button></header>
      <main className="page">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div className="seg" role="group" aria-label="Period">{PERIODS.map(([k, l]) => <button key={k} className={period === k ? 'on' : ''} onClick={() => setPeriod(k)}>{l}</button>)}</div>
          <span className="row" style={{ gap: 8 }}>
            <select aria-label="Region" value={region} onChange={(e) => { setRegion(e.target.value); setDistrict('') }} style={{ width: 'auto' }}><option value="">All regions</option>{tree?.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
            <select aria-label="District" value={district} onChange={(e) => setDistrict(e.target.value)} style={{ width: 'auto' }}><option value="">All districts</option>{tree?.districts.filter((d) => !region || d.region_id === +region).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></span></div>
        {err && <p className="error" role="alert">{err}</p>}

        {t && <div className="tiles" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))' }}>
          <div className="card"><span className="mute">Sales</span><b className="num" style={{ font: '700 28px var(--display)' }}>{rupees(t.sales)}</b><span style={{ color: growth === null ? 'var(--mute)' : growth >= 0 ? 'var(--mint)' : 'var(--red)', fontWeight: 600 }}>{growth === null ? 'No earlier period yet' : `${growth >= 0 ? '▲' : '▼'} ${Math.abs(growth)}% on the period before`}</span></div>
          <div className="card"><span className="mute">Bills</span><b className="num" style={{ font: '700 28px var(--display)' }}>{t.bills.toLocaleString('en-IN')}</b><span className="mute">{t.bills ? `Average ${rupees(Math.round(t.sales / t.bills))}` : ''}</span></div>
          <div className="card"><span className="mute">Average Boomerang Score</span><b className="num" style={{ font: '700 28px var(--display)' }}>{board?.average.score ?? '–'}</b><span className="mute">Out of 100</span></div>
          <div className="card"><span className="mute">Branches reporting</span><b className="num" style={{ font: '700 28px var(--display)' }}>{board?.rows.filter((r) => r.days).length ?? 0} of {t.branches}</b></div></div>}

        {attn.length > 0 && <section className="card" aria-label="Needs attention"><h3>Needs a call today</h3>
          {attn.slice(0, 8).map((a, i) => <div key={i} className="row" style={{ gap: 10, alignItems: 'flex-start' }}><span className={`chip ${a.level === 'critical' ? 'bad' : 'warn'}`}>{a.level === 'critical' ? 'Urgent' : 'Check'}</span><span><b>{a.branch}</b>: {a.text}</span></div>)}
          {attn.length > 8 && <p className="mute">And {attn.length - 8} more.</p>}</section>}
        {attn.length === 0 && board && board.rows.some((r) => r.days) && <div className="banner" style={{ background: 'var(--mint)', borderRadius: 12 }}>Nothing needs your attention right now.</div>}

        <div role="tablist" className="tabs">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div>

        {tab === 'board' && board && <>
          <section className="card"><div className="row between" style={{ flexWrap: 'wrap' }}><h3>Branch leaderboard</h3><span className="mute">{board.from} to {board.to}</span></div>
            <div className="seg wrap" role="group" aria-label="Rank by">{Object.entries(board.metrics).map(([k, l]) => <button key={k} className={metric === k ? 'on' : ''} onClick={() => setMetric(k)}>{l}</button>)}</div>
            {!board.rows.length ? <div className="empty"><b>No branches yet</b>{owner ? 'Open Setup to add your first branch.' : 'Ask the owner to add you to a branch.'}</div> :
              <div style={{ overflowX: 'auto' }}><table className="table"><thead><tr><th /><th>#</th><th>Branch</th><th className="r">Score</th><th className="r">Sales</th><th className="r">Growth</th><th className="r">SOP</th><th className="r">Cash</th><th className="r">Routines</th><th className="r">Add-ons</th><th className="r">Voids</th></tr></thead>
                <tbody>{board.rows.map((r) => <tr key={r.id} style={r.days ? undefined : { opacity: .5 }}>
                  <td><input type="checkbox" aria-label={`Compare ${r.name}`} checked={picked.includes(r.id)} onChange={() => toggle(r.id)} style={{ width: 18, height: 18 }} /></td>
                  <td className="num"><b>{r.rank ? medal[r.rank - 1] ?? r.rank : '–'}</b> <Move n={r.moved} /></td>
                  <td><b>{r.name}</b><div className="mute" style={{ fontSize: 12 }}>{r.district} · {r.region}{!r.days && ' · no reports in this period'}</div></td>
                  <td className="r"><span className="num" style={{ fontWeight: 700, color: r.score === null ? undefined : r.score >= 80 ? 'var(--mint)' : r.score >= 60 ? 'var(--amber)' : 'var(--red)' }}>{fmt('score', r.score)}</span></td>
                  {(['sales', 'growth', 'sop', 'cash', 'routines', 'upsell', 'void_rate'] as const).map((k) => <td key={k} className="r num" style={{ fontWeight: metric === k ? 700 : 400, color: k === 'growth' && r.growth !== null ? (r.growth >= 0 ? 'var(--mint)' : 'var(--red)') : undefined }}>{fmt(k, r[k])}</td>)}</tr>)}</tbody></table></div>}
            <p className="mute" style={{ margin: 0, fontSize: 13 }}>Tick up to four branches to compare them. Boomerang Score = {Object.entries(board.weights).map(([k, v]) => `${k} ${v}%`).join(', ')}. A measure a branch did not report counts as middling, never as perfect.</p>
            {higher('score') && board.average.score !== null && <p className="mute" style={{ margin: 0, fontSize: 13 }}>Company average score {board.average.score}.</p>}</section>
          {trend && trend.series.length > 1 && <section className="card"><h3>Sales by day</h3><Bars data={trend.series.map((s) => ({ k: s.day, v: s.sales }))} label={(d) => `${d.k}: ${rupees(d.v)}`} /></section>}
          {trend && trend.hours.length > 0 && <section className="card"><h3>Busiest hours</h3><Bars data={trend.hours.map((h) => ({ k: String(h.hour), v: h.sales }))} label={(d) => `${d.k}:00 ${rupees(d.v)}`} height={90} />
            <p className="mute" style={{ margin: 0 }}>Peak around {trend.hours.reduce((a, b) => (b.sales > a.sales ? b : a)).hour}:00. Plan staff and stock for it.</p></section>}
          {digest && <section className="card"><div className="row between"><h3>Summary you can forward</h3><button className="btn sm" onClick={() => navigator.clipboard?.writeText(digest)}>Copy</button></div><pre style={{ margin: 0, whiteSpace: 'pre-wrap', font: '14px/1.5 var(--ui)' }}>{digest}</pre></section>}
        </>}

        {tab === 'groups' && <section className="card"><div className="row between"><h3>{by === 'district' ? 'Districts' : 'Regions'} compared</h3>
          <div className="seg" role="group" aria-label="Group by">{(['district', 'region'] as const).map((k) => <button key={k} className={by === k ? 'on' : ''} onClick={() => setBy(k)}>{k === 'district' ? 'Districts' : 'Regions'}</button>)}</div></div>
          {!groups.length ? <div className="empty">No reports in this period yet.</div> : <table className="table"><thead><tr><th>#</th><th>Name</th><th className="r">Branches</th><th className="r">Score</th><th className="r">Sales</th><th className="r">Per day</th><th className="r">Growth</th><th className="r">SOP</th></tr></thead>
            <tbody>{groups.map((g, i) => <tr key={g.id}><td className="num"><b>{medal[i] ?? i + 1}</b></td><td><b>{g.name}</b></td><td className="r num">{g.branches}</td><td className="r num"><b>{g.score ?? '–'}</b></td><td className="r num">{rupees(g.sales)}</td><td className="r num">{rupees(g.per_day)}</td><td className="r num">{fmt('growth', g.growth)}</td><td className="r num">{fmt('sop', g.sop)}</td></tr>)}</tbody></table>}</section>}

        {tab === 'compare' && <section className="card"><h3>Side by side</h3>
          {!picked.length ? <div className="empty"><b>Pick branches first</b>Go to Leaderboard and tick up to four branches.</div> : cmp && <>
            <div style={{ overflowX: 'auto' }}><table className="table"><thead><tr><th /><>{cmp.branches.map((b) => <th key={b.id} className="r">{b.name}</th>)}</><th className="r">District average</th><th className="r">Company average</th></tr></thead>
              <tbody>{Object.entries(cmp.metrics).map(([k, l]) => {
                const vals = cmp.branches.map((b) => (b as unknown as Record<string, number | null>)[k]).filter((v): v is number => v !== null), best = vals.length ? (k === 'void_rate' ? Math.min(...vals) : Math.max(...vals)) : null
                return <tr key={k}><td>{l}</td>{cmp.branches.map((b) => { const v = (b as unknown as Record<string, number | null>)[k]; return <td key={b.id} className="r num" style={{ fontWeight: v !== null && v === best ? 700 : 400, color: v !== null && v === best ? 'var(--mint)' : undefined }}>{fmt(k, v)}</td> })}
                  <td className="r num mute">{fmt(k, cmp.district_average[k])}</td><td className="r num mute">{fmt(k, cmp.company_average[k])}</td></tr>
              })}</tbody></table></div>
            <Lines series={cmp.series} names={Object.fromEntries(cmp.branches.map((b) => [String(b.id), b.name]))} /></>}</section>}

        {tab === 'staff' && <section className="card"><h3>Top performers</h3><p className="sub">By sales in the period. “Script” is how well they followed the service steps.</p>
          {!staff.length ? <div className="empty">No staff figures in this period.</div> : <table className="table"><thead><tr><th>#</th><th>Name</th><th>Branch</th><th className="r">Sales</th><th className="r">Bills</th><th className="r">Script</th></tr></thead>
            <tbody>{staff.slice(0, 20).map((p, i) => <tr key={p.name + p.branch}><td className="num"><b>{medal[i] ?? i + 1}</b></td><td><b>{p.name}</b></td><td>{p.branch}</td><td className="r num">{rupees(p.sales)}</td><td className="r num">{p.bills}</td><td className="r num">{p.script === null ? '–' : `${p.script}%`}</td></tr>)}</tbody></table>}</section>}

        {tab === 'setup' && owner && tree && <Setup tree={tree} reload={loadTree} />}
      </main>
    </>
  )
}
