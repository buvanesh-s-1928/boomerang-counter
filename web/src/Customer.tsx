import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import qrcode from 'qrcode-generator'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { rupees } from './api'
import { inkOn, lookOf } from './film/looks'
import { scoopsFor, Stage } from './film/stage'
import { useSocket } from './live'
import { Mark } from './ui'

gsap.registerPlugin(useGSAP)
type Scoop = { id: string; name: string; color: string }
type View = {
  stage: 'open' | 'qr' | 'cash' | 'done'; shop: string; rate: number
  tub: { flavours: Scoop[]; grams: number; price: number; rate: number; settled: boolean }
  lines: { flavours: Scoop[]; grams: number; price: number }[]
  total: number; qr: string | null; demo: boolean; paid_by: 'cash' | 'upi' | 'demo' | null; change: number | null
}
type Scene = 'reel' | 'fill' | 'pay' | 'thanks'
/** The opening reel: flavours that look nothing like each other, one after the next. */
const REEL: Scoop[] = [['mango', 'Alphonso Mango'], ['mint', 'Mint Choc Chip'], ['jamun', 'Jamun Sorbet'], ['rose', 'Rose Gulkand'], ['kesarpista', 'Kesar Pista'], ['dark', 'Dark Chocolate'], ['strawberry', 'Strawberry'], ['coconut', 'Tender Coconut']].map(([id, name]) => ({ id, name, color: '#F6DDAA' }))
const REEL_S = 6.5

export function Qr({ value }: { value: string }) {
  const svg = useMemo(() => { const q = qrcode(0, 'M'); q.addData(value); q.make(); return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }) }, [value])
  return <div className="qr" role="img" aria-label="QR code" dangerouslySetInnerHTML={{ __html: svg }} />
}

/** Counts to its new value instead of jumping. */
export function Roll({ value, prefix = '' }: { value: number; prefix?: string }) {
  const el = useRef<HTMLSpanElement>(null), at = useRef({ v: value })
  useGSAP(() => { gsap.to(at.current, { v: value, duration: .5, ease: 'power2.out', overwrite: true, onUpdate: () => { if (el.current) el.current.textContent = prefix + Math.round(at.current.v).toLocaleString('en-IN') } }) }, [value])
  return <span ref={el}>{prefix + value.toLocaleString('en-IN')}</span>
}

/** The coloured wall. A new colour opens out from behind the ice cream, over the old one. */
export function Backdrop({ set }: { set: string }) {
  const [was, setWas] = useState(set), now = useRef(set)
  useEffect(() => { if (now.current === set) return; const old = now.current; now.current = set; setWas(old); const t = setTimeout(() => setWas(set), 1200); return () => clearTimeout(t) }, [set])
  return <><div className="set" style={{ '--set': was } as React.CSSProperties} /><div className="set open" key={set} style={{ '--set': set } as React.CSSProperties} /></>
}

/** A name as big as the wall it is painted on. It stands behind the ice cream. */
export function Wall({ words, high, share = .93 }: { words: string[]; high?: boolean; share?: number }) {
  const el = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const fit = () => {
      const box = el.current; if (!box) return
      box.style.fontSize = '100px'
      const w = Math.max(...[...box.children].map((c) => (c.firstElementChild as HTMLElement).offsetWidth), 1)
      box.style.fontSize = `${Math.min(innerWidth * share / w * 100, innerHeight * .74 / (words.length * .8))}px`
    }
    fit(); document.fonts.ready.then(fit); addEventListener('resize', fit); return () => removeEventListener('resize', fit)
  }, [words.join(), share])
  useGSAP(() => { gsap.fromTo('span', { yPercent: 108 }, { yPercent: 0, duration: 1.15, ease: 'expo.out', stagger: .09, delay: .2 }) }, { scope: el, dependencies: [words.join()] })
  return <div className="wall" data-high={high || undefined} data-side={share < .9 || undefined} ref={el} aria-hidden>{words.map((w) => <div key={w}><span>{w}</span></div>)}</div>
}
/** "Alphonso Mango" stands on two lines, "Tender Coconut" too; one word stands alone. */
export const lines = (name: string) => { const w = name.split(' '); return w.length < 3 ? w : [w.slice(0, -1).join(' '), w.at(-1)!] }

