import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Alerts } from './Floor'
import { api, day, rupees, useEvents, useLive, initials, type Incident } from './live'
import { Bar, Field, Modal, Ring, useAction } from './ui'
import Wizard from './Wizard'

const Settings = lazy(() => import('./Settings'))
const MenuEditor = lazy(() => import('./MenuEditor'))
type Today = { report: Rep; text: string; allergen_unverified?: number }
type Rep = {
  sales: { bills: number; sales: number; avg: number; voids: number; void_amount: number; by_payment: Record<string, number>; top: { name: string; count: number }[] }
  sales_change: number | null; orders: { count: number; upsell_pct: number | null }; incidents: { total: number; critical: number; open: number; at_risk: number }
  staff: { id: number; name: string; bills: number; sales: number; script: number | null; incidents: number }[]; routines: { done: number; total: number }
  cash: { counted: number; net: number; cash_sales: number; off: { day: string; diff: number }[]; missing: boolean }
}
type Insights = { ready: boolean; bills: number; days: number; hours: { hour: number; bills: number; sales: number; phone: number; empty: number }[]; tips: string[]; repeat_pct: number | null; addon_pct: number | null }
type Cfg = { tax: { confirmed: boolean; rate: number }; brand: { gstin: string; address: string; phone: string }; payment: { upi_id: string }; owner: { whatsapp: string; telegram_chat: string; email: string } }

function Verdict({ rep }: { rep: Today['report'] | null }) {
  const { state } = useLive()
  const r = state!.report, total = r.total
  const worst = [...r.checkpoints].filter((c) => c.score !== null).sort((a, b) => a.score! - b.score!)[0]
  const open = r.incidents.filter((i) => i.status === 'open' && i.source !== 'sample' && new Date(i.ts * 1000).toDateString() === new Date().toDateString())
  const streak = (() => { let n = 0; for (const t of [...r.trend].reverse().slice(1)) { if (t.score !== null && t.score >= 85 && !t.sample) n++; else break } return n })()
  const n = r.checkpoints.reduce((a, c) => a + c.checks, 0), early = total !== null && n < 12
  const head = early ? 'Early in the day' : total === null ? 'No checks yet today' : total >= 90 ? 'A strong day so far' : total >= 75 ? 'A steady day, with a few things to tidy' : total >= 60 ? 'Slipping: a few checkpoints need attention' : 'A rough day. Start with the red items below'
  return (
    <section className="card verdict"><Ring value={total} />
      <div className="stack"><h2>{head}</h2>
        <p className="mute">{early ? `Based on only ${n} checks so far, so this score will move as the day goes on.` : total === null ? 'Scores appear as customers are served and checks run.' : worst && worst.score! < 90 ? `Weakest: ${worst.name} at ${worst.score}. ${total < 90 ? `${90 - total} points to a 90.` : ''}` : 'Every checkpoint is healthy.'}</p>
        <div className="row">{open.length > 0 && <span className="chip warn">{open.length} to review</span>}{rep && rep.incidents.at_risk > 0 && <span className="chip bad">{rupees(rep.incidents.at_risk)} served without a bill</span>}{streak >= 2 && <span className="chip ok">{streak} good days in a row</span>}</div></div></section>
  )
}

function Patterns() {
  const [d, setD] = useState<Insights | null>(null)
  useEffect(() => { api<Insights>('/api/owner/insights').then(setD).catch(() => {}) }, [])
  useEvents((e) => { if (e.type === 'bill') api<Insights>('/api/owner/insights').then(setD).catch(() => {}) })
  if (!d) return null
  const max = Math.max(1, ...d.hours.map((h) => h.bills)), pmax = Math.max(1, ...d.hours.map((h) => h.phone))
  const open = d.hours.slice(8, 24)
  return (
    <section className="card insight"><div className="row between"><h3>Patterns from the last {d.days} days</h3><span className="chip">{d.bills} bills</span></div>
      {d.ready && <><div className="hours" role="img" aria-label="Bills by hour, with phone alerts in red">{open.map((h) => <div key={h.hour} title={`${h.hour}:00 · ${h.bills} bills · ${h.phone} phone alerts`}><i style={{ height: `${(h.bills / max) * 100}%` }} />{h.phone > 0 && <i className="p" style={{ height: `${(h.phone / pmax) * 45}%`, background: 'var(--berry)' }} />}</div>)}</div>
        <div className="hlabels">{open.map((h) => <span key={h.hour}>{h.hour % 3 === 0 ? ((h.hour % 12) || 12) + (h.hour < 12 ? 'a' : 'p') : ''}</span>)}</div>
        <p className="mute" style={{ fontSize: 13 }}>Blue: bills in that hour. Red: phone alerts at the counter.</p></>}
      <ul>{d.tips.map((t) => <li key={t}>{t}</li>)}</ul></section>
  )
}

