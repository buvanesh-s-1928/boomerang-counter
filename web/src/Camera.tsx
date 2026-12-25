import { useEffect, useRef, useState } from 'react'
import { api, clock } from './api'
import { Dialog, Problem } from './ui'
import { useWatch } from './watch'

type Moment = { id: number; ts: number; kind: 'phone' | 'empty'; seen: number; photo: number; staff: string | null }
const SAY = { phone: 'Phone in hand', empty: 'Nobody at the counter' }

export default function Camera() {
  const w = useWatch(), video = useRef<HTMLVideoElement>(null)
  const [list, setList] = useState<Moment[] | null>(null), [open, setOpen] = useState<Moment | null>(null)
  const load = () => api<Moment[]>('moments').then(setList).catch(() => {})
  useEffect(() => { load().then(() => api('moments/seen', {})).catch(() => {}); const t = setInterval(load, 5000); return () => clearInterval(t) }, [])
  useEffect(() => { if (video.current) video.current.srcObject = w.stream }, [w.stream])
  const day = (ts: number) => new Date(ts * 1000).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <main className="page camera">
      <section>
        <div className="view" data-on={w.on || undefined}>
          <video ref={video} autoPlay muted playsInline />
          {w.on ? w.boxes.map((b, i) => <i key={i} data-what={b.what} style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}>{b.what === 'phone' && <span>Phone</span>}</i>)
            : <p>{w.starting ? 'Starting the camera' : 'The camera is off'}</p>}
        </div>
        <Problem>{w.error}</Problem>
        <div className="row">
          {w.on ? <button onClick={w.stop}>Stop the camera</button> : <button className="main" disabled={w.starting} onClick={() => w.start()}>Start the camera</button>}
          {w.cameras.length > 1 && <label className="inline">Camera<select value={w.camera} onChange={(e) => w.start(e.target.value)}>{w.cameras.map((c, i) => <option key={c.deviceId} value={c.deviceId}>{c.label || `Camera ${i + 1}`}</option>)}</select></label>}
        </div>
        <p className="hint">Watches the staff side of the counter on this computer. It saves a photo when a phone stays in someone’s hand for three seconds, or when nobody is there. Photos are deleted after seven days. Tell your team it is on.</p>
      </section>
      <section>
        <h1>What it noticed</h1>
        {list?.length === 0 && <p className="hint">Nothing yet.</p>}
        {list?.map((m, i) => (
          <div key={m.id}>
            {(!i || day(list[i - 1].ts) !== day(m.ts)) && <h2>{day(m.ts)}</h2>}
            <button className="moment" onClick={() => setOpen(m)}>{!!m.photo && <img src={`/api/moments/${m.id}.jpg`} alt="" loading="lazy" />}<span>{SAY[m.kind]}<small>{clock(m.ts)}{m.staff && `, ${m.staff} signed in`}</small></span></button>
          </div>
        ))}
      </section>
      {open && <Dialog wide title={`${SAY[open.kind]}, ${clock(open.ts)}`} onClose={() => setOpen(null)}>
        {!!open.photo && <img className="photo" src={`/api/moments/${open.id}.jpg`} alt={SAY[open.kind]} />}
        <button onClick={() => api(`moments/${open.id}`, {}, 'DELETE').then(() => { setOpen(null); load() })}>Delete this photo</button>
      </Dialog>}
    </main>
  )
}
