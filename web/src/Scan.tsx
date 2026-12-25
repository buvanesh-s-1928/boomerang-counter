import gsap from 'gsap'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type Flavour, type Menu } from './api'
import { Backdrop, lines, Wall } from './Customer'
import known from './eye/known.json'
import { decide, look, shut, SIDE, wake, type Look } from './eye/clip'
import { N, read, type Match, type Reading } from './eye/read'
import { inkOn, lookOf } from './film/looks'
import { Stage } from './film/stage'
import { hasPhoto, Mark, Scoop } from './ui'

/** Show it ice cream, and it works out the flavour. The film you see is the working: every step is drawn from what was really measured. */
/** Where the ice cream may be in an uploaded photo: size, across, down. */
const SQUARES: [number, number, number][] = [[.9, .5, .5], [.65, .5, .5], [.65, .3, .5], [.65, .7, .5], [.65, .5, .3], [.65, .5, .7], [.42, .5, .5], [.42, .3, .35], [.42, .7, .35], [.42, .3, .65], [.42, .7, .65], [.42, .5, .3], [.42, .5, .7]]

type Step = 'aim' | 'pieces' | 'colours' | 'compare' | 'found' | 'lost'
const FINE = 200, SNOW = '#E9EFF3'
const SAY: Partial<Record<Step, string>> = { pieces: 'Looking at what’s in it', colours: 'Sorting its colours' }
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export default function Scan({ menu, cup, onUse, onClose }: { menu: Menu; cup: number; onUse: (id: string) => void; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), root = useRef<HTMLDivElement>(null), video = useRef<HTMLVideoElement>(null), haze = useRef<HTMLVideoElement>(null), stage = useRef<Stage>(null), film = useRef<gsap.core.Timeline>(null), run = useRef(0), mind = useRef<Float32Array | null>(null)
  const [step, setStep] = useState<Step>('aim'), [cam, setCam] = useState<'asking' | 'on' | 'off'>('asking'), [why, setWhy] = useState(''), [photo, setPhoto] = useState('')
  const [got, setGot] = useState<Reading | null>(null), [order, setOrder] = useState<Match[]>([]), [left, setLeft] = useState(0), [pick, setPick] = useState(''), [note, setNote] = useState(''), [taught, setTaught] = useState<Look[]>([]), [all, setAll] = useState(false)
  const by = useMemo(() => new Map(menu.flavours.map((f) => [f.id, f])), [menu])
  const book = useMemo(() => [...(known as Look[]), ...taught].filter((k) => { const f = by.get(k.id); return f && !f.hidden }), [taught, by])

  useEffect(() => { wake(); api<Look[]>('eye').then(setTaught).catch(() => {}); const s = stage.current = new Stage(canvas.current!); return () => { run.current++; film.current?.kill(); s.dispose() } }, [])
  // the camera runs only while this screen is waiting for ice cream
  useEffect(() => {
    if (step !== 'aim') return
    let live = true, stream: MediaStream | undefined
    if (!navigator.mediaDevices) { setCam('off'); return }
    navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 960 }, facingMode: 'environment' } }).then((s) => {
      if (!live) return s.getTracks().forEach((t) => t.stop())
      stream = s; for (const v of [video.current, haze.current]) if (v) { v.srcObject = s; v.play().catch(() => {}) } setCam('on')
    }).catch((e) => { if (live) { setCam('off'); setWhy(e.name === 'NotAllowedError' ? 'The browser blocked the camera. Allow it in the address bar.' : 'No camera on this computer.') } })
    return () => { live = false; stream?.getTracks().forEach((t) => t.stop()) }
  }, [step])

  /** Cuts the middle square out of a picture, once for reading and once finer for the film. */
  const shoot = useCallback(async (src: CanvasImageSource, w: number, h: number, share: number, cx = .5, cy = .5) => {
    const me = ++run.current, cut = (n: number) => { const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true })!; c.width = c.height = n; const s = Math.min(w, h) * share; x.imageSmoothingQuality = 'high'; x.drawImage(src, Math.max(0, Math.min(w - s, w * cx - s / 2)), Math.max(0, Math.min(h - s, h * cy - s / 2)), s, s, 0, 0, n, n); return c }
    const small = cut(N), fine = cut(FINE), px = (c: HTMLCanvasElement) => c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    const r = read(px(small)), s = stage.current!
    setPhoto(cut(720).toDataURL('image/jpeg', .9)); setGot(r); mind.current = null; setNote(''); setAll(false); setStep('pieces')
    const [v] = await Promise.all([look(px(cut(SIDE))), s.ready]); if (run.current !== me) return
    const { order: m, strange } = decide(r.sig, v, book); mind.current = v; setOrder(m); setLeft(m.length)
    const dust = s.picture(px(fine), FINE, r, .62), fast = still() ? 0 : 1, wait = (n: number) => n * fast
    const t = film.current = gsap.timeline()
    t.fromTo('.lens', { scale: 1.06 }, { scale: 1, duration: wait(.7), ease: 'power3.out' }, 0)
      .fromTo('.spot', { opacity: 0, scale: 1.9, transformOrigin: '50% 50%' }, { opacity: 1, scale: 1, duration: wait(.45), ease: 'power3.out', stagger: wait(.07) }, .35 * fast)
      .add(() => setStep('colours'), wait(1.9)).to('.lens', { opacity: 0, duration: wait(.18) }, wait(1.9))
      .to(dust.at, { b: 1, duration: wait(2.4), ease: 'none' }, wait(1.95))
      .add(() => setStep(strange ? 'lost' : 'compare'), wait(5.9))
    if (strange) return
    t.to(dust.at, { m: 1, duration: wait(1.3), ease: 'none' }, wait(5.9))
    // the least alike drop out first, down to the last one
    const cuts = [[.62, 7.5], [.34, 8.2], [.18, 8.8], [0, 9.4]] as const
    for (const [k, at] of cuts) t.add(() => setLeft(Math.max(3, Math.round(m.length * k))), wait(at))
    t.add(() => setLeft(1), wait(10.5)).add(() => { setPick(m[0].id); setStep('found'); s.become(by.get(m[0].id)!) }, wait(11))
  }, [book, by])

  const take = () => { const v = video.current!; if (v.videoWidth) shoot(v, v.videoWidth, v.videoHeight, .84) }
  const open = async (url: string, share: number) => { const i = new Image(); i.src = url; await i.decode(); shoot(i, i.naturalWidth, i.naturalHeight, share) }
  /** An uploaded photo can have the ice cream anywhere, so both readers look at thirteen squares of it and the one that matches a flavour best is used. */
  const file = async (f?: File | null) => {
    if (!f) return
    setNote('Finding the ice cream')
    try {
      const i = await createImageBitmap(f), me = run.current, low = Math.min(i.width, i.height); let best = SQUARES[0], most = -1e9
      const cut = (n: number, [s, cx, cy]: typeof best) => { const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true })!, q = low * s; c.width = c.height = n; x.imageSmoothingQuality = 'high'; x.drawImage(i, Math.max(0, Math.min(i.width - q, i.width * cx - q / 2)), Math.max(0, Math.min(i.height - q, i.height * cy - q / 2)), q, q, 0, 0, n, n); return x.getImageData(0, 0, n, n).data }
      for (const sq of SQUARES) {
        const v = await look(cut(SIDE, sq)), top = decide(read(cut(N, sq)).sig, v, book).order[0], z = top.z ?? -top.d
        if (run.current !== me) return
        if (z > most) { most = z; best = sq }
      }
      shoot(i, i.width, i.height, ...best)
    } catch { setNote('That file is not a picture.') }
  }
  const again = () => { run.current++; film.current?.kill(); stage.current?.empty(); setStep('aim'); setPick(''); setGot(null); setNote('') }
  const skip = () => { const t = film.current; if (t && step !== 'found' && step !== 'lost' && step !== 'aim') t.timeScale(6) }
  /** The person at the counter knows best. What they say is remembered for next time. */
  const teach = async (id: string) => {
    if (!got) return
    const e = mind.current ? shut(mind.current) : undefined
    try { await api('eye', { flavour: id, sig: got.sig, e }); setTaught((k) => [...k, { id, sig: got.sig, taught: true, e }]); setNote(`Learned. That is what ${by.get(id)!.name} looks like here.`) } catch (e) { setNote((e as Error).message) }
    setPick(id); setAll(false)
    if (step === 'lost') { setStep('found'); stage.current!.become(by.get(id)!) } else stage.current!.solo(by.get(id)!, { z: 9.2, look: .5 })
  }
  useEffect(() => { const p = (e: ClipboardEvent) => { if (step === 'aim') file([...(e.clipboardData?.files ?? [])][0]) }; addEventListener('paste', p); return () => removeEventListener('paste', p) })
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); else if (e.key === ' ' && step === 'aim' && cam === 'on') { e.preventDefault(); take() } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) })

  const f = by.get(pick), set = step === 'found' && f ? lookOf(f).set : SNOW, top = order[0], sure = !top ? '' : top.id !== pick ? '' : top.chance > .8 ? 'Very sure' : top.chance > .5 ? 'Fairly sure' : 'Not sure, please check'
  const ring = useMemo(() => [...order].sort((a, b) => (by.get(a.id)!.name < by.get(b.id)!.name ? -1 : 1)), [order, by]), place = new Map(order.map((m, i) => [m.id, i]))
  const others = order.filter((m) => m.id !== pick).slice(0, 3).map((m) => by.get(m.id)!)
  const Pick = ({ g }: { g: Flavour }) => <button onClick={() => teach(g.id)}><Scoop f={g} />{g.name}</button>

  return (
    <div className="film scan" data-step={step} ref={root} style={{ '--set': set, '--ink': step === 'aim' && cam === 'on' ? '#2A1530' : inkOn(set) } as React.CSSProperties} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (step === 'aim') file(e.dataTransfer.files[0]) }} onPointerDown={(e) => { if (!(e.target as HTMLElement).closest('button, label')) skip() }}>
      <Backdrop set={set} />
      {step === 'aim' && <video className="haze" ref={haze} muted playsInline data-on={cam === 'on' || undefined} />}
      {step === 'found' && f && <Wall key={pick} words={lines(f.name)} />}
      <canvas ref={canvas} aria-hidden />
      <Mark size={58} className="stamp" />
      <button className="shut" onClick={onClose}>Close</button>

      {step === 'aim' && <>
        <div className="lens live" data-off={cam !== 'on' || undefined}><video ref={video} muted playsInline />{cam === 'off' && <p>{why || 'No camera on this computer.'}<br />Use a photo, or try one of these.</p>}</div>
        <div className="aim">
          <p className="ask">{note || (cam === 'on' ? 'Fill the ring with ice cream' : cam === 'asking' ? 'Starting the camera' : 'Which flavour is it?')}</p>
          <div className="row">{cam === 'on' && <button className="go" onClick={take}>Read it</button>}<label className="button">Upload a photo<input type="file" accept="image/*" onChange={(e) => { file(e.target.files?.[0]); e.target.value = '' }} /></label></div>
        </div>
        <div className="tray" aria-label="Photos to try">{menu.flavours.filter((x) => hasPhoto(x.id) && !x.hidden).map((x, i) => <button key={x.id} aria-label={`Photo ${i + 1}`} onClick={() => open(`/samples/${x.id}.webp`, 1)} style={{ backgroundImage: `url(/samples/${x.id}.webp)` }} />)}</div>
      </>}

      {got && step !== 'aim' && step !== 'found' && <div className="lens" data-gone={step !== 'pieces' || undefined}><img src={photo} alt="The picture being read" />
        <svg viewBox="0 0 100 100" aria-hidden>{got.pieces.map((p, i) => <circle key={i} className="spot" cx={p.x * 100} cy={p.y * 100} r={Math.max(2, p.r * 100 + .8)} />)}</svg></div>}
      {got && (step === 'colours' || step === 'lost') && stage.current && <ol className="shares" key="shares">{got.palette.map((p, i) => { const b = stage.current!.spots()[i]; return b && <li key={i} style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, animationDelay: `${1.7 + i * .12}s` }}>{Math.round(p.share * 100)}%</li> })}</ol>}
      {step === 'compare' && <div className="orbit" data-left={left <= 3 ? left : undefined}>{ring.map((m, i) => { const a = i / ring.length * Math.PI * 2 - Math.PI / 2, r = place.get(m.id)!, out = r >= left; return (
        <div key={m.id} data-out={out || undefined} data-near={(left <= 3 && !out) || undefined} style={{ '--x': `${Math.cos(a) * 40}vw`, '--y': `${Math.sin(a) * 34}vh`, '--i': i, '--r': r, '--n': (r - (left - 1) / 2) } as React.CSSProperties}><Scoop f={by.get(m.id)!} /><span>{by.get(m.id)!.name}</span></div>) })}</div>}

      <p className="say" role="status">{SAY[step] ?? (step === 'compare' ? (left > 3 ? `${left} it could be` : left > 1 ? `Between ${left}` : 'Got it') : '')}</p>
      {step === 'found' && f && <div className="verdict">
        <div><b>{f.name}</b><p>{note || (sure && sure)}</p></div>
        <div className="near"><span>Not right?</span>{others.map((g) => <Pick key={g.id} g={g} />)}<button onClick={() => setAll(true)}>Choose another</button></div>
        <div className="row"><button onClick={again}>Scan again</button><button className="go" onClick={() => onUse(pick)} disabled={f.sold_out}>{f.sold_out ? 'Sold out today' : cup > 1 ? `Put it in cup ${cup}` : 'Put it in the cup'}</button></div>
      </div>}
      {step === 'lost' && <div className="verdict"><div><b>I don’t know this one</b><p>Fill the whole ring with ice cream, in good light. Or tell me what it is and I’ll remember.</p></div><div className="row"><button onClick={() => setAll(true)}>Tell me</button><button className="go" onClick={again}>Scan again</button></div></div>}
      {all && <div className="all" onClick={(e) => { if (e.target === e.currentTarget) setAll(false) }}><div>{menu.flavours.filter((g) => !g.hidden).map((g) => <Pick key={g.id} g={g} />)}</div></div>}
    </div>
  )
}
