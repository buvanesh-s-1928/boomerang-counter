import { rupees } from './api'
import { Qr, useCustomer, type View } from './Customer'
import { inkOn, lookOf } from './film/looks'
import { Mark, Paper, type Row } from './ui'

/** The small screen beside the scale: the bill and its QR, nothing else. Flat colours and no movement, because the picture travels over a USB cable. */
export default function Bill() {
  const s = useCustomer(); if (!s) return <div className="slab" data-scene="idle"><Mark size={150} /></div>
  const filling = s.stage === 'open' && (s.tub.flavours.length > 0 || s.tub.grams > 0), last = (filling ? s.tub : s.lines.at(-1))?.flavours.at(-1), set = last ? lookOf(last).set : '#FFA51F', scene = s.stage !== 'open' ? s.stage : filling || s.lines.length ? 'fill' : 'idle'
  const rows: Row[] = [...s.lines, ...(filling ? [s.tub] : [])].map((l, i) => ({ names: l.flavours.map((f) => f.name), grams: l.grams, price: l.price, now: i >= s.lines.length && !s.tub.settled }))
  return (
    <div className="slab" data-scene={scene} style={{ '--set': set, '--ink': inkOn(set) } as React.CSSProperties}>
      {scene === 'idle' ? <><Mark size={150} /><p>Your bill<br />shows here</p></> : <>
        <Paper title={s.shop} rows={rows} total={s.stage === 'open' ? s.total + s.tub.price : s.total} empty="Pick your flavours" />
        <aside><Side s={s} grams={filling ? s.tub.grams : 0} /></aside></>}
    </div>
  )
}

function Side({ s, grams }: { s: View; grams: number }) {
  if (s.stage === 'open') return grams > 0 ? <><b className="huge">{grams}<small> g</small></b><p>{rupees(s.rate)} for 100 g</p></> : <p className="next">Next cup on the scale</p>
  if (s.stage === 'cash') return <><b className="huge">{rupees(s.total)}</b><p>Please pay at the counter</p></>
  if (s.stage === 'qr') return <>{s.qr && <Qr value={s.qr} />}<p>{s.demo ? 'Scan with your phone camera' : 'Scan with any UPI app'}</p></>
  return <><b className="ty">Thank you</b>{!!s.change && <p>Your change is {rupees(s.change)}</p>}{s.paid_by === 'demo' ? <p>Exhibition demo. No money was taken.</p> : s.qr && <><Qr value={s.qr} /><p>Scan to keep your bill</p></>}</>
}
