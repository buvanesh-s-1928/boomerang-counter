import { useEffect, useState, type ReactNode } from 'react'
import { api, isoDay, rupees, weigh } from './api'
import { Scoop } from './ui'

type Day = { day: string; total: number; bills: number; grams: number; hours: number[]; by: Record<'cash' | 'upi' | 'demo', number>; top: { id: string; name: string; color: string; grams: number }[]; moments: number; sample: boolean }
const hour = (h: number) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`

type Month = { days: { day: string; total: number }[]; total: number; bills: number; grams: number; sample: boolean; says: { flavour: string | null; text: string }[]; top: Day['top']; ending: { id: string; name: string; color: string; left: number; days: number }[] }
const nice = (d: string) => new Date(d + 'T12:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

export default function Today({ go }: { go: (p: string) => void }) {
  const [long, setLong] = useState(false)
  const pick = <span className="switch"><button aria-pressed={!long} onClick={() => setLong(false)}>Day</button><button aria-pressed={long} onClick={() => setLong(true)}>30 days</button></span>
  return long ? <Thirty pick={pick} /> : <OneDay go={go} pick={pick} />
}

function Thirty({ pick }: { pick: ReactNode }) {
  const [m, setM] = useState<Month | null>(null), [at, setAt] = useState<number | null>(null)
  useEffect(() => { api<Month>('month').then(setM).catch(() => {}) }, [])
  if (!m) return null
  const peak = Math.max(1, ...m.days.map((d) => d.total)), best = m.days.findIndex((d) => d.total === peak), on = at ?? best, most = m.top[0]?.grams ?? 1
  return (
    <main className="page month">
      <div className="wide row">{pick}{m.sample && <span className="sample">Sample data, not real sales</span>}</div>
      <section><p className="huge">{rupees(m.total)}</p><p className="lead">{m.bills ? `${weigh(m.grams)} of ice cream on ${m.bills.toLocaleString('en-IN')} bills in 30 days.` : 'No sales in the last 30 days. To see how this looks when the shop is busy, add the sample month in Settings.'}</p></section>
      <section>{m.says.length > 0 && <ul className="says">{m.says.map((s) => { const f = m.top.find((x) => x.id === s.flavour); return <li key={s.text}>{s.flavour && <Scoop f={f ?? { id: s.flavour, color: '#EEEEEE' }} />}<span>{s.text}</span></li> })}</ul>}</section>
      {m.bills > 0 && <section className="wide"><h2>Sales each day</h2>
        <div className="trend" role="img" aria-label={`Sales for 30 days. The best day was ${nice(m.days[best].day)} with ${rupees(peak)}.`} onPointerLeave={() => setAt(null)}>
          {m.days.map((d, i) => <div key={d.day} onPointerEnter={() => setAt(i)} style={{ '--h': `${d.total / peak * 100}%` } as React.CSSProperties}>{i === on && d.total > 0 && <b>{nice(d.day)}, {rupees(d.total)}</b>}<i style={{ height: `${d.total / peak * 100}%`, animationDelay: `${i * 14}ms` }} data-dim={(at !== null && at !== i) || undefined} />{i % 7 === 0 && i < 28 && <span>{nice(d.day)}</span>}</div>)}
        </div>
        <table className="sr"><caption>Sales each day</caption><tbody>{m.days.map((d) => <tr key={d.day}><th>{nice(d.day)}</th><td>{rupees(d.total)}</td></tr>)}</tbody></table></section>}
      {m.top.length > 0 && <section><h2>What people chose</h2><ul className="top">{m.top.map((f) => <li key={f.id}><Scoop f={f} /><span>{f.name}</span><i style={{ width: `${Math.max(6, f.grams / most * 100)}%`, background: f.color }} /><b>{weigh(f.grams)}</b></li>)}</ul></section>}
      {m.bills > 0 && <section><h2>Running out soon</h2>{m.ending.length ? <ul className="top">{m.ending.map((f) => <li key={f.id} className="end"><Scoop f={f} /><span>{f.name}</span><span>{f.days < 1 ? 'Gone before tomorrow night' : `About ${Math.round(f.days)} ${Math.round(f.days) === 1 ? 'day' : 'days'} left`}</span><b>{weigh(f.left)}</b></li>)}</ul> : <p className="hint">Nothing among the tubs you have counted. Count a tub by tapping it on the Flavours page.</p>}</section>}
    </main>
  )
}

function OneDay({ go, pick }: { go: (p: string) => void; pick: ReactNode }) {
  const [day, setDay] = useState(isoDay()), [d, setD] = useState<Day | null>(null), [at, setAt] = useState<number | null>(null)
  useEffect(() => { const load = () => { api<Day>(`day?day=${day}`).then(setD).catch(() => {}) }; load(); const t = setInterval(load, 10_000); return () => clearInterval(t) }, [day])
  if (!d) return null
  const busy = d.hours.map((v, h) => (v ? h : -1)).filter((h) => h >= 0)
  const a = Math.min(10, ...busy), z = Math.max(22, ...busy), shown = d.hours.slice(a, z + 1), peak = Math.max(...shown, 1), best = shown.indexOf(peak) + a
  const most = d.top[0]?.grams ?? 1, today = day === isoDay()
  return (
    <main className="page today">
      <section>
        <div className="row">{pick}<input type="date" aria-label="Day" value={day} max={isoDay()} onChange={(e) => e.target.value && setDay(e.target.value)} />{d.sample && <span className="sample">Sample data</span>}</div>
        <p className="huge">{rupees(d.total)}</p>
        <p className="lead">{d.bills ? <>{today ? 'So far today, ' : ''}{weigh(d.grams)} of ice cream on {d.bills} {d.bills === 1 ? 'bill' : 'bills'}.</> : 'No sales yet. They show up here as soon as the first bill is made.'}</p>
        {d.bills > 0 && <dl>{([['Cash', d.by.cash], ['UPI', d.by.upi], ['Demo QR, no money taken', d.by.demo]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{rupees(v)}</dd></div>)}</dl>}
        {d.bills > 0 && <a className="button" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`Boomerang, ${nice(d.day)}${d.sample ? ' (sample data)' : ''}\nSales ${rupees(d.total)} on ${d.bills} bills\n${weigh(d.grams)} of ice cream${d.top[0] ? `\nBest seller: ${d.top[0].name}` : ''}`)}`}>Send this day on WhatsApp</a>}
        {d.moments > 0 && <button onClick={() => go('/camera')}>{d.moments === 1 ? 'The camera noticed something' : `The camera noticed ${d.moments} things`}</button>}
      </section>
      <section>
        <h2>Sales by hour</h2>
        <div className="hours" role="img" aria-label={busy.length ? `Sales by hour. Busiest at ${hour(best)} with ${rupees(peak)}.` : 'No sales yet'} onPointerLeave={() => setAt(null)}>
          {shown.map((v, i) => { const h = i + a; return (
            <div key={h} onPointerEnter={() => setAt(h)} onClick={() => setAt(h)}>
              {v > 0 && (at === null ? h === best : at === h) && <b>{rupees(v)}</b>}
              <i style={{ height: `${(v / peak) * 100}%` }} data-dim={(at !== null && at !== h) || undefined} />
              <span>{(h - a) % 3 === 0 ? hour(h) : ''}</span>
            </div>) })}
        </div>
        {busy.length > 0 && <table className="sr"><caption>Sales by hour</caption><tbody>{shown.map((v, i) => <tr key={i}><th>{hour(i + a)}</th><td>{rupees(v)}</td></tr>)}</tbody></table>}
        {d.top.length > 0 && <><h2>What people chose</h2>
          <ul className="top">{d.top.map((f) => <li key={f.id}><Scoop f={f} /><span>{f.name}</span><i style={{ width: `${Math.max(6, (f.grams / most) * 100)}%`, background: f.color }} /><b>{weigh(f.grams)}</b></li>)}</ul></>}
      </section>
    </main>
  )
}