export default function Customer() {
  const { state: s } = useSocket<View>('customer')
  const root = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), stage = useRef<Stage>(null)
  const [tall, setTall] = useState(innerHeight > innerWidth)
  useEffect(() => { const f = () => setTall(innerHeight > innerWidth); addEventListener('resize', f); return () => removeEventListener('resize', f) }, [])
  const [n, setN] = useState(0), [plain, setPlain] = useState(false), [ready, setReady] = useState(false)

  const every = s ? [...s.lines.flatMap((l) => l.flavours), ...s.tub.flavours] : []
  const all = [...new Map(every.map((f) => [f.id, f])).values()]
  const grams = s ? s.lines.reduce((a, l) => a + l.grams, 0) + s.tub.grams : 0
  const scene: Scene = !s || (s.stage === 'open' && !every.length && grams < 1) ? 'reel' : s.stage === 'open' ? 'fill' : s.stage === 'done' ? 'thanks' : 'pay'
  const star = scene === 'reel' ? REEL[n % REEL.length] : all.at(-1) ?? REEL[0]
  const set = scene !== 'reel' && !all.length ? '#E9EFF3' : lookOf(star).set, ink = inkOn(set)

  useEffect(() => {
    try { stage.current = new Stage(canvas.current!, new URLSearchParams(location.search).has('lite')); stage.current.ready.then(() => setReady(true)) } catch { setPlain(true); setReady(true) }
    return () => { stage.current?.dispose(); stage.current = null }
  }, [])
  // each cup wears its number, the same one it has in the list
  const tags = useRef<HTMLDivElement>(null)
  useEffect(() => { if (stage.current) stage.current.placed = (at) => { const box = tags.current; if (box) at.forEach((p, i) => { const e = box.children[i] as HTMLElement | undefined; if (e) e.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)` }) } }, [])
  useEffect(() => { if (scene !== 'reel' || !ready) return; const t = setInterval(() => setN((v) => v + 1), REEL_S * 1000); return () => clearInterval(t) }, [scene, ready])
  // every cup in the order stands on its own; the one being filled joins them once something is in it
  const cups = s ? [...s.lines, ...(s.tub.flavours.length || s.tub.grams > 0 || !s.lines.length ? [s.tub] : [])].map((c) => ({ flavours: c.flavours, count: scoopsFor(c.grams) })) : []
  const now = cups.map((c) => c.flavours.map((f) => f.id) + '/' + c.count).join()
  useEffect(() => {
    const st = stage.current; if (!st) return
    if (scene === 'reel') st.solo(star, tall ? {} : { side: .24, z: 8.6 })
    else st.order(cups, tall ? { side: 0, room: .94, look: scene === 'thanks' ? .6 : scene === 'pay' ? -1.1 : cups.length > 1 ? -1.05 : -.7, y: 2.4 } : scene === 'fill' ? { side: -.21, room: .52 } : scene === 'pay' ? { side: -.24, z: 7.4, room: .5 } : { side: 0, z: 10.4, y: 2.2, look: 1.02, room: .84 })
  }, [scene, star.id, now, tall])
  useEffect(() => { if (scene !== 'thanks') return; const t = setTimeout(() => stage.current?.fly(), 700); return () => clearTimeout(t) }, [scene])
  useGSAP(() => { gsap.fromTo('.rise', { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: .9, ease: 'expo.out', stagger: .07, delay: .35, clearProps: 'transform' }) }, { scope: root, dependencies: [scene] })

  const many = !!s && s.lines.length > 0, total = s ? (s.stage === 'open' ? s.total + s.tub.price : s.total) : 0
  return (
    <div className="film" ref={root} style={{ '--set': set, '--ink': ink } as React.CSSProperties} data-plain={plain || undefined}>
      <Backdrop set={set} />
      {s && ready && scene === 'reel' && <Wall key={star.id} words={lines(star.name)} share={tall ? .93 : .5} />}
      {s && scene === 'thanks' && <Wall words={['Thank you']} high />}
      <canvas ref={canvas} aria-hidden />
      {scene !== 'reel' && cups.length > 1 && <div className="tags" ref={tags} aria-hidden>{cups.map((_, i) => <b key={i}>{i + 1}</b>)}</div>}
      <Mark size={58} className="stamp" />
      {s && scene === 'reel' && <footer key="reel"><p className="rise">Ice cream, by weight</p><p className="rise">{rupees(s.rate)} for 100 g</p></footer>}
      {s && scene === 'fill' && <section className="tally" key="fill" aria-live="polite">
        <ul className="mix rise">{(many ? [{ id: '', name: `${cups.length} ${cups.length === 1 ? 'cup' : 'cups'}, one bill` }] : s.tub.flavours.length ? s.tub.flavours : [{ id: '', name: 'Pick your flavours' }]).map((f) => <li key={f.id}>{f.name}</li>)}</ul>
        <div className="rise">
          {many ? <ul className="lines">{[...s.lines, ...(s.tub.grams > 0 || s.tub.flavours.length ? [s.tub] : [])].map((l, i, a) => <li key={i} data-now={(i === a.length - 1 && i >= s.lines.length) || undefined}><i>{i + 1}</i><span>{l.flavours.map((f) => f.name).join(', ') || 'Choose the flavours'}<small>{l.grams} g</small></span><b>{rupees(l.price)}</b></li>)}</ul>
            : <p className="grams"><Roll value={s.tub.grams} /> g</p>}
          <p className="price"><Roll value={total} prefix="₹" /></p>
        </div>
      </section>}
      {s && scene === 'pay' && <section className="glass" key="pay">
        {s.stage === 'qr' && s.qr && <div className="plate"><Qr value={s.qr} /></div>}
        <p className="price">{rupees(s.total)}</p>
        <p>{s.lines.length > 1 && <b>{s.lines.length} cups, one bill. </b>}{s.stage === 'cash' ? 'Please pay at the counter' : s.demo ? 'Scan with your phone camera' : 'Scan with any UPI app'}</p>
      </section>}
      {s && scene === 'thanks' && <footer key="thanks"><p className="rise">{s.change ? <b>Your change is {rupees(s.change)}</b> : 'Come back soon'}</p></footer>}
      {s && scene === 'thanks' && s.qr && s.paid_by !== 'demo' && <div className="keep rise"><div className="plate"><Qr value={s.qr} /></div><p>Scan to keep your bill</p></div>}
    </div>
  )
}
