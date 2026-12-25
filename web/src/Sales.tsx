import { MessageCircle, TrendingUp, Video } from 'lucide-react'
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { api, isoDay, rupees, weigh } from './api'
import { inkOn, lookOf } from './film/looks'
import { Badge, Btn, Chart, cupOf, Empty, Panel, Rank, Scoop, Seg } from './ui'

type Top = { id: string; name: string; color: string; grams: number }[]
type Day = { day: string; total: number; bills: number; grams: number; hours: number[]; by: Record<'cash' | 'upi' | 'demo', number>; top: Top; moments: number; sample: boolean }
type Month = { days: { day: string; total: number }[]; total: number; bills: number; grams: number; sample: boolean; says: { flavour: string | null; text: string }[]; top: Top; ending: { id: string; name: string; color: string; left: number; days: number }[] }
const hour = (h: number) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`, nice = (d: string) => new Date(d + 'T12:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
const chosen = (top: Top) => top.map((f) => ({ ...f, share: f.grams / top[0].grams, value: weigh(f.grams) }))
const money = (n: number) => rupees(Math.round(n))

export default function Sales({ go }: { go: (p: string) => void }) {
  const [span, setSpan] = useState<'day' | 'month'>('day')
  const pick = <Seg label="How long" value={span} onChange={setSpan} options={[['day', 'Day'], ['month', '30 days']]} />
  return span === 'month' ? <Thirty pick={pick} /> : <OneDay go={go} pick={pick} />
}

/** The best seller sets the colour of the day. */
function Total({ total, bills, grams, top, than }: { total: number; bills: number; grams: number; top: Top; than?: number | null }) {
  const star = top[0], set = lookOf(star).set
  return (
    <section className="hero" style={{ '--set': set, '--ink': inkOn(set) } as CSSProperties}>
      <div><h2>Total sales</h2><p className="fig">{rupees(total)}</p>{than != null && than !== total && <p className="than">{rupees(Math.abs(total - than))} {total > than ? 'more' : 'less'} than the day before</p>}
        <dl className="stats"><div className="stat"><dt>Bills</dt><dd>{bills.toLocaleString('en-IN')}</dd></div><div className="stat"><dt>Ice cream</dt><dd>{weigh(grams)}</dd></div><div className="stat"><dt>Average bill</dt><dd>{money(total / bills)}</dd></div><div className="stat"><dt>Best seller</dt><dd>{star.name}</dd></div></dl></div>
      <div className="podium" aria-hidden>{top.slice(0, 3).map((f) => <img key={f.id} src={cupOf(f.id)} alt="" />)}</div>
    </section>
  )
}

function Thirty({ pick }: { pick: ReactNode }) {
  const [m, setM] = useState<Month | null>(null)
  useEffect(() => { api<Month>('month').then(setM).catch(() => {}) }, [])
  if (!m) return null
  const peak = Math.max(...m.days.map((d) => d.total)), best = m.days.find((d) => d.total === peak)!
  return (
    <main className="page">
      <header><div><h1>Sales</h1><p>The last 30 days.</p></div><div className="row">{m.sample && <Badge tone="warn">Sample data, not real sales</Badge>}{pick}</div></header>
      {!m.bills ? <Panel><Empty pic="mango" title="No sales in the last 30 days">To see how this looks when the shop is busy, add the sample month in Settings.</Empty></Panel> : <>
        <Total {...m} />
        <Panel title="Sales each day"><Chart format={money} label={`Sales for 30 days. The best day was ${nice(best.day)} with ${rupees(peak)}.`} bars={m.days.map((d, i) => ({ key: d.day, name: nice(d.day), value: d.total, axis: i % 7 === 0 ? nice(d.day) : undefined }))} /></Panel>
        <div className="cols"><Panel title="What people chose"><Rank of={chosen(m.top)} /></Panel>
          <div className="stack">
            {m.says.length > 0 && <Panel title="Worth knowing"><ul className="tips">{m.says.map((s) => <li key={s.text}>{s.flavour ? <Scoop f={m.top.find((x) => x.id === s.flavour) ?? { id: s.flavour, color: '#EEEEEE' }} /> : <span className="mark-i"><TrendingUp size={22} /></span>}<span>{s.text}</span></li>)}</ul></Panel>}
            <Panel title="Running out soon">{m.ending.length ? <ul className="rank">{m.ending.map((f) => <li key={f.id}><Scoop f={f} /><div className="line"><span>{f.name}<small>{f.days < 1 ? 'Gone before tomorrow night' : `About ${Math.round(f.days)} ${Math.round(f.days) === 1 ? 'day' : 'days'} left`}</small></span></div><b>{weigh(f.left)}</b></li>)}</ul> : <p className="muted">Nothing among the tubs you have counted. Count a tub by tapping it on the Flavours page.</p>}</Panel>
          </div></div>
      </>}
    </main>
  )
}

function OneDay({ go, pick }: { go: (p: string) => void; pick: ReactNode }) {
  const [day, setDay] = useState(isoDay()), [d, setD] = useState<Day | null>(null), [was, setWas] = useState<Day | null>(null)
  useEffect(() => { setWas(null); const b = new Date(day + 'T12:00'); b.setDate(b.getDate() - 1); api<Day>(`day?day=${isoDay(b)}`).then(setWas).catch(() => {}) }, [day])
  useEffect(() => { const load = () => { api<Day>(`day?day=${day}`).then(setD).catch(() => {}) }; load(); const t = setInterval(load, 10_000); return () => clearInterval(t) }, [day])
  if (!d) return null
  const busy = d.hours.map((v, h) => (v ? h : -1)).filter((h) => h >= 0), a = Math.min(10, ...busy), z = Math.max(22, ...busy), shown = d.hours.slice(a, z + 1), peak = Math.max(...shown), best = shown.indexOf(peak) + a
  const today = day === isoDay(), text = `Boomerang, ${nice(d.day)}${d.sample ? ' (sample data)' : ''}\nSales ${rupees(d.total)} on ${d.bills} bills\n${weigh(d.grams)} of ice cream${d.top[0] ? `\nBest seller: ${d.top[0].name}` : ''}`
  return (
    <main className="page">
      <header><div><h1>Sales</h1><p>{today ? 'Today so far.' : nice(d.day)}</p></div><div className="row">{d.sample && <Badge tone="warn">Sample data</Badge>}{pick}<input className="input" type="date" aria-label="Day" value={day} max={isoDay()} onChange={(e) => e.target.value && setDay(e.target.value)} />{d.bills > 0 && <a className="btn" data-kind="outline" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(text)}`}><MessageCircle size={20} />Send on WhatsApp</a>}</div></header>
      {!d.bills ? <Panel><Empty pic="mango" title={today ? 'No sales yet today' : 'No sales on this day'} action={today && <Btn kind="primary" onClick={() => go('/')}>Make the first sale</Btn>}>{today ? 'The total, the busy hours and the favourites show up here with the first bill.' : 'Pick another day, or look at the last 30 days.'}</Empty></Panel> : <>
        <Total {...d} than={was && was.bills > 0 && was.sample === d.sample ? was.total : null} />
        <Panel title="Sales by hour"><Chart format={money} label={`Sales by hour. Busiest at ${hour(best)} with ${rupees(peak)}.`} bars={shown.map((v, i) => ({ key: i, name: hour(i + a), value: v, axis: i % 3 === 0 ? hour(i + a) : undefined }))} /></Panel>
        <div className="cols"><Panel title="What people chose"><Rank of={chosen(d.top)} /></Panel>
          <div className="stack">
            <Panel title="How they paid"><ul className="paid">{([['Cash', d.by.cash], ['UPI', d.by.upi], ['Demo QR, no money taken', d.by.demo]] as const).filter(([, v]) => v).map(([k, v]) => <li key={k}><span>{k}</span><b>{rupees(v)}</b><i style={{ '--w': `${v / d.total * 100}%` } as CSSProperties} /></li>)}</ul></Panel>
            <Panel title="The busiest hour"><p className="busy"><b className="fig fig-l">{hour(best)}</b><span className="muted">{Math.round(peak / d.total * 100)}% of the day’s sales came in this hour, {rupees(peak)} in all.</span></p></Panel>
            {d.moments > 0 && <Panel title="From the team camera"><div className="row">{ <Btn kind="outline" onClick={() => go('/team')}><Video size={20} />{d.moments === 1 ? 'Camera noticed 1 thing' : `Camera noticed ${d.moments} things`}</Btn>}</div></Panel>}
          </div></div>
      </>}
    </main>
  )
}
