import { ArrowLeft, Check, Keyboard, Plus, Printer, QrCode, ScanLine, Scale, Trash2, Weight } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, rupees, weigh, type Flavour, type Menu, type Sale } from './api'
import { listen } from './mic'
import { Backdrop, Roll } from './Customer'
import { inkOn, lookOf } from './film/looks'
import { scoopsFor, Stage } from './film/stage'
import { practice, usePractice } from './practice'
import { Badge, Btn, Dialog, Pad, Problem, Scoop, Scoops, useAct } from './ui'

const NEED = {
  take_off: 'Take the last cup off the scale', scale: 'No scale connected', unreadable: 'The scale can’t be read', weight: 'Set the cup on the scale',
  too_heavy: 'Too heavy for one bill', flavour: 'Now tap its flavours', settling: 'Settling',
}

/** The notes a customer is likely to hand over for this total. */
const notes = (t: number) => [...new Set([t, ...[50, 100, 200, 500].map((n) => Math.ceil(t / n) * n)])].sort((a, b) => a - b)

type Line = Sale['lines'][number]
export default function Sell({ sale, menu, onScan }: { sale: Sale; menu: Menu; onScan: () => void }) {
  const { busy, error, act, setError } = useAct()
  const [typing, setTyping] = useState(false), [cash, setCash] = useState(false), [sure, setSure] = useState(false)
  const by = useMemo(() => new Map(menu.flavours.map((f) => [f.id, f])), [menu])
  const { tub, stage } = sale, lines: Line[] = stage === 'done' ? [] : sale.lines
  // taps show at once; the server's answer follows a moment later
  const [picked, setPicked] = useState(tub.flavours)
  useEffect(() => setPicked(tub.flavours), [tub.flavours.join()])
  useEffect(() => { if (stage !== 'cash') setCash(false) }, [stage])
  // a cup that is already weighed can be opened again to correct its flavours
  const [open, setOpen] = useState<number | null>(null), cup = open === null ? undefined : lines[open]
  useEffect(() => { if (stage !== 'open' || open !== null && open >= lines.length) setOpen(null) }, [stage, lines.length])
  useEffect(() => { if (!sure) return; const t = setTimeout(() => setSure(false), 3000); return () => clearTimeout(t) }, [sure])

  const locked = stage === 'qr' || stage === 'cash', chosen = cup ? cup.flavours : stage === 'done' ? [] : picked
  const send = (path: string, body: unknown = {}, method = 'POST') => act(() => api(`sale/${path}`, body, method))
  // the next cup starts empty at once, so a quick tap can't carry the last cup's flavours over
  const next = () => act(async () => { await api('sale/tubs', {}); setPicked([]); practice.lift() })
  const pick = async (ids: string[]) => {
    if (ids.length > 4) return setError('A cup holds up to four flavours')
    setPicked(ids); setError('')
    try { await api('sale/flavours', { flavours: ids }, 'PUT') } catch (e) { setPicked(tub.flavours); setError((e as Error).message) }
  }
  const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])
  /** The scoop you tapped crosses over to the cup. */
  const carry = (from: Element) => {
    const bar = document.querySelector('.quickbar')?.getBoundingClientRect(), to = bar?.height ? bar : canvas.current?.getBoundingClientRect(), pic = from.querySelector<HTMLElement>('.scoop')
    if (!to?.height || !pic || to.top > innerHeight || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const a = pic.getBoundingClientRect(), c = pic.cloneNode(true) as HTMLElement, x = to.left + to.width / 2 - a.left - a.width / 2, y = to.top + to.height * .45 - a.top - a.height / 2
    c.className += ' carried'; Object.assign(c.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` }); document.body.append(c)
    c.animate([{ transform: 'none' }, { transform: `translate(${x * .5}px, ${Math.min(y * .5, 0) - 60}px) scale(1.12)`, offset: .5 }, { transform: `translate(${x}px, ${y}px) scale(.8)`, opacity: 1, offset: .9 }, { transform: `translate(${x}px, ${y}px) scale(.7)`, opacity: 0 }], { duration: 520, easing: 'cubic-bezier(.45, 0, .3, 1)' }).onfinish = () => c.remove()
  }
  const tap = (f: Flavour, from: Element) => {
    if (!chosen.includes(f.id) && chosen.length < 4) carry(from)
    if (!cup) return pick(flip(stage === 'done' ? [] : picked, f.id))
    const ids = flip(cup.flavours, f.id)
    if (!ids.length) return setError('A cup needs a flavour. Pick another one first.')
    if (ids.length > 4) return setError('A cup holds up to four flavours')
    return send(`tubs/${open}`, { flavours: ids }, 'PUT')
  }
  const wipe = () => { if (lines.length && !sure) return setSure(true); setSure(false); setOpen(null); practice.lift(); send('clear') }

  const see = (ids: string[]) => ids.map((id) => by.get(id) ?? { id, color: '#EEEEEE', name: id })
  const ready = !tub.need, sum = sale.total + (ready ? tub.price : 0), number = lines.length + 1
  const canPay = ready || (lines.length > 0 && !picked.length && tub.need !== 'flavour' && tub.need !== 'too_heavy')

  // the cups on the till are the same ones the customer sees
  const aside = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null), film = useRef<Stage>(null), prac = usePractice()
  useEffect(() => { try { film.current = new Stage(canvas.current!, true) } catch { /* the till works without its picture */ } return () => { film.current?.dispose(); film.current = null } }, [])
  const cups = [...sale.lines.map((l) => ({ flavours: see(l.flavours), count: scoopsFor(l.grams) })), ...(stage === 'open' ? [{ flavours: see(picked), count: Math.max(Math.min(picked.length, 4), scoopsFor(tub.grams)) }] : [])]
  useEffect(() => { film.current?.order(cups, { z: 7.6, y: 2.7, look: .62, room: .97 }) }, [cups.map((c) => c.flavours.map((f) => f.id) + '/' + c.count).join()])
  const star = (cup ? see(cup.flavours) : cups.flatMap((c) => c.flavours)).at(-1), set = star ? lookOf(star).set : '#DDE5EE'
  const state = tub.need ? NEED[tub.need] : sale.typed !== null ? 'Weight typed in' : sale.scale.test ? 'Steady, from the practice scale' : 'Steady'

  return (
    <main className="sell">
      <section className="menu" aria-label="Flavours" data-locked={locked || undefined}>
        <header><h1>{locked ? 'Waiting for payment' : cup ? `Change cup ${open! + 1}` : lines.length ? `Flavours for cup ${number}` : 'Pick the flavours'}</h1><p>{rupees(menu.rate)} for 100 g</p></header>
        <div className="tiles">{menu.flavours.filter((f) => !f.hidden).map((f) => {
          const on = chosen.includes(f.id), look = lookOf(f).set
          return (
            <button key={f.id} className="tile" style={{ '--set': look, '--on-set': inkOn(look) } as React.CSSProperties} aria-pressed={on} data-out={f.sold_out || undefined} disabled={f.sold_out || locked || busy} onClick={(e) => tap(f, e.currentTarget)}>
              {on && <span className="tick"><Check size={15} strokeWidth={3} /></span>}
              <span className="pic"><Scoop f={f} /></span>
              <span className="name">{f.name}{f.sold_out ? <small>Sold out</small> : f.per100g && f.per100g !== menu.rate ? <small>{rupees(f.per100g)} for 100 g</small> : null}</span>
            </button>)
        })}</div>
        <button className="quickbar" onClick={() => aside.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })}><Scoops of={star ? cups.flatMap((c) => c.flavours).slice(-3) : []} /><span>{stage === 'done' ? 'Paid' : cups.length > 1 ? `${cups.length} cups` : picked.length ? 'See the order' : 'Your order'}<small>{stage === 'open' ? state : 'Tap to see it'}</small></span><b className="fig"><Roll value={stage === 'open' ? sum : sale.total} prefix="₹" /></b></button>
      </section>

      <aside ref={aside} className="order" aria-label="This order">
        <div className="stage"><Backdrop set={set} /><canvas ref={canvas} aria-hidden /></div>
        {stage === 'done' && sale.bill ? <div className="body end">
          <Badge tone="good"><Check size={16} strokeWidth={2.6} />{sale.bill.payment === 'cash' ? 'Paid in cash' : sale.bill.payment === 'upi' ? 'Paid by UPI' : 'Demo sale saved'}</Badge>
          <p className="fig fig-xl">{rupees(sale.bill.total)}</p>
          <p className="muted">{sale.bill.change_due ? <b>Give back {rupees(sale.bill.change_due)}.</b> : `${sale.lines.length > 1 ? `${sale.lines.length} cups on one bill. ` : ''}${sale.bill.payment === 'demo' ? 'No money was taken.' : 'The bill is saved.'}`}</p>
          <Btn onClick={() => printBill(sale.bill!.id)}><Printer size={20} />Print bill</Btn>
          <Btn kind="primary" size="l" disabled={busy} onClick={() => { practice.lift(); send('clear') }}>Next customer</Btn>
        </div> : locked ? <div className="body end">
          <h2>{stage === 'qr' ? (sale.demo ? 'Waiting for the scan' : 'QR on the customer’s screen') : 'How much did they give?'}</h2>
          <p className="fig fig-xl">{rupees(sale.total)}</p>
          <p className="muted">{lines.length > 1 && `${lines.length} cups, one bill. `}{stage === 'qr' && (sale.demo ? 'The bill opens on their phone when they scan.' : 'Check that the money has arrived before you finish.')}</p>
          {stage === 'cash' && <div className="notes">{notes(sale.total).map((n) => <Btn key={n} disabled={busy} onClick={() => send('paid', { tendered: n })}>{n === sale.total ? 'Exact' : rupees(n)}</Btn>)}<Btn kind="outline" onClick={() => setCash(true)}>Other</Btn></div>}
          <Problem>{error}</Problem>
          <Btn kind="ghost" disabled={busy} onClick={() => send('back')}><ArrowLeft size={20} />Back to the order</Btn>
          {stage === 'qr' && <Btn kind="primary" size="l" disabled={busy} onClick={() => send('paid')}>{sale.demo ? 'Finish without scanning' : 'Money received'}</Btn>}
        </div> : <>
          <div className="cups">
            {lines.map((l, i) => (
              <div className="cup" key={i} data-open={open === i || undefined}>
                <button className="pick" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}><Scoops of={see(l.flavours)} /><span>Cup {i + 1}<small>{l.names.join(', ')}</small></span><b>{rupees(l.price)}<small>{weigh(l.grams)}</small></b></button>
                {open === i && <div className="pair"><Btn size="s" kind="danger" disabled={busy} onClick={() => { setOpen(null); send(`tubs/${i}`, {}, 'DELETE') }}><Trash2 size={18} />Remove</Btn><Btn size="s" kind="outline" onClick={() => setOpen(null)}>Done</Btn></div>}
              </div>))}
            <div className="cup now">
              <h2>{lines.length > 0 && `Cup ${number}: `}{picked.length ? see(picked).map((f) => f.name).join(', ') : 'tap the flavours'}</h2>
              <div className="reading"><p className="fig fig-l" data-off={tub.grams ? undefined : true}><Roll value={tub.grams} /><small>g</small></p><p className="fig fig-l" data-off={tub.price && picked.length ? undefined : true}><Roll value={picked.length ? tub.price : 0} prefix="₹" /></p></div>
              <p className="state" role="status" data-good={!tub.need || undefined}><i className="dot" />{state}</p>
              {prac.on && <div className="practice">
                <Btn className="scoopit" aria-pressed={prac.pouring} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); practice.pour(true) }} onPointerUp={() => practice.pour(false)} onPointerCancel={() => practice.pour(false)}
                  onKeyDown={(e) => { if (e.key === ' ' && !e.repeat) { e.preventDefault(); practice.pour(true) } }} onKeyUp={() => practice.pour(false)}>Hold to scoop</Btn>
                <Btn kind="outline" onClick={() => practice.lift()} disabled={!prac.full}>Empty</Btn></div>}
              <div className="tools">
                <Btn kind="ghost" size="s" onClick={onScan}><ScanLine size={18} />Scan it</Btn>
                {sale.typed === null ? <Btn kind="ghost" size="s" onClick={() => setTyping(true)}><Keyboard size={18} />Type weight</Btn> : <Btn kind="ghost" size="s" onClick={() => send('weight', { grams: null }, 'PUT')}><Scale size={18} />Use the scale</Btn>}
                {!prac.on && !sale.scale.online && <Btn kind="ghost" size="s" onClick={() => practice.start()}><Weight size={18} />Practice scale</Btn>}
                {menu.voice && <Speak onHeard={async (h) => {
                  if (h.flavours.length) await pick([...new Set([...picked, ...h.flavours])])
                  if (h.command === 'next') await next()
                  else if (h.command) await send(h.command === 'clear' ? 'clear' : 'ask', h.command === 'clear' ? {} : { how: h.command })
                  if (!h.flavours.length && !h.command) setError(h.text ? `Heard “${h.text}”. Say a flavour’s name.` : 'Didn’t hear anything. Try again.')
                }} onError={setError} />}
              </div>
            </div>
          </div>
          <button className="add" disabled={!ready || busy} onClick={next}><Plus size={20} />Add another cup</button>
          <div className="body foot">
            <Problem>{error}</Problem>
            <div className="sum"><span>{lines.length ? `${lines.length + (ready ? 1 : 0)} ${lines.length + (ready ? 1 : 0) === 1 ? 'cup' : 'cups'}, one bill` : 'Total'}</span>{(picked.length > 0 || lines.length > 0) && <Btn kind="ghost" size="s" onClick={wipe}>{sure ? 'Tap again to clear' : 'Clear order'}</Btn>}<b className="fig"><Roll value={sum} prefix="₹" /></b></div>
            <div className="pay"><Btn size="l" disabled={!canPay || busy} onClick={() => send('ask', { how: 'cash' })}>Cash</Btn><Btn kind="primary" size="l" disabled={!canPay || busy} onClick={() => send('ask', { how: 'qr' })}><QrCode size={22} />Show QR</Btn></div>
          </div>
        </>}
      </aside>

      {typing && <Amount title="Weight on the scale" unit="g" verb="Use this weight" max={5} onClose={() => setTyping(false)} onDone={(grams) => send('weight', { grams }, 'PUT').then(() => setTyping(false))} />}
      {cash && <Amount title="Cash received" unit="₹" verb="Take the cash" max={6} onClose={() => setCash(false)} onDone={(tendered) => send('paid', { tendered }).then(() => setCash(false))} />}
    </main>
  )
}

export function printBill(id: number) {
  document.getElementById('receipt')?.remove()
  const f = Object.assign(document.createElement('iframe'), { id: 'receipt', src: `/api/bills/${id}/receipt`, title: 'Receipt' })
  f.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden'
  f.onload = () => f.contentWindow!.print()
  document.body.append(f)
}

function Amount({ title, unit, verb, max, onClose, onDone }: { title: string; unit: string; verb: string; max: number; onClose: () => void; onDone: (n: number) => void }) {
  const [v, setV] = useState('')
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (+v) onDone(+v) }}>
        <p className="fig fig-xl" data-off={v ? undefined : true}>{unit === '₹' && '₹'}{v || 0}{unit === 'g' && <small>g</small>}</p>
        <Pad value={v} onChange={setV} max={max} />
        <Btn type="submit" kind="primary" size="l" disabled={!+v}>{verb}</Btn>
      </form>
    </Dialog>
  )
}

type Heard = { text: string; flavours: string[]; command: 'clear' | 'next' | 'cash' | 'qr' | null }
function Speak({ onHeard, onError }: { onHeard: (h: Heard) => void; onError: (m: string) => void }) {
  const [state, setState] = useState<'off' | 'on' | 'thinking'>('off')
  const dot = useRef<HTMLElement>(null), stop = useRef<AbortController>(null)
  useEffect(() => () => stop.current?.abort(), [])
  const go = async () => {
    if (state === 'on') return stop.current?.abort()
    if (state === 'thinking') return
    onError(''); setState('on'); stop.current = new AbortController()
    try {
      const wav = await listen((l) => { if (dot.current) dot.current.style.transform = `scale(${1 + l * 1.6})` }, stop.current.signal)
      setState('thinking')
      onHeard(await api<Heard>('voice', wav))
    } catch (e) {
      const n = (e as Error).name
      onError(n === 'NotAllowedError' ? 'The browser blocked the microphone. Allow it in the address bar.' : n === 'NotFoundError' ? 'No microphone found' : (e as Error).message)
    } finally { setState('off') }
  }
  return <Btn kind="ghost" size="s" className="speak" aria-pressed={state === 'on'} onClick={go}><i ref={dot} />{state === 'on' ? 'Listening' : state === 'thinking' ? 'One moment' : 'Say it'}</Btn>
}
