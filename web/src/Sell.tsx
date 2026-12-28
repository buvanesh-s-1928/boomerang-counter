import { ArrowLeft, Ban, Camera, Keyboard, Plus, Printer, QrCode, Scale, Weight, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, rupees, weigh, type Flavour, type Menu, type Sale } from './api'
import { inkOn, lookOf } from './film/looks'
import { scoopsFor, Stage } from './film/stage'
import { practice, usePractice } from './practice'
import { Btn, Dialog, Pad, Paper, printBill, Problem, Scoop, useAct, Why, type Row } from './ui'
import { Roll, Wall } from './wall'

const NEED = {
  take_off: 'Take that cup off the scale', scale: 'The scale is not connected', unreadable: 'The scale can’t be read', weight: 'Set the cup on the scale',
  too_heavy: 'Too heavy for one cup', flavour: 'Now pick its flavours', settling: 'Hold on, settling',
}
/** The notes a customer is likely to hand over for this total. */
const notes = (t: number) => [...new Set([t, ...[50, 100, 200, 500].map((n) => Math.ceil(t / n) * n)])].sort((a, b) => a - b)
const REST = '#DCE7EE'

type Asking = { what: 'weight' | 'cash' } | { what: 'clear' } | { what: 'remove'; n: number }
export default function Sell({ sale, menu, shop, owner, onScan, onSet }: { sale: Sale; menu: Menu; shop: string; owner: boolean; onScan: () => void; onSet: (set: string) => void }) {
  const { busy, error, act, setError } = useAct(), { tub, stage } = sale, lines = sale.lines
  const [asking, setAsking] = useState<Asking | null>(null), [ref, setRef] = useState(''), [marking, setMarking] = useState(false)
  const by = useMemo(() => new Map(menu.flavours.map((f) => [f.id, f])), [menu])
  // taps show at once; the server's answer follows a moment later
  const [picked, setPicked] = useState(tub.flavours); useEffect(() => setPicked(tub.flavours), [tub.flavours.join()])
  // a cup that is already weighed can be opened again to correct its flavours
  const [open, setOpen] = useState<number | null>(null), cup = open === null || stage !== 'open' ? undefined : lines[open]
  useEffect(() => { if (stage !== 'open' || open !== null && open >= lines.length) setOpen(null); if (stage !== 'qr') setRef('') }, [stage, lines.length])

  const paying = stage === 'qr' || stage === 'cash', done = stage === 'done', chosen = cup ? cup.flavours : done ? [] : picked
  const send = (path: string, body: unknown = {}, method = 'POST') => act(() => api<Sale>(`sale/${path}`, body, method))
  // the next cup starts empty at once, so a quick tap can't carry the last cup's flavours over
  const next = () => act(async () => { await api('sale/tubs', {}); setPicked([]); practice.lift() })
  const pick = async (ids: string[]) => {
    if (ids.length > 4) return setError('A cup holds up to four flavours')
    setPicked(ids); setError('')
    try { await api('sale/flavours', { flavours: ids }, 'PUT') } catch (e) { setPicked(tub.flavours); setError((e as Error).message) }
  }
  /** The scoop you tapped crosses over to the cup. */
  const carry = (from: Element) => {
    const to = canvas.current?.getBoundingClientRect(), pic = from.querySelector<HTMLElement>('.scoop')
    if (!to?.height || !pic || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const a = pic.getBoundingClientRect(), c = pic.cloneNode(true) as HTMLElement, x = to.left + to.width / 2 - a.left - a.width / 2, y = to.top + to.height * .5 - a.top - a.height / 2
    c.className += ' flying'; Object.assign(c.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` }); document.body.append(c)
    c.animate([{ transform: 'none' }, { transform: `translate(${x * .5}px, ${y * .5 - 50}px) scale(1.7)`, offset: .5 }, { transform: `translate(${x}px, ${y}px) scale(1.5)`, opacity: 1, offset: .88 }, { transform: `translate(${x}px, ${y}px) scale(1.2)`, opacity: 0 }], { duration: 520, easing: 'cubic-bezier(.45, 0, .3, 1)' }).onfinish = () => c.remove()
  }
  const tap = (f: Flavour, from: Element) => {
    if (marking) return act(() => api(`menu/${f.id}`, { sold_out: !f.sold_out }, 'PATCH'))
    const ids = chosen.includes(f.id) ? chosen.filter((x) => x !== f.id) : [...chosen, f.id]
    if (ids.length > chosen.length && ids.length <= 4) carry(from)
    if (!cup) return pick(ids)
    if (!ids.length) return setError('A cup needs a flavour. Pick another one first.')
    if (ids.length > 4) return setError('A cup holds up to four flavours')
    return send(`tubs/${open}`, { flavours: ids }, 'PUT')
  }
  const clear = async (why?: string) => { setAsking(null); if (await send('clear', { why })) { setOpen(null); setPicked([]); practice.lift() } }
  const remove = async (n: number, why: string) => { setAsking(null); if (await send(`tubs/${n}?why=${why}`, {}, 'DELETE')) setOpen(null) }

  const see = (ids: string[]) => ids.map((id) => by.get(id) ?? { id, color: '#EEEEEE', name: id })
  const ready = !tub.need, filling = stage === 'open' && (picked.length > 0 || tub.grams > 0), sum = stage === 'open' ? sale.total + (ready ? tub.price : 0) : sale.total
  const canPay = ready || (lines.length > 0 && !picked.length && tub.need !== 'flavour' && tub.need !== 'too_heavy')
  const rows: Row[] = [...lines, ...(filling ? [{ names: see(picked).map((f) => f.name), grams: tub.grams, rate: tub.rate, price: picked.length ? tub.price : 0, now: !ready }] : [])]

  // the cups on the till are the same ones the customer sees
  const canvas = useRef<HTMLCanvasElement>(null), film = useRef<Stage>(null), prac = usePractice()
  useEffect(() => { try { film.current = new Stage(canvas.current!, true) } catch { /* the till works without its picture */ } return () => { film.current?.dispose(); film.current = null } }, [])
  const cups = [...lines.map((l) => ({ flavours: see(l.flavours), count: scoopsFor(l.grams) })), ...(stage === 'open' && (filling || !lines.length) ? [{ flavours: see(picked), count: Math.max(Math.min(picked.length, 4), scoopsFor(tub.grams)) }] : [])]
  useEffect(() => { film.current?.order(cups, { z: 9.9, y: 2.5, look: .36, room: cups.length > 1 ? .76 : .92, side: cups.length > 1 ? .09 : .03 }) }, [cups.map((c) => c.flavours.map((f) => f.id) + '/' + c.count).join()])
  const star = (cup ? see(cup.flavours) : cups.flatMap((c) => c.flavours)).at(-1), set = star ? lookOf(star).set : REST
  useEffect(() => onSet(set), [set])

  const say = marking ? 'Tap what has run out' : cup ? `Changing cup ${open! + 1}` : paying ? (stage === 'cash' ? 'Taking cash' : sale.demo ? 'Waiting for their phone' : 'Waiting for the money') : done ? 'All done' : tub.need === 'take_off' && lines.length ? NEED.take_off + ' for the next one' : tub.need ? NEED[tub.need] : sale.typed !== null ? 'Ready, weight typed in' : 'Ready'
  const quiet = !prac.on && !sale.scale.online

  return (
    <main className="sell">
      <h1 className="sr">Sell</h1>
      <section className="view" aria-label="The cup">
        <Wall key={star?.id ?? 'rest'} words={[star?.name ?? 'Boomerang']} tall={.44} />
        <canvas ref={canvas} aria-hidden />
        <div className="now">
          <div>
            <p className="say" role="status">{say}</p>
            <p className="big grams" data-off={!tub.grams || paying || done || undefined}><Roll value={paying || done ? lines.reduce((n, l) => n + l.grams, 0) : tub.grams} /><small>g</small></p>
          </div>
          {stage === 'open' && <div className="do">
            <div className="row">
            {prac.on && <><Btn kind="glass" aria-pressed={prac.pouring} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); practice.pour(true) }} onPointerUp={() => practice.pour(false)} onPointerCancel={() => practice.pour(false)}
                onKeyDown={(e) => { if (e.key === ' ' && !e.repeat) { e.preventDefault(); practice.pour(true) } }} onKeyUp={() => practice.pour(false)}>Hold to scoop</Btn>
              <Btn kind="glass" onClick={() => practice.lift()} disabled={!prac.full}>Take it off</Btn></>}
              {quiet && sale.demo && <Btn kind="glass" onClick={() => practice.start()}><Weight size={20} />Practice scale</Btn>}
              {sale.typed !== null ? <Btn kind="glass" onClick={() => send('weight', { grams: null }, 'PUT')}><Scale size={20} />Use the scale</Btn>
                : (quiet || tub.need === 'unreadable' || owner && !sale.scale.test) && <Btn kind="glass" onClick={() => setAsking({ what: 'weight' })}><Keyboard size={20} />Type the weight</Btn>}
              <Btn kind="glass" onClick={onScan}><Camera size={20} />Identify it</Btn>
            </div>
          </div>}
        </div>
      </section>

      <section className="tray glass-box" aria-label="Flavours" data-shut={paying || undefined} data-marking={marking || undefined}>{menu.flavours.filter((f) => !f.hidden).map((f) => {
        const at = chosen.indexOf(f.id), look = lookOf(f).set
        return <button key={f.id} aria-pressed={at >= 0} data-out={f.sold_out || undefined} disabled={f.sold_out && !marking || paying || busy} style={{ '--set': look, '--on-set': inkOn(look) } as React.CSSProperties} onClick={(e) => tap(f, e.currentTarget)}>
          <Scoop f={f} /><span>{f.name}</span>{f.per100g && f.per100g !== menu.rate ? <span className="sr">{rupees(f.per100g)} for 100 g</span> : null}{at >= 0 && chosen.length > 1 && <i>{at + 1}</i>}</button>
      })}<button className="mark-out" aria-pressed={marking} onClick={() => setMarking(!marking)}><Ban size={26} strokeWidth={1.8} /><span>{marking ? 'Done' : 'Mark sold out'}</span></button></section>

      <aside className="till" aria-label="The bill">
        <Paper title={shop} side={done && sale.bill ? sale.bill.bill_no : `${rupees(menu.rate)} for 100 g`} rows={rows} total={sum} empty="Nothing weighed yet"
          stamp={done ? { text: sale.bill?.payment === 'demo' ? 'Demo' : 'Paid' } : undefined}
          onRow={stage === 'open' ? (i) => { setError(''); setOpen(open === i ? null : i) } : undefined} open={open}
          tools={(i) => <div className="row"><Btn size="s" onClick={() => setOpen(null)}>Keep it</Btn><Btn size="s" kind="bad" disabled={busy} onClick={() => setAsking({ what: 'remove', n: i })}>Remove cup</Btn></div>}
          foot={cup ? 'Tap flavours below to change this cup. Its weight stays.' : done && sale.bill?.payment === 'demo' ? 'Exhibition demo. No money was taken.' : undefined} />
        <div className="act">
          {sale.note && <p role="alert"><b>{sale.note}</b></p>}
          <Problem>{error}</Problem>
          {done && sale.bill ? <>
            {!!sale.bill.change_due && <p style={{ fontSize: 24 }}><b>Give back {rupees(sale.bill.change_due)}</b></p>}
            <div className="two"><Btn kind="glass" size="l" onClick={() => printBill(sale.bill!.id)}><Printer size={20} />Print</Btn><Btn kind="go" size="l" disabled={busy} onClick={() => clear()}>Next customer</Btn></div>
          </> : stage === 'cash' ? <>
            <p>How much did they give?</p>
            <div className="notes">{notes(sale.total).map((n) => <Btn key={n} kind="glass" size="l" disabled={busy} onClick={() => send('paid', { tendered: n })}>{n === sale.total ? 'Exact' : rupees(n)}</Btn>)}<Btn kind="glass" size="l" onClick={() => setAsking({ what: 'cash' })}>Other</Btn></div>
            <Btn kind="glass" disabled={busy} onClick={() => send('back')}><ArrowLeft size={20} />Change the order</Btn>
          </> : stage === 'qr' ? sale.demo ? <>
            <p>The QR is on the customer’s screen. The bill opens on their phone when they scan it.</p>
            <div className="two"><Btn kind="glass" size="l" disabled={busy} onClick={() => send('back')}><ArrowLeft size={20} />Back</Btn><Btn kind="go" size="l" disabled={busy} onClick={() => send('paid')}>Finish anyway</Btn></div>
          </> : <form className="ref" onSubmit={(e) => { e.preventDefault(); send('paid', { ref }) }}>
            <label htmlFor="ref"><b>Look at the shop’s own phone.</b> When {rupees(sale.total)} has arrived, type the last 4 digits of its UPI reference.</label>
            <input id="ref" className="input" inputMode="numeric" autoComplete="off" maxLength={4} value={ref} onChange={(e) => setRef(e.target.value.replace(/\D/g, ''))} />
            <div className="two"><Btn kind="glass" size="l" disabled={busy} onClick={() => send('back')}><ArrowLeft size={20} />Back</Btn><Btn type="submit" kind="go" size="l" disabled={busy || ref.length < 4}>Money received</Btn></div>
          </form> : <>
            {(filling || lines.length > 0) && <div className="row"><Btn kind="glass" size="s" disabled={!ready || busy} onClick={next}><Plus size={18} />Another cup</Btn><Btn kind="glass" size="s" disabled={busy} onClick={() => (sale.worth ? setAsking({ what: 'clear' }) : clear())}><X size={18} />Clear</Btn></div>}
            <div className="two"><Btn kind="glass" size="l" disabled={!canPay || busy} onClick={() => send('ask', { how: 'cash' })}>Cash</Btn><Btn kind="go" size="l" disabled={!canPay || busy} onClick={() => send('ask', { how: 'qr' })}><QrCode size={22} />Show QR</Btn></div>
          </>}
        </div>
      </aside>

      {asking?.what === 'weight' && <Amount title="Type the weight" note={`Only the ice cream${menu.cup ? `, without the ${menu.cup} g cup` : ''}. The owner can see that it was typed.`} unit="g" verb="Use this weight" max={4} onClose={() => setAsking(null)} onDone={(grams) => send('weight', { grams }, 'PUT').then(() => setAsking(null))} />}
      {asking?.what === 'cash' && <Amount title="Cash received" unit="₹" verb="Take the cash" max={6} onClose={() => setAsking(null)} onDone={(tendered) => send('paid', { tendered }).then(() => setAsking(null))} />}
      {asking?.what === 'clear' && <Why title="Clear this order?" note={`${rupees(sale.worth)} of ice cream was weighed. Why is it not being paid for?`} onClose={() => setAsking(null)} onPick={clear} />}
      {asking?.what === 'remove' && lines[asking.n] && <Why title={`Remove cup ${asking.n + 1}?`} note={`${lines[asking.n].names.join(', ')}, ${weigh(lines[asking.n].grams)}, ${rupees(lines[asking.n].price)}. Why?`} onClose={() => setAsking(null)} onPick={(why) => remove(asking.n, why)} />}
    </main>
  )
}

function Amount({ title, note, unit, verb, max, onClose, onDone }: { title: string; note?: string; unit: string; verb: string; max: number; onClose: () => void; onDone: (n: number) => void }) {
  const [v, setV] = useState('')
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (+v) onDone(+v) }}>
        {note && <p>{note}</p>}
        <p className="big" style={{ fontSize: 76, opacity: v ? 1 : .3 }}>{unit === '₹' && '₹'}{v || 0}{unit === 'g' && <small style={{ fontSize: 34 }}> g</small>}</p>
        <Pad value={v} onChange={setV} max={max} />
        <Btn type="submit" kind="go" size="l" disabled={!+v}>{verb}</Btn>
      </form>
    </Dialog>
  )
}
