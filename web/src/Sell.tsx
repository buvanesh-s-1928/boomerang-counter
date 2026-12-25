import { useEffect, useMemo, useRef, useState } from 'react'
import { api, rupees, weigh, type Flavour, type Menu, type Sale } from './api'
import { listen } from './mic'
import { Backdrop } from './Customer'
import { inkOn, lookOf } from './film/looks'
import { scoopsFor, Stage } from './film/stage'
import { practice, usePractice } from './practice'
import { Dialog, Pad, Problem, Scoop, Scoops, useAct } from './ui'

const NEED = {
  take_off: 'Take the last tub off the scale', scale: 'The scale is not connected', unreadable: 'The scale can’t be read', weight: 'Set the tub on the scale',
  too_heavy: 'Too heavy for one bill', flavour: 'Tap the flavours in this tub', settling: 'Settling',
}

/** The notes a customer is likely to hand over for this total. */
const notes = (t: number) => [...new Set([t, ...[50, 100, 200, 500].map((n) => Math.ceil(t / n) * n)])].sort((a, b) => a - b)

export default function Sell({ sale, menu, onScan }: { sale: Sale; menu: Menu; onScan: () => void }) {
  const { busy, error, act, setError } = useAct()
  const [typing, setTyping] = useState(false), [cash, setCash] = useState(false)
  const by = useMemo(() => new Map(menu.flavours.map((f) => [f.id, f])), [menu])
  const { tub, stage } = sale
  // taps show at once; the server's answer follows a moment later
  const [picked, setPicked] = useState(tub.flavours)
  useEffect(() => setPicked(tub.flavours), [tub.flavours.join()])
  useEffect(() => { if (stage !== 'cash') setCash(false) }, [stage])

  const send = (path: string, body: unknown = {}, method = 'POST') => act(() => api(`sale/${path}`, body, method))
  // the next tub starts empty at once, so a quick tap can't carry the last tub's flavours over
  const next = () => act(async () => { await api('sale/tubs', {}); setPicked([]); practice.lift() })
  const pick = async (ids: string[]) => {
    if (ids.length > 4) return setError('A tub holds up to four flavours')
    setPicked(ids); setError('')
    try { await api('sale/flavours', { flavours: ids }, 'PUT') } catch (e) { setPicked(tub.flavours); setError((e as Error).message) }
  }
  const tap = (f: Flavour) => pick(picked.includes(f.id) ? picked.filter((x) => x !== f.id) : [...(stage === 'done' ? [] : picked), f.id])

  const locked = stage === 'qr' || stage === 'cash'
  const inTub = picked.map((id) => by.get(id)!).filter(Boolean)
  const ready = !tub.need, sum = sale.total + (ready ? tub.price : 0)
  const canPay = ready || (sale.lines.length > 0 && !picked.length)

  // the tub on the till is the same one the customer sees
  const canvas = useRef<HTMLCanvasElement>(null), film = useRef<Stage>(null), prac = usePractice()
  useEffect(() => { try { film.current = new Stage(canvas.current!, true) } catch { /* the till works without its picture */ } return () => { film.current?.dispose(); film.current = null } }, [])
  const shown = picked.length ? inTub : [...new Map(sale.lines.flatMap((l) => l.flavours).map((id) => [id, by.get(id)!])).values()].filter(Boolean)
  const count = Math.max(picked.length ? Math.min(picked.length, 4) : 0, scoopsFor(tub.grams + sale.lines.reduce((a, l) => a + l.grams, 0)))
  useEffect(() => { film.current?.tub(shown, count, { z: 8.4, y: 2.7, look: .56 }) }, [shown.map((f) => f.id).join(), count])
  const set = shown.length ? lookOf(shown.at(-1)!).set : '#DCE8F0', ink = inkOn(set)

  return (
    <main className="sell">
      <section className="case" aria-label="Flavours" data-locked={locked || undefined}>
        {menu.flavours.filter((f) => !f.hidden).map((f) => (
          <button key={f.id} className="pan" style={{ '--set': lookOf(f).set } as React.CSSProperties} aria-pressed={picked.includes(f.id)} disabled={f.sold_out || locked || busy} onClick={() => tap(f)}>
            <Scoop f={f} />
            <span>{f.name}{f.sold_out ? <i>Sold out</i> : f.per100g && f.per100g !== menu.rate ? <i>{rupees(f.per100g)}</i> : null}</span>
          </button>
        ))}
      </section>

      <aside className="till film" style={{ '--set': set, '--ink': ink } as React.CSSProperties}>
        <Backdrop set={set} />
        <canvas ref={canvas} aria-hidden />
        {!locked && stage !== 'done' && <p className="names">{inTub.length ? inTub.map((f) => <span key={f.id}>{f.name}</span>) : <span>{sale.lines.length ? 'Next tub' : 'Pick the flavours'}</span>}</p>}
        <div className="card">
        {stage === 'done' && sale.bill ? (
          <div className="after">
            <p className="big">{rupees(sale.bill.total)}</p>
            <p>{sale.bill.payment === 'cash' ? 'Paid in cash' : sale.bill.payment === 'upi' ? 'Paid by UPI' : 'Demo sale saved. No money taken.'}</p>
            {!!sale.bill.change_due && <p className="change">Give back {rupees(sale.bill.change_due)}</p>}
            <button onClick={() => printBill(sale.bill!.id)}>Print bill</button>
            <button className="main" disabled={busy} onClick={() => { practice.lift(); send('clear') }}>Next customer</button>
          </div>
        ) : locked ? (
          <div className="after">
            <p className="big">{rupees(sale.total)}</p>
            {stage === 'qr' ? <p>{sale.demo ? 'Waiting for the customer to scan' : 'The QR is on the customer’s screen. Check that the money has arrived.'}</p> : <p>How much did they give you?</p>}
            {stage === 'cash' && <div className="notes">{notes(sale.total).map((n) => <button key={n} disabled={busy} onClick={() => send('paid', { tendered: n })}>{n === sale.total ? 'Exact' : rupees(n)}</button>)}
              <button onClick={() => setCash(true)}>Other</button></div>}
            <Problem>{error}</Problem>
            <button disabled={busy} onClick={() => send('back')}>Back to the order</button>
            {stage === 'qr' && <button className="main" disabled={busy} onClick={() => send('paid')}>{sale.demo ? 'Finish without scanning' : 'Money received'}</button>}
          </div>
        ) : (
          <>
            {sale.lines.length > 0 && (
              <ul className="tubs">{sale.lines.map((l, i) => (
                <li key={i}><Scoops of={l.flavours.map((id) => by.get(id) ?? { id, color: '#EEEEEE' })} /><span>{l.names.join(', ')}<small>{weigh(l.grams)}</small></span><b>{rupees(l.price)}</b>
                  <button className="quiet" aria-label={`Remove ${l.names.join(', ')}`} onClick={() => send(`tubs/${i}`, {}, 'DELETE')}><svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d="m4 4 10 10M14 4 4 14" /></svg></button></li>
              ))}</ul>
            )}
            <div className="now">
              <div className="reading">
                <p className="big" data-off={tub.grams ? undefined : true}>{tub.grams}<small> g</small></p>
                <p className="big" data-off={tub.price && picked.length ? undefined : true}>{rupees(picked.length ? tub.price : 0)}</p>
              </div>
              <p className="need" role="status">{tub.need ? NEED[tub.need] : sale.typed !== null ? 'Weight typed in' : sale.scale.test ? 'Steady, from the practice scale' : 'Steady'}</p>
            </div>
            <Problem>{error}</Problem>
            {(prac.on || !sale.scale.online) && <div className="practice">{prac.on ? <>
              <button className="scoopit" aria-pressed={prac.pouring} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); practice.pour(true) }} onPointerUp={() => practice.pour(false)} onPointerCancel={() => practice.pour(false)}
                onKeyDown={(e) => { if (e.key === ' ' && !e.repeat) { e.preventDefault(); practice.pour(true) } }} onKeyUp={() => practice.pour(false)}>Hold to scoop</button>
              <button onClick={() => practice.lift()} disabled={!prac.full}>Empty</button></>
              : <button onClick={() => practice.start()}>Use the practice scale</button>}</div>}
            <div className="tools">
              <button className="quiet" onClick={onScan}>Scan flavour</button>
              {sale.typed === null ? <button className="quiet" onClick={() => setTyping(true)}>Type weight</button> : <button className="quiet" onClick={() => send('weight', { grams: null }, 'PUT')}>Use the scale</button>}
              {menu.voice && <Speak onHeard={async (h) => {
                if (h.flavours.length) await pick([...new Set([...picked, ...h.flavours])])
                if (h.command === 'next') await next()
                else if (h.command) await send(h.command === 'clear' ? 'clear' : 'ask', h.command === 'clear' ? {} : { how: h.command })
                if (!h.flavours.length && !h.command) setError(h.text ? `Heard “${h.text}”. Say a flavour’s name.` : 'Didn’t hear anything. Try again.')
              }} onError={setError} />}
              {(picked.length > 0 || sale.lines.length > 0) && <button className="quiet" onClick={() => send('clear')}>Clear</button>}
            </div>
            <button disabled={!ready || busy} onClick={next}>Add another tub</button>
            <div className="pay">
              <button disabled={!canPay || busy} onClick={() => send('ask', { how: 'cash' })}>Cash</button>
              <button className="main" disabled={!canPay || busy} onClick={() => send('ask', { how: 'qr' })}>Show QR{canPay ? ` for ${rupees(sum)}` : ''}</button>
            </div>
          </>
        )}
        </div>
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
        <p className="big centre" data-off={v ? undefined : true}>{unit === '₹' && '₹'}{v || 0}{unit === 'g' && <small> g</small>}</p>
        <Pad value={v} onChange={setV} max={max} />
        <button className="main" disabled={!+v}>{verb}</button>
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
  return <button className="quiet speak" aria-pressed={state === 'on'} onClick={go}><i ref={dot} />{state === 'on' ? 'Listening' : state === 'thinking' ? 'One moment' : 'Say it'}</button>
}