function Today({ cfg }: { cfg: Cfg | null }) {
  const { state, toast, go, pub } = useLive(), { run } = useAction(toast)
  const [t, setT] = useState<Today | null>(null)
  const load = useCallback(() => { api<Today>('/api/owner/today').then(setT).catch(() => {}) }, [])
  useEffect(load, [])
  useEvents((e) => { if (['bill', 'changed', 'alert'].includes(e.type)) load() })
  const s = state!, rep = t?.report ?? null, r = s.report
  const steps = cfg ? [['Confirm your GST rate with your CA', cfg.tax.confirmed], ['Add your address and GSTIN', !!cfg.brand.address && !!cfg.brand.gstin], ['Add where we should reach you', !!(cfg.owner.whatsapp || cfg.owner.telegram_chat || cfg.owner.email)],
    ['Connect WhatsApp, Telegram or email', Object.values(s.channels).some(Boolean)], ['Add your team', s.staff.some((x) => x.role === 'staff')]] as [string, boolean][] : []
  const pending = steps.filter(([, d]) => !d)
  const review = (i: Incident, status: string) => run(() => api(`/api/incidents/${i.id}/review`, { status }), status === 'confirmed' ? 'Marked as a real problem' : 'Dismissed as a false alarm')
  const open = r.incidents.filter((i) => i.source !== 'sample').slice(0, 12)
  return (
    <div className="stack">
      {pending.length > 0 && pub!.onboarding_done && <section className="card"><div className="row between"><h3>Finish setting up</h3><span className="chip info">{steps.length - pending.length} of {steps.length} done</span></div>
        <div className="meter"><i style={{ width: `${((steps.length - pending.length) / steps.length) * 100}%` }} /></div>
        <div className="setup">{steps.map(([text, done]) => <div key={text} className={`step${done ? ' done' : ''}`}><span className="mark">{done ? '✓' : ''}</span><span>{text}</span></div>)}</div>
        <div className="row"><button className="btn primary sm" onClick={() => go('/owner#settings')}>Open settings</button></div></section>}
      <Verdict rep={rep} />
      <section className="card"><h3>Today in numbers</h3>
        <div className="stats"><div className="stat"><b className="num">{rupees(rep?.sales.sales ?? 0)}</b><span>Sales{rep?.sales_change != null && <em className={rep.sales_change >= 0 ? 'up' : 'down'}> {rep.sales_change >= 0 ? '▲' : '▼'} {Math.abs(rep.sales_change)}% vs yesterday</em>}</span></div>
          <div className="stat"><b className="num">{rep?.sales.bills ?? 0}</b><span>Bills</span></div><div className="stat"><b className="num">{rupees(rep?.sales.avg ?? 0)}</b><span>Average bill</span></div>
          <div className="stat"><b className="num">{rep?.sales.voids ?? 0}</b><span>Voids{rep && rep.sales.void_amount > 0 && ` (${rupees(rep.sales.void_amount)})`}</span></div></div>
        {rep && rep.sales.top.length > 0 && <p className="mute">Best sellers: {rep.sales.top.map((x) => `${x.name} (${x.count})`).join(', ')}.</p>}</section>
      <div className="cols2">
        <section className="card"><h3>SOP checkpoints</h3><div className="bars">{r.checkpoints.map((c) => <Bar key={c.key} label={c.name} value={c.score} note={c.checks ? `${c.passes} of ${c.checks} checks passed · counts ${c.weight}%` : `counts ${c.weight}%`} />)}</div></section>
        <section className="card"><h3>Last 8 days</h3><div className="spark">{r.trend.map((d) => <div key={d.date}><span className="num">{d.score ?? ''}</span><div className="spark-bar"><i style={{ height: `${d.score ?? 0}%`, opacity: d.score === null ? 0.3 : 1 }} /></div><span>{d.label}</span></div>)}</div>
          {!r.trend.some((d) => d.score !== null && !d.sample) && <p className="mute">The chart fills in as days pass.</p>}</section></div>
      <Patterns />
      <section className="card"><div className="row between"><h3>Needs your eye</h3><span className="chip">{open.filter((i) => i.status === 'open').length} open</span></div>
        {!open.length ? <div className="empty"><b>Nothing to review</b>Alerts from the camera and counter land here.</div> : <div>{open.map((i) => (
          <div key={i.id}><Alerts list={[i]} empty="" />{i.status === 'open' ? <div className="row" style={{ margin: '-4px 0 10px 24px' }}><button className="btn sm" onClick={() => review(i, 'confirmed')}>Real problem</button><button className="btn ghost sm" onClick={() => review(i, 'dismissed')}>False alarm</button></div> : <p className="mute" style={{ margin: '-4px 0 10px 24px', fontSize: 13 }}>{i.status === 'confirmed' ? 'Marked as a real problem' : 'Dismissed. This no longer counts against the score.'}</p>}</div>))}</div>}</section>
      {!!t?.allergen_unverified && <div className="banner warn" style={{ borderRadius: 12 }}>{t.allergen_unverified} menu items have no allergen sign-off. <a href="#menu" onClick={(e) => { e.preventDefault(); [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')].find((b) => b.textContent === 'Menu')?.click() }}>Open Menu to check them</a>.</div>}
      {rep && (rep.cash.counted > 0 || rep.cash.missing) && <section className="card"><h3>Cash drawer</h3>
        {rep.cash.missing ? <div className="banner warn" style={{ borderRadius: 10 }}>Not counted at closing yet. Cash sales today: {rupees(rep.cash.cash_sales)}.</div>
          : rep.cash.off.length ? <div className="change" style={{ background: '#fff3d6' }}><span>Closing count did not match</span><b className="num">{rupees(Math.abs(rep.cash.off[0].diff))} {rep.cash.off[0].diff < 0 ? 'short' : 'over'}</b><small>Ask the closing staff to explain. Their note is in the alert.</small></div>
          : <div className="change"><span>Closing count</span><b className="num">Matches the bills</b></div>}</section>}
      {rep && rep.staff.length > 0 && <section className="card"><h3>Team today</h3><table className="table"><thead><tr><th>Name</th><th className="r">Bills</th><th className="r">Sales</th><th className="r">Script</th><th className="r">Alerts</th></tr></thead>
        <tbody>{rep.staff.map((x) => <tr key={x.id}><td><span className="row" style={{ gap: 8 }}><span className="avatar">{initials(x.name)}</span>{x.name}</span></td><td className="r num">{x.bills}</td><td className="r num">{rupees(x.sales)}</td><td className="r num">{x.script === null ? '–' : `${x.script}%`}</td><td className="r num">{x.incidents}</td></tr>)}</tbody></table></section>}
      <section className="card"><div className="row between"><h3>Your summary</h3><button className="btn sm" onClick={() => run(() => api('/api/owner/send-summary', {}), 'Summary is on its way')}>Send to my phone now</button></div>
        <pre style={{ margin: 0, whiteSpace: 'pre-wrap', font: '14px/1.55 var(--ui)', background: 'var(--bg)', padding: 14, borderRadius: 12 }}>{t?.text ?? '…'}</pre></section>
    </div>
  )
}

type Bill = { id: number; ts: number; bill_no: string; label: string; total: number; payment: string; status: string; phone: string | null; void_reason: string | null; staff: string | null }
function Bills() {
  const { toast } = useLive(), { run } = useAction(toast)
  const [d, setD] = useState(new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)), [rows, setRows] = useState<Bill[]>([])
  const [voiding, setVoiding] = useState<Bill | null>(null), [reason, setReason] = useState('')
  const load = useCallback(() => { api('/api/bills?day=' + d).then((r) => setRows(r.bills)).catch(() => {}) }, [d])
  useEffect(load, [load])
  useEvents((e) => { if (e.type === 'bill') load() })
  const paid = rows.filter((r) => r.status === 'paid')
  return (
    <section className="card"><div className="row between"><div className="row"><h3>Bills</h3><input type="date" value={d} onChange={(e) => setD(e.target.value)} style={{ width: 'auto' }} /></div>
      <a className="btn sm" href={`/api/bills.csv?start=${d}&end=${d}`}>Download for your accountant</a></div>
      <p className="sub">{paid.length} bills, {rupees(paid.reduce((s, b) => s + b.total, 0))}</p>
      {!rows.length ? <div className="empty"><b>No bills on {day(new Date(d).getTime() / 1000)}</b></div> : <table className="table"><thead><tr><th>Bill</th><th>Time</th><th>Items</th><th>Staff</th><th>Paid by</th><th className="r">Total</th><th /></tr></thead>
        <tbody>{rows.map((b) => <tr key={b.id} style={b.status === 'void' ? { opacity: .55 } : undefined}><td className="num">{b.bill_no}</td><td className="num">{new Date(b.ts * 1000).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</td><td>{b.label}{b.void_reason && <div className="mute" style={{ fontSize: 12 }}>Void: {b.void_reason}</div>}</td><td>{b.staff ?? '–'}</td><td>{b.payment.toUpperCase()}</td>
          <td className="r num">{b.status === 'void' ? <span className="chip bad">Void</span> : rupees(b.total)}</td><td className="r"><span className="row end" style={{ flexWrap: 'nowrap' }}><button className="btn ghost sm" onClick={() => window.open(`/api/bills/${b.id}/receipt?print=true`, '_blank', 'width=420,height=640')}>Print</button>{b.status === 'paid' && <button className="btn ghost sm danger" onClick={() => { setVoiding(b); setReason('') }}>Void</button>}</span></td></tr>)}</tbody></table>}
      <Modal open={!!voiding} onClose={() => setVoiding(null)}><h3>Void {voiding?.bill_no}?</h3><p className="mute">This cannot be undone. The bill stays on record, marked void, and you will see it in your reports.</p>
        <Field label="Reason"><input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus placeholder="e.g. Wrong flavour rung up" /></Field>
        <div className="row end"><button className="btn" onClick={() => setVoiding(null)}>Keep the bill</button><button className="btn primary" disabled={reason.trim().length < 3} onClick={() => run(async () => { await api(`/api/bills/${voiding!.id}/void`, { reason }); setVoiding(null); load() }, 'Bill voided')}>Void bill</button></div></Modal></section>
  )
}

type Member = { id: number; name: string; role: string }
function Team() {
  const { toast, pub } = useLive(), { busy, run } = useAction(toast)
  const [list, setList] = useState<Member[]>([]), [f, setF] = useState({ name: '', pin: '', role: 'staff' }), [reset, setReset] = useState<Member | null>(null), [pin, setPin] = useState('')
  const load = () => api('/api/team').then(setList).catch(() => {})
  useEffect(() => { load() }, [])
  return (
    <div className="split"><section className="card"><h3>Your team</h3>
      <table className="table"><tbody>{list.map((m) => <tr key={m.id}><td><span className="row" style={{ gap: 10 }}><span className="avatar">{initials(m.name)}</span><b>{m.name}</b></span></td><td>{m.role === 'owner' ? <span className="chip info">Owner</span> : 'Staff'}</td>
        <td className="r"><span className="row end" style={{ flexWrap: 'nowrap' }}><button className="btn sm" onClick={() => { setReset(m); setPin('') }}>New PIN</button>{m.id !== pub!.user!.id && <button className="btn sm danger" onClick={() => confirm(`Remove ${m.name}? They will be signed out.`) && run(async () => { await api(`/api/team/${m.id}`, undefined, 'DELETE'); load() }, 'Removed')}>Remove</button>}</span></td></tr>)}</tbody></table></section>
      <section className="card"><h3>Add someone</h3>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/api/team', f); setF({ name: '', pin: '', role: 'staff' }); load() }, 'Added') }}>
          <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={40} /></Field>
          <Field label="PIN" hint="4 to 8 digits. They use it to sign in at the counter."><input value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value })} required pattern="\d{4,8}" inputMode="numeric" type="password" autoComplete="new-password" /></Field>
          <Field label="Role"><select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="staff">Staff: counter and floor</option><option value="owner">Owner: everything, including settings</option></select></Field>
          <button className="btn primary" disabled={busy}>Add to team</button></form></section>
      <Modal open={!!reset} onClose={() => setReset(null)}><h3>New PIN for {reset?.name}</h3><Field label="PIN"><input value={pin} onChange={(e) => setPin(e.target.value)} pattern="\d{4,8}" inputMode="numeric" type="password" autoFocus /></Field>
        <div className="row end"><button className="btn" onClick={() => setReset(null)}>Cancel</button><button className="btn primary" disabled={!/^\d{4,8}$/.test(pin)} onClick={() => run(async () => { await api(`/api/team/${reset!.id}/pin`, { pin }); setReset(null) }, 'PIN changed')}>Save PIN</button></div></Modal></div>
  )
}

export default function Owner() {
  const { path, go, pub } = useLive()
  const [tab, setTab] = useState(location.hash === '#settings' ? 'settings' : 'today'), [cfg, setCfg] = useState<Cfg | null>(null)
  const loadCfg = useCallback(() => { api<Cfg>('/api/settings').then(setCfg).catch(() => {}) }, [])
  useEffect(loadCfg, [loadCfg])
  useEffect(() => { const h = () => location.hash === '#settings' && setTab('settings'); addEventListener('hashchange', h); return () => removeEventListener('hashchange', h) }, [])
  void path; void go
  return (
    <main className="page">
      <div role="tablist" className="tabs">{[['today', 'Today'], ['bills', 'Bills'], ['team', 'Team'], ['menu', 'Menu'], ['settings', 'Settings']].map(([k, t]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{t}</button>)}</div>
      {!pub!.onboarding_done && cfg && tab === 'today' && <Wizard cfg={cfg} onDone={loadCfg} />}
      {tab === 'today' && <Today cfg={cfg} />}{tab === 'bills' && <Bills />}{tab === 'team' && <Team />}
      {tab === 'menu' && <Suspense fallback={<div className="card empty">Loading menu…</div>}><MenuEditor /></Suspense>}
      {tab === 'settings' && <Suspense fallback={<div className="card empty">Loading settings…</div>}><Settings onChange={loadCfg} /></Suspense>}
    </main>
  )
}
