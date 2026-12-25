import { Video } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, clock, isoDay, rupees } from './api'
import { Btn, Dialog, Empty, Panel, Problem } from './ui'
import { useWatch, type Now } from './watch'

type Moment = { id: number; ts: number; kind: 'phone' | 'empty'; photo: number; staff: string | null }
type Slot = { ts: number; here: number; phone: number; away: number }
type Person = { id: number; name: string; here: number; phone: number; away: number; bills: number; total: number }
type Day = { from: number; slots: Slot[]; people: Person[]; moments: Moment[] }
const SAY = { phone: 'Phone in hand', empty: 'Nobody at the counter' }, NOW: Record<Now['is'], string> = { here: 'At the counter', phone: 'On the phone', away: 'Nobody at the counter' }
const long = (s: number) => (s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min`)

/** How long it has been, counted here so the rest of the page stays still. */
function Since({ at }: { at: number }) {
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t) }, [])
  return <>{long(Math.max(0, (Date.now() - at) / 1000))}</>
}

export default function Team() {
  const w = useWatch(), video = useRef<HTMLVideoElement>(null)
  const [day, setDay] = useState(isoDay()), [d, setD] = useState<Day | null>(null), [open, setOpen] = useState<Moment | null>(null)
  const load = () => api<Day>(`team?day=${day}`).then(setD).catch(() => {})
  useEffect(() => { load().then(() => api('moments/seen', {})).catch(() => {}); const t = setInterval(load, 5000); return () => clearInterval(t) }, [day])
  useEffect(() => { if (video.current) video.current.srcObject = w.stream }, [w.stream])

  // the ribbon covers the hours that were watched, never less than eight
  const hr = (ts: number) => (ts - (d?.from ?? 0)) / 3600, seen = d?.slots ?? []
  const a = seen.length ? Math.floor(Math.min(hr(seen[0].ts), 24 - 8)) : 10, z = seen.length ? Math.min(24, Math.max(a + 8, Math.ceil(hr(seen.at(-1)!.ts + 300)))) : 22
  const at = (ts: number) => (hr(ts) - a) / (z - a) * 100, step = z - a > 12 ? 3 : 2
  const all = seen.reduce((s, x) => ({ here: s.here + x.here, phone: s.phone + x.phone, away: s.away + x.away }), { here: 0, phone: 0, away: 0 }), total = all.here + all.phone + all.away
  const hours = Array.from({ length: Math.floor((z - a) / step) + 1 }, (_, i) => a + i * step)
  return (
    <main className="page">
      <header><div><h1>Team</h1><p>{total > 0 ? `Someone was at the counter for ${Math.round((all.here + all.phone) / total * 100)}% of the ${long(total)} the camera was on.` : `Nothing watched ${day === isoDay() ? 'yet today' : 'on this day'}.`}</p></div>
        <input className="input" type="date" aria-label="Day" value={day} max={isoDay()} onChange={(e) => e.target.value && setDay(e.target.value)} /></header>
      <div className="cols team">
        <div className="stack">
        <Panel title="Live camera" side={w.on && <Btn size="s" onClick={w.stop}>Stop</Btn>}><div className="stack">
          <div className="view" data-on={w.on || undefined}>
            <video ref={video} autoPlay muted playsInline />
            {w.boxes.map((b, i) => <i key={i} data-what={b.what} style={{ right: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}><span>{b.what === 'phone' ? 'Phone' : 'Person'}</span></i>)}
            {!w.on && <div className="off"><Video size={40} strokeWidth={1.5} /><p>{w.starting ? 'Starting the camera' : 'The team camera is off'}</p>{!w.starting && <Btn kind="primary" onClick={() => w.start()}>Start this laptop’s camera</Btn>}</div>}
            {w.on && w.now && <p className="badge now" data-is={w.now.is}><b>{NOW[w.now.is]}</b> <Since at={w.now.since} /></p>}
          </div>
          <Problem>{w.error}</Problem>
          {w.on && w.cameras.length > 1 && <label className="field"><span>Camera</span><select className="input" value={w.camera} onChange={(e) => w.start(e.target.value)}>{w.cameras.map((c, i) => <option key={c.deviceId} value={c.deviceId}>{c.label || `Camera ${i + 1}`}</option>)}</select></label>}
          <p className="muted small">It sees people and phones, not faces, so time counts for whoever is signed in. Video never leaves this laptop. Photos are deleted after seven days. Tell your team it is on.</p>
        </div></Panel>
        </div>
        <div className="stack">
          <Panel title="The day at the counter">{total > 0 && 
            <div className="ribbon" role="img" aria-label={`At the counter ${long(all.here)}, on the phone ${long(all.phone)}, nobody there ${long(all.away)}`}>
              {seen.map((s) => { const n = s.here + s.phone + s.away || 1; return <div key={s.ts} style={{ left: `${at(s.ts)}%`, width: `${300 / 36 / (z - a)}%` }}><i data-is="away" style={{ flexGrow: s.away / n }} /><i data-is="phone" style={{ flexGrow: s.phone / n }} /><i data-is="here" style={{ flexGrow: s.here / n }} /></div> })}
              {hours.map((h) => <span key={h} data-end={h === z || undefined} style={{ left: `${(h - a) / (z - a) * 100}%` }}>{h % 12 || 12} {h % 24 < 12 ? 'am' : 'pm'}</span>)}
            </div>}
            <ul className="key"><li data-is="here">At the counter<b>{long(all.here)}</b></li><li data-is="phone">On the phone<b>{long(all.phone)}</b></li><li data-is="away">Nobody there<b>{long(all.away)}</b></li></ul>
          </Panel>
          {!!d?.people.length && <Panel title="Each person"><table className="table"><thead><tr><th>Signed in</th><th>Here</th><th>Phone</th><th>Bills</th><th>Sales</th></tr></thead>
            <tbody>{d.people.map((p) => <tr key={p.id}><th>{p.name}</th><td>{long(p.here)}</td><td>{long(p.phone)}</td><td>{p.bills}</td><td>{rupees(p.total)}</td></tr>)}</tbody></table></Panel>}
          <Panel title="Worth a look">{d?.moments.length ? <div className="moments">{d.moments.map((m) => <button key={m.id} onClick={() => setOpen(m)}>{!!m.photo && <img src={`/api/moments/${m.id}.jpg`} alt="" loading="lazy" />}<span>{SAY[m.kind]}<small>{clock(m.ts)}{m.staff && `, ${m.staff}`}</small></span></button>)}</div>
            : <Empty title="Nothing saved">A photo is saved here when a phone stays in hand for three seconds, or the counter is empty for too long.</Empty>}</Panel>
        </div>
      </div>
      {open && <Dialog wide title={`${SAY[open.kind]}, ${clock(open.ts)}`} onClose={() => setOpen(null)}>
        {!!open.photo && <img className="photo" src={`/api/moments/${open.id}.jpg`} alt={SAY[open.kind]} />}
        <Btn kind="danger" onClick={() => api(`moments/${open.id}`, {}, 'DELETE').then(() => { setOpen(null); load() })}>Delete this photo</Btn>
      </Dialog>}
    </main>
  )
}
