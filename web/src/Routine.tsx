import { useEffect, useState } from 'react'
import { api, clock } from './api'
import { Problem, useAct } from './ui'

type Item = { id: string; text: string; done: { ts: number; staff: string | null } | null }
type All = { lists: { opening: Item[]; closing: Item[] }; temps: { ts: number; celsius: number; staff: string | null }[] }
/** Ice cream softens above this. */
const WARM = -15
const deg = (c: number) => `${c < 0 ? '−' : ''}${Math.abs(c)} °C`

export default function Routine() {
  const [r, setR] = useState<All | null>(null), [t, setT] = useState('18'), { busy, error, act } = useAct()
  useEffect(() => { api<All>('routine').then(setR).catch(() => {}) }, [])
  if (!r) return null
  const tick = (i: Item) => act(() => api<All>('routine', { item: i.id, done: !i.done }).then(setR))
  const List = ({ name, of }: { name: string; of: Item[] }) => { const n = of.filter((i) => i.done).length; return (
    <section><h1>{name}</h1><p className="hint">{n === of.length ? 'All done' : `${n} of ${of.length} done`}</p>
      {of.map((i) => <button key={i.id} className="todo" aria-pressed={!!i.done} onClick={() => tick(i)}><i><svg width="18" height="14" viewBox="0 0 18 14" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m2 7 5 5L16 2" /></svg></i><span>{i.text}{i.done && <small>{clock(i.done.ts)}{i.done.staff && `, ${i.done.staff}`}</small>}</span></button>)}
    </section>) }
  const last = r.temps[0]
  return (
    <main className="page routine">
      <List name="Opening" of={r.lists.opening} />
      <List name="Closing" of={r.lists.closing} />
      <section>
        <h1>Freezer</h1>
        {last ? <><p className="temp" data-warm={last.celsius > WARM || undefined}>{deg(last.celsius)}</p><p className="hint">{last.celsius > WARM ? 'Too warm. Check the door and the plug now.' : 'Cold enough.'}</p></> : <p className="hint">Write down the freezer’s temperature two or three times a day.</p>}
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (t !== '') act(() => api<All>('temps', { celsius: -Number(t) }).then(setR)) }}><label className="inline">Minus<input type="number" min={-20} max={40} step=".5" required value={t} onChange={(e) => setT(e.target.value)} style={{ width: 96 }} />°C</label><button className="main" disabled={busy}>Save</button></form>
        <Problem>{error}</Problem>
        <ul className="temps">{r.temps.slice(1, 9).map((x) => <li key={x.ts} data-warm={x.celsius > WARM || undefined}><span>{new Date(x.ts * 1000).toLocaleDateString('en-IN', { weekday: 'short' })} {clock(x.ts)}</span><span>{deg(x.celsius)}</span></li>)}</ul>
      </section>
    </main>
  )
}
