import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import qrcode from 'qrcode-generator'
import { useEffect, useMemo, useRef, useState } from 'react'
import { rupees } from './api'
import { inkOn, lookOf } from './film/looks'
import { scoopsFor, Stage } from './film/stage'
import { useSocket } from './live'
import { Mark, Paper, type Row } from './ui'
import { Backdrop, lines, Roll, Wall } from './wall'

type Scoop = { id: string; name: string; color: string }
export type View = {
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

/** Only the opening reel, for a big screen that has a bill screen beside it: /customer?reel */
const JUST_REEL = new URLSearchParams(location.search).has('reel')
export const useCustomer = () => useSocket<View>('customer').state

/** The customer sees the same cups and the same strip of paper as the till, from their side of the counter. */
export default function Customer() {
  const { state: s } = useSocket<View>('customer'), root = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), stage = useRef<Stage>(null)
  const [tall, setTall] = useState(innerHeight > innerWidth), [n, setN] = useState(0), [plain, setPlain] = useState(false), [ready, setReady] = useState(false)
  useEffect(() => { const f = () => setTall(innerHeight > innerWidth); addEventListener('resize', f); return () => removeEventListener('resize', f) }, [])

  const every = s ? [...s.lines.flatMap((l) => l.flavours), ...s.tub.flavours] : [], all = [...new Map(every.map((f) => [f.id, f])).values()], filling = !!s && s.stage === 'open' && (s.tub.flavours.length > 0 || s.tub.grams > 0)
  const scene: Scene = JUST_REEL || !s || (s.stage === 'open' && !s.lines.length && !filling) ? 'reel' : s.stage === 'open' ? 'fill' : s.stage === 'done' ? 'thanks' : 'pay'
  const star = scene === 'reel' ? REEL[n % REEL.length] : all.at(-1), set = star ? lookOf(star).set : '#DCE7EE'

  useEffect(() => {
    try { stage.current = new Stage(canvas.current!, new URLSearchParams(location.search).has('lite')); stage.current.ready.then(() => setReady(true)) } catch { setPlain(true); setReady(true) }
    return () => { stage.current?.dispose(); stage.current = null }
  }, [])
  // each cup wears its number, the same one it has on the bill
  const tags = useRef<HTMLDivElement>(null)
  useEffect(() => { if (stage.current) stage.current.placed = (at) => { const box = tags.current; if (box) at.forEach((p, i) => { const e = box.children[i] as HTMLElement | undefined; if (e) e.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)` }) } }, [])
  useEffect(() => { if (scene !== 'reel' || !ready) return; const t = setInterval(() => setN((v) => v + 1), REEL_S * 1000); return () => clearInterval(t) }, [scene, ready])
  const cups = s ? [...s.lines, ...(filling || !s.lines.length ? [s.tub] : [])].map((c) => ({ flavours: c.flavours, count: scoopsFor(c.grams) })) : []
  useEffect(() => {
    const st = stage.current; if (!st) return
    if (scene === 'reel') st.solo(star!, tall ? {} : { z: 8.4 })
    else st.order(cups, tall ? { side: 0, room: .94, look: cups.length > 1 ? -1.35 : -1.1, y: 2.4 } : { side: -.17, z: 8.2, look: .62, room: .6 })
  }, [scene, star?.id, cups.map((c) => c.flavours.map((f) => f.id) + '/' + c.count).join(), tall])
  useEffect(() => { if (scene !== 'thanks') return; const t = setTimeout(() => stage.current?.fly(), 700); return () => clearTimeout(t) }, [scene])
  useGSAP(() => { if (root.current?.querySelector('.rise')) gsap.fromTo('.rise', { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: .9, ease: 'expo.out', stagger: .07, delay: .35, clearProps: 'transform' }) }, { scope: root, dependencies: [scene, !!s] })

  const rows: Row[] = s ? [...s.lines, ...(filling ? [s.tub] : [])].map((l, i) => ({ names: l.flavours.map((f) => f.name), grams: l.grams, price: l.price, now: i >= s.lines.length && !s.tub.settled })) : []
  const total = s ? (s.stage === 'open' ? s.total + s.tub.price : s.total) : 0
  return (
    <div className="film mine" data-scene={scene} ref={root} style={{ '--set': set, '--ink': inkOn(set) } as React.CSSProperties} data-plain={plain || undefined}>
      <Backdrop set={set} />
      {s && ready && star && scene !== 'thanks' && <Wall key={scene === 'reel' ? star.id : 'x' + star.id} words={scene === 'reel' ? lines(star.name) : [star.name]} />}
      {s && scene === 'thanks' && <Wall key="thanks" words={['Thank you']} />}
      <canvas ref={canvas} aria-hidden />
      {scene !== 'reel' && cups.length > 1 && <div className="tags" ref={tags} aria-hidden>{cups.map((_, i) => <b key={i}>{i + 1}</b>)}</div>}
      <Mark size={58} className="stamp" />
      {s && scene === 'reel' && <footer key="reel"><p className="rise">Ice cream, by weight</p><p className="rise">{rupees(s.rate)} for 100 g</p></footer>}
      {s && scene === 'fill' && filling && <p className="big live-g"><Roll value={s.tub.grams} /><small>g</small></p>}
      {s && scene !== 'reel' && <div className="slip" data-pay={scene === 'pay' || undefined}>
        <Paper title={s.shop} side={scene === 'fill' ? `${rupees(s.rate)} for 100 g` : undefined} rows={rows} total={total} empty="Pick your flavours" stamp={scene === 'thanks' ? { text: s.paid_by === 'demo' ? 'Demo' : 'Paid' } : undefined}
          foot={scene === 'pay' ? (s.stage === 'cash' ? <b>Please pay at the counter</b> : s.qr && <div className="scan-me"><Qr value={s.qr} /><b>{s.demo ? 'Scan with your phone camera' : 'Scan with any UPI app'}</b></div>)
            : scene === 'thanks' ? <>{!!s.change && <b className="change">Your change is {rupees(s.change)}</b>}{s.paid_by === 'demo' ? 'Exhibition demo. No money was taken.' : s.qr && <div className="scan-me keep"><Qr value={s.qr} /><b>Scan to keep your bill</b></div>}</> : undefined} />
      </div>}
    </div>
  )
}
