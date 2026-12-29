import gsap from 'gsap'
import { Plus, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type Menu } from './api'
import { openCamera } from './camera'
import known from './eye/known.json'
import { wake, type Look } from './eye/clip'
import { inkOn, lookOf } from './film/looks'
import { Stage } from './film/stage'
import { parts, readCup, warm, type Item } from './scoops'
import { Btn, Dialog, Mark, Scoop } from './ui'
import { Backdrop, lines, Wall } from './wall'

/** Show it a cup, and it works out every flavour in it. The film is the working: each step is drawn from what was really found. */
type Step = 'aim' | 'look' | 'split' | 'name' | 'found' | 'lost'
const FINE = 200, SNOW = '#DCE7EE', COUNT = ['', 'One flavour', 'Two flavours', 'Three flavours', 'Four flavours']
const TRY = ['mango', 'jamun', 'mint', 'rose', 'dark', 'kesarpista', 'blackcurrant', 'coffee']
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export default function Scan({ menu, demo, cup, onUse, onClose }: { menu: Menu; demo: boolean; cup: number; onUse: (ids: string[]) => void; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), video = useRef<HTMLVideoElement>(null), haze = useRef<HTMLVideoElement>(null), stage = useRef<Stage>(null), film = useRef<gsap.core.Timeline>(null), run = useRef(0)
  const [step, setStep] = useState<Step>('aim'), [cam, setCam] = useState<'asking' | 'on' | 'off'>('asking'), [why, setWhy] = useState(''), [photo, setPhoto] = useState(''), [note, setNote] = useState('')
  const [items, setItems] = useState<Item[]>([]), [taught, setTaught] = useState<Look[]>([]), [choosing, setChoosing] = useState<number | null>(null)
  const by = useMemo(() => new Map(menu.flavours.map((f) => [f.id, f])), [menu])
  const book = useMemo(() => [...(known as Look[]), ...taught].filter((k) => { const f = by.get(k.id); return f && !f.hidden }), [taught, by])
  const see = (list: Item[]) => list.map((i) => by.get(i.id)!)

  useEffect(() => { wake(); warm(); api<Look[]>('eye').then(setTaught).catch(() => {}); const s = stage.current = new Stage(canvas.current!); return () => { run.current++; film.current?.kill(); s.dispose() } }, [])
  // the camera runs only while this screen is waiting for ice cream
  useEffect(() => {
    if (step !== 'aim') return
    let live = true, stream: MediaStream | undefined
    if (!navigator.mediaDevices) { setCam('off'); return }
    openCamera({ width: { ideal: 1280 }, height: { ideal: 960 }, facingMode: 'environment' }).then((s) => {
      if (!live) return s.getTracks().forEach((t) => t.stop())
      stream = s; for (const v of [video.current, haze.current]) if (v) { v.srcObject = s; v.play().catch(() => {}) } setCam('on')
    }).catch((e) => { if (live) { setCam('off'); setWhy(e.name === 'NotAllowedError' ? 'The browser blocked the camera. Allow it in the address bar.' : e.name === 'NotFoundError' ? 'No camera on this computer.' : 'The camera is busy. Close other programs that use it.') } })
    return () => { live = false; stream?.getTracks().forEach((t) => t.stop()) }
  }, [step])

  /** `share` is how much of the picture's short side to use when the ice cream already fills it, as it does in the camera's ring. */
  const shoot = useCallback(async (src: CanvasImageSource, w: number, h: number, share: number, close: boolean) => {
    const me = ++run.current, s = stage.current!, side = Math.min(w, h) * share, view = document.createElement('canvas'), cw = close ? side : w, ch = close ? side : h, k = Math.min(1, 1100 / Math.max(cw, ch))
    view.width = Math.round(cw * k); view.height = Math.round(ch * k); view.getContext('2d')!.drawImage(src, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, view.width, view.height)
    const mid = document.createElement('canvas'), q = Math.min(view.width, view.height); mid.width = mid.height = 720; mid.getContext('2d')!.drawImage(view, (view.width - q) / 2, (view.height - q) / 2, q, q, 0, 0, 720, 720)
    setPhoto(mid.toDataURL('image/jpeg', .9)); setItems([]); setNote(''); setStep('look')
    const t0 = performance.now(), [seen] = await Promise.all([readCup(view, view.width, view.height, book, close), s.ready]); if (run.current !== me) return
    // from here the film shows exactly the part that was read
    const c = document.createElement('canvas'), f = document.createElement('canvas'), g = f.getContext('2d', { willReadFrequently: true })!; c.width = c.height = seen.picture.width; c.getContext('2d')!.putImageData(seen.picture, 0, 0)
    f.width = f.height = FINE; g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, FINE, FINE); if (!close) setPhoto(c.toDataURL('image/jpeg', .92))
    setItems(seen.items); if (!seen.items.length) { setStep('lost'); return }
    const fast = still() ? 0 : 1, wait = (n: number) => n * fast, from = Math.max(0, .9 - (performance.now() - t0) / 1000), dust = s.picture(g.getImageData(0, 0, FINE, FINE).data, FINE, parts(seen.items), .62), t = film.current = gsap.timeline()
    t.add(() => { gsap.fromTo('.spot', { opacity: 0, scale: 1.5, transformOrigin: '50% 50%' }, { opacity: 1, scale: 1, duration: wait(.5), ease: 'power3.out', stagger: wait(.16) }) }, wait(from + .05))
      .add(() => setStep('split'), wait(from + 1.7)).to('.lens', { opacity: 0, duration: wait(.18) }, wait(from + 1.7))
      .to(dust.at, { b: 1, duration: wait(2.1), ease: 'none' }, wait(from + 1.75))
      .add(() => setStep('name'), wait(from + 3.5))
      .add(() => { setStep('found'); s.become(see(seen.items)) }, wait(from + 6.3))
  }, [book, by])

  const take = () => { const v = video.current!; if (v.videoWidth) shoot(v, v.videoWidth, v.videoHeight, .84, true) }
  const file = async (f?: File | null) => { if (!f) return; try { const i = await createImageBitmap(f); shoot(i, i.width, i.height, 1, false) } catch { setNote('That file is not a picture.') } }
  /** For showing how it works without ice cream at hand: a made-up cup holding two or three of the sample photos. */
  const sample = async () => {
    const n = Math.random() < .5 ? 2 : 3, ids = TRY.filter((x) => by.get(x) && !by.get(x)!.hidden).sort(() => Math.random() - .5).slice(0, n), c = document.createElement('canvas'), g = c.getContext('2d')!; c.width = c.height = 640
    g.fillStyle = '#d9d4cf'; g.fillRect(0, 0, 640, 640); g.beginPath(); g.arc(320, 320, 318, 0, 7); g.fillStyle = '#f4f1ec'; g.fill()
    const turn = Math.random() * 6.28, r = n === 2 ? 188 : 172, out = n === 2 ? 146 : 158
    for (const [k, id] of ids.entries()) {
      const i = new Image(); i.src = `/samples/${id}.webp`; await i.decode(); const a = turn + k / n * 6.283, x = 320 + Math.cos(a) * out, y = 320 + Math.sin(a) * out
      g.save(); g.shadowColor = 'rgb(40 20 30 / .45)'; g.shadowBlur = 26; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.shadowColor = 'transparent'; g.clip(); g.translate(x, y); g.rotate(Math.random() * 6.28); g.drawImage(i, -r * 1.05, -r * 1.05, r * 2.1, r * 2.1); g.restore()
      const l = g.createRadialGradient(x - r * .3, y - r * .4, r * .2, x, y, r); l.addColorStop(0, 'rgb(255 255 255 / .1)'); l.addColorStop(.6, 'rgb(0 0 0 / 0)'); l.addColorStop(1, 'rgb(30 10 20 / .34)'); g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = l; g.fill()
    }
    shoot(c, 640, 640, 1, true)
  }
  const again = () => { run.current++; film.current?.kill(); stage.current?.empty(); setStep('aim'); setItems([]); setNote('') }
  const skip = () => { const t = film.current; if (t && (step === 'look' || step === 'split' || step === 'name')) t.timeScale(6) }
  const change = (list: Item[]) => { setItems(list); stage.current!.solo(see(list), { z: 9.2, look: .5 }) }
  /** The person at the counter knows best. What they say is remembered for next time. */
  const correct = (n: number, id: string) => {
    setChoosing(null)
    const it = items[n]
    if (!it) return change([...items, { x: 0, y: 0, r: 0, order: [], id }])
    if (it.sig) api('eye', { flavour: id, sig: it.sig, e: it.e }).then(() => { setTaught((k) => [...k, { id, sig: it.sig!, taught: true, e: it.e }]); setNote(`Learned. That is ${by.get(id)!.name}.`) }).catch((e) => setNote((e as Error).message))
    change(items.map((i, k) => (k === n ? { ...i, id } : i)))
  }
  useEffect(() => { const p = (e: ClipboardEvent) => { if (step === 'aim') file([...(e.clipboardData?.files ?? [])][0]) }; addEventListener('paste', p); return () => removeEventListener('paste', p) })
  useEffect(() => { const k = (e: KeyboardEvent) => { if (choosing !== null) return; if (e.key === 'Escape') onClose(); else if (e.key === ' ' && step === 'aim' && cam === 'on') { e.preventDefault(); take() } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) })

  const flavours = see(items), star = step === 'found' ? flavours[0] : undefined, set = star ? lookOf(star).set : SNOW, sold = flavours.find((f) => f.sold_out)
  const sure = (i: Item) => (i.order[0]?.id !== i.id ? '' : i.order[0].chance > .7 ? 'Sure' : 'Not sure, please check'), balls = step === 'name' ? stage.current?.spots() ?? [] : []

  return (
    <div className="film scan" data-step={step} style={{ '--set': set, '--ink': inkOn(set) } as React.CSSProperties} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (step === 'aim') file(e.dataTransfer.files[0]) }} onPointerDown={(e) => { if (!(e.target as HTMLElement).closest('button, label, dialog')) skip() }}>
      <Backdrop set={set} />
      {step === 'aim' && <video className="haze" ref={haze} muted playsInline data-on={cam === 'on' || undefined} />}
      {star && <Wall key={items.map((i) => i.id).join()} words={flavours.length === 1 ? lines(star.name) : flavours.slice(0, 3).map((f) => f.name)} tall={.66} />}
      <canvas ref={canvas} aria-hidden />
      <Mark size={36} className="stamp" />
      <Btn className="shut" kind="glass" onClick={onClose}><X size={20} />Close</Btn>

      {step === 'aim' && <>
        <div className="lens live" data-off={cam !== 'on' || undefined}><video ref={video} muted playsInline />{cam === 'off' && <p>{why || 'No camera on this computer.'}<br />Use a photo instead.</p>}</div>
        <div className="aim">
          <p className="ask" role="status">{note || (cam === 'on' ? 'Fill the ring with the ice cream, from above' : cam === 'asking' ? 'Starting the camera' : 'Which flavours are in it?')}</p>
          <div className="row">{cam === 'on' && <Btn kind="go" size="l" onClick={take}>Identify it</Btn>}<label className="btn" data-kind="glass" data-size="l">Upload a photo<input type="file" accept="image/*" onChange={(e) => { file(e.target.files?.[0]); e.target.value = '' }} /></label>{demo && <Btn kind="glass" size="l" onClick={sample}>Try a sample cup</Btn>}</div>
        </div>
      </>}

      {(step === 'look' || step === 'split') && <div className="lens" data-gone={step === 'split' || undefined} data-busy={(step === 'look' && !items.length) || undefined}><img src={photo} alt="The cup being read" />
        <svg viewBox="0 0 100 100" aria-hidden>{items.map((p, i) => <circle key={i} className="spot" cx={p.x * 100} cy={p.y * 100} r={p.r * 100} />)}</svg></div>}
      {step === 'name' && <ol className="names">{items.map((it, i) => balls[i] && <li key={i} style={{ left: `${balls[i].x * 100}%`, top: `${balls[i].y * 100}%`, '--i': i } as React.CSSProperties}>
        <span className="could">{it.order.slice(0, 3).map((m, k) => <Scoop key={m.id} f={by.get(m.id)!} className={k ? 'no' : 'yes'} />)}</span><b>{by.get(it.id)!.name}</b></li>)}</ol>}
      <p className="say" role="status">{step === 'look' ? (items.length ? `${COUNT[items.length]} in here` : 'Looking for the scoops') : step === 'split' ? 'Taking them apart' : step === 'name' ? 'Naming each one' : ''}</p>

      {step === 'found' && <section className="verdict glass-box">
        <ul>{items.map((it, i) => { const f = by.get(it.id)!, rest = it.order.filter((m) => !items.some((o) => o.id === m.id)).slice(0, 2); return (
          <li key={it.id}><Scoop f={f} /><div><b>{f.name}</b><small>{f.sold_out ? 'Marked as sold out' : sure(it)}</small></div>
            <div className="row">{rest.map((m) => <Btn key={m.id} size="s" onClick={() => correct(i, m.id)}>{by.get(m.id)!.name}?</Btn>)}<Btn size="s" onClick={() => setChoosing(i)}>Other</Btn>{items.length > 1 && <Btn size="s" kind="bare" icon aria-label={`Take ${f.name} out`} onClick={() => change(items.filter((_, k) => k !== i))}><X size={19} /></Btn>}</div></li>) })}</ul>
        <footer><p role="status">{note}</p><div className="row">{items.length < 4 && <Btn onClick={() => setChoosing(items.length)}><Plus size={19} />Add one it missed</Btn>}<Btn onClick={again}>Scan again</Btn><Btn kind="go" size="l" disabled={!!sold} onClick={() => onUse(items.map((i) => i.id))}>{sold ? `${sold.name} is sold out` : `Use for cup ${cup}`}</Btn></div></footer>
      </section>}
      {step === 'lost' && <div className="lens unsure"><img src={photo} alt="The picture that was read" /></div>}
      {step === 'lost' && <section className="verdict glass-box lost"><div><h2>No ice cream I know in this picture</h2><p>Fill the whole ring, in good light, from straight above. Or pick the flavours yourself.</p></div><div className="row"><Btn size="l" onClick={onClose}>Pick them myself</Btn><Btn kind="go" size="l" onClick={again}>Try again</Btn></div></section>}
      {choosing !== null && <Dialog title={items[choosing] ? 'What is it really?' : 'Which one did it miss?'} onClose={() => setChoosing(null)}><div className="choose">{menu.flavours.filter((g) => !g.hidden && !items.some((i) => i.id === g.id)).map((g) => <button key={g.id} onClick={() => correct(choosing, g.id)}><Scoop f={g} />{g.name}</button>)}</div></Dialog>}
    </div>
  )
}
