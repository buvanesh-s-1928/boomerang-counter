import { Plus, Scale } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { api, rupees, type Flavour, type Menu, type User } from './api'
import { inkOn, lookOf } from './film/looks'
import { Btn, Check, Dialog, Field, Problem, Scoop, useAct } from './ui'
import { useWatch } from './watch'

type All = {
  shop: Record<'name' | 'address' | 'phone' | 'gstin' | 'fssai' | 'prefix' | 'footer', string>; tax: { rate: number; inclusive: boolean }
  weight: Record<'per100g' | 'min_g' | 'max_g' | 'tub_g', number>; pay: { demo: boolean; upi_id: string; payee: string }; phone: { url: string }
  mail: { host: string; port: number; user: string; sender: string }
  ready: { mail: boolean; phone: { url: string; public: boolean } }; people: User[]
}
type Part = Exclude<keyof All, 'ready' | 'people'>

export default function Setup({ menu, rev, onSet }: { menu: Menu; rev: number; onSet: (set: string) => void }) {
  const [s, setS] = useState<All | null>(null), load = () => api<All>('settings').then(setS).catch(() => {}), cup = useAct()
  useEffect(() => { load() }, [rev]); useEffect(() => onSet('#DCE7EE'), [])
  if (!s) return null
  const text = (part: Part, k: string, label: string, more: React.InputHTMLAttributes<HTMLInputElement> & { help?: string } = {}) => { const { help, ...p } = more; return <Field label={label} help={help}><input className="input" name={k} key={String((s[part] as Record<string, unknown>)[k])} defaultValue={String((s[part] as Record<string, unknown>)[k])} {...p} /></Field> }
  const num = (part: Part, k: string, label: string, more: React.InputHTMLAttributes<HTMLInputElement> & { help?: string } = {}) => text(part, k, label, { type: 'number', step: 1, required: true, ...more }), at = { s, onSaved: setS }
  return (
    <main className="page">
      <h1>Settings</h1>
      <div className="set-up">
        <Flavours menu={menu} />
        <section className="box glass-box"><header><h2>Price and cup</h2></header>
          <Save {...at} part="weight">
            <div className="duo">{num('weight', 'per100g', 'Price for 100 g, in rupees')}{num('weight', 'tub_g', 'Empty cup, in grams')}</div>
            <div className="duo">{num('weight', 'min_g', 'Smallest sale, in grams')}{num('weight', 'max_g', 'Largest sale, in grams')}</div>
          </Save>
          <div className="under"><p>Put one empty cup on the scale, then press this. Its weight is taken off every sale.</p><Btn disabled={cup.busy} onClick={async () => { const r = await cup.act(() => api<All>('settings/cup', {})); if (r) setS(r) }}><Scale size={19} />Weigh the empty cup</Btn><Problem>{cup.error}</Problem></div>
        </section>
        <section className="box glass-box"><header><h2>Paying by QR</h2></header>
          <Save {...at} part="pay">
            <Check label="Demo mode" help="The bill opens on the phone and no money moves. Turn it off to show a real UPI QR for the exact amount." name="demo" defaultChecked={s.pay.demo} />
            <div className="duo">{text('pay', 'upi_id', 'UPI ID', { placeholder: 'name@bank' })}{text('pay', 'payee', 'Name on the account')}</div>
          </Save>
        </section>
        <PhoneWatch />
        <People people={s.people} onChange={load} />
        <section className="box glass-box"><header><h2>On the bill</h2></header>
          <Save {...at} part="shop">
            {text('shop', 'name', 'Shop name', { required: true })}{text('shop', 'address', 'Address')}<div className="duo">{text('shop', 'phone', 'Phone')}{text('shop', 'prefix', 'Bill numbers start with', { maxLength: 6 })}</div>
            <div className="duo">{text('shop', 'gstin', 'GSTIN')}{text('shop', 'fssai', 'FSSAI number')}</div>{text('shop', 'footer', 'Last line')}
          </Save>
          <div className="under"><Save {...at} part="tax">
            <p>Ask your CA for the right GST rate. It depends on how the ice cream is sold.</p>
            <div className="duo">{num('tax', 'rate', 'GST, in percent', { step: 'any' })}<Check label="Prices include GST" name="inclusive" defaultChecked={s.tax.inclusive} /></div>
          </Save></div>
        </section>
        <section className="box glass-box"><header><h2>Bills on phones and email</h2></header>
          <Save {...at} part="phone">{text('phone', 'url', 'Web address for phones', { placeholder: 'Leave empty to find it automatically', help: s.ready.phone.public ? `Phones open bills at ${s.ready.phone.url}` : `Only phones on this Wi-Fi can open a bill, at ${s.ready.phone.url}` })}</Save>
          <div className="under"><Save {...at} part="mail"><p>{s.ready.mail ? 'Email is ready. Customers can send the bill to themselves.' : 'Add the sending account and its app password to let customers email their bill.'}</p>{text('mail', 'user', 'Email address', { type: 'email' })}<div className="duo">{text('mail', 'host', 'Mail server')}{num('mail', 'port', 'Port')}</div></Save><MailPassword onDone={load} /></div>
        </section>
      </div>
    </main>
  )
}

function Save({ part, children, s, onSaved }: { part: Part; children: ReactNode; s: All; onSaved: (s: All) => void }) {
  const { busy, error, act } = useAct(), [state, setState] = useState<'same' | 'changed' | 'saved'>('same')
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget), was = s[part] as Record<string, unknown>
    const next = Object.fromEntries(Object.entries(was).filter(([k, v]) => typeof v === 'boolean' || f.has(k)).map(([k, v]) => [k, typeof v === 'boolean' ? f.has(k) : typeof v === 'number' ? Number(f.get(k)) : f.get(k)]))
    const r = await act(() => api<All>('settings', { [part]: next }, 'PATCH'))
    if (r) { onSaved(r); setState('saved') }
  }
  return <form onSubmit={save} onChange={() => setState('changed')}>{children}<Problem>{error}</Problem><Btn type="submit" kind={state === 'changed' ? 'go' : undefined} disabled={busy || state !== 'changed'}>{state === 'saved' ? 'Saved' : 'Save'}</Btn></form>
}

function Flavours({ menu }: { menu: Menu }) {
  const [on, setOn] = useState<Flavour | 'new' | null>(null), [f, setF] = useState({ name: '', color: '#F4C98B', price: '', sold: false, hidden: false }), [forget, setForget] = useState(false), { busy, error, act, setError } = useAct()
  const open = (x: Flavour | 'new') => { setError(''); setF(x === 'new' ? { name: '', color: '#F4C98B', price: '', sold: false, hidden: false } : { name: x.name, color: x.color, price: x.per100g ? String(x.per100g) : '', sold: x.sold_out, hidden: x.hidden }); setOn(x) }
  const save = async () => {
    const per100g = f.price ? +f.price : null
    if (await act(() => (on === 'new' ? api('menu', { name: f.name, color: f.color, per100g }) : api(`menu/${(on as Flavour).id}`, { name: f.name, color: f.color, per100g, sold_out: f.sold, hidden: f.hidden }, 'PATCH')))) setOn(null)
  }
  return (
    <section className="box glass-box wide"><header><h2>Flavours</h2><div className="row"><Btn size="s" onClick={() => setForget(true)}>Reset the camera’s learning</Btn><Btn size="s" onClick={() => open('new')}><Plus size={17} />Add a flavour</Btn></div></header>
      <div className="tray">{menu.flavours.map((x) => { const set = lookOf(x).set; return <button key={x.id} data-out={x.sold_out || x.hidden || undefined} style={{ '--set': set, '--on-set': inkOn(set) } as React.CSSProperties} onClick={() => open(x)}><Scoop f={x} /><span>{x.name}</span>{(x.hidden || x.sold_out || x.per100g) && <small>{x.hidden ? 'Hidden' : x.sold_out ? 'Sold out' : rupees(x.per100g!)}</small>}</button> })}</div>
      {on && <Dialog title={on === 'new' ? 'Add a flavour' : on.name} onClose={() => setOn(null)}><form onSubmit={(e) => { e.preventDefault(); save() }}>
        <Field label="Name"><input className="input" required maxLength={40} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Price for 100 g, in rupees" help={`Leave empty to use the shop price, ${rupees(menu.rate)}`}><input className="input" type="number" min={1} max={5000} value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
        {(on === 'new' || lookOf(on).base === on.color) && <Field label="Its colour"><input className="input" type="color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value.toUpperCase() })} /></Field>}
        {on !== 'new' && <><Check label="Sold out" checked={f.sold} onChange={(e) => setF({ ...f, sold: e.target.checked })} /><Check label="Hidden" help="Not sold any more. Old bills keep it." checked={f.hidden} onChange={(e) => setF({ ...f, hidden: e.target.checked })} /></>}
        <Problem>{error}</Problem><Btn type="submit" kind="go" size="l" disabled={busy}>{on === 'new' ? 'Add it' : 'Save'}</Btn></form></Dialog>}
      {forget && <Dialog title="Reset the camera’s learning?" onClose={() => setForget(false)}><p>It forgets every correction made at the counter and goes back to how it was on the first day. Use this if someone taught it wrong.</p><Problem>{error}</Problem><div className="row"><Btn onClick={() => setForget(false)}>Keep it</Btn><Btn kind="bad" disabled={busy} onClick={async () => { if (await act(() => api('eye', undefined, 'DELETE'))) setForget(false) }}>Reset it</Btn></div></Dialog>}
    </section>
  )
}

function PhoneWatch() {
  const w = useWatch(), video = useRef<HTMLVideoElement>(null)
  useEffect(() => { if (video.current) { video.current.srcObject = w.stream; if (w.stream) video.current.play().catch(() => {}) } }, [w.stream])
  return (
    <section className="box glass-box"><header><h2>Phone watch</h2>{w.on && <Btn size="s" onClick={w.stop}>Turn it off</Btn>}</header>
      <p>The webcam looks for one thing: a phone held in someone’s hand for several seconds. It keeps a photo for you to check, for a week. Nothing leaves this computer.</p>
      {w.on ? <div className="stack"><div className="watch-view"><video ref={video} muted playsInline />{w.phone && <i style={{ left: `${(1 - w.phone.x - w.phone.w) * 100}%`, top: `${w.phone.y * 100}%`, width: `${w.phone.w * 100}%`, height: `${w.phone.h * 100}%` }} />}</div>
        {w.cameras.length > 1 && <Field label="Camera"><select className="input" value={w.camera} onChange={(e) => w.start(e.target.value)}>{w.cameras.map((c, i) => <option key={c.deviceId} value={c.deviceId}>{c.label || `Camera ${i + 1}`}</option>)}</select></Field>}</div>
        : <><Btn disabled={w.starting} onClick={() => w.start()}>{w.starting ? 'Starting' : 'Turn it on'}</Btn><small className="tell">Tell your team it is on before you use it.</small></>}
      <Problem>{w.error}</Problem>
    </section>
  )
}

function MailPassword({ onDone }: { onDone: () => void }) {
  const [v, setV] = useState(''), { busy, error, act } = useAct()
  return <form className="under" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('settings/mail-password', { password: v }, 'PUT'))) { setV(''); onDone() } }}><Field label="App password"><input className="input" type="password" autoComplete="new-password" required value={v} onChange={(e) => setV(e.target.value)} /></Field><Problem>{error}</Problem><Btn type="submit" disabled={busy || !v}>Save the password</Btn></form>
}

function People({ people, onChange }: { people: User[]; onChange: () => void }) {
  const [who, setWho] = useState<User | 'new' | null>(null), [f, setF] = useState({ name: '', pin: '', role: 'staff' }), { busy, error, act, setError } = useAct()
  const open = (w: User | 'new') => { setError(''); setF({ name: '', pin: '', role: 'staff' }); setWho(w) }, done = (ok: unknown) => { if (ok) { setWho(null); onChange() } }
  return (
    <section className="box glass-box"><header><h2>People</h2><Btn size="s" onClick={() => open('new')}><Plus size={17} />Add a person</Btn></header>
      <p>Staff can sell, see the day’s bills, mark a flavour sold out and count the cash. The rest is for owners.</p>
      <ul className="lines">{people.map((p) => <li key={p.id}><button className="line" onClick={() => open(p)}><b>{p.name}</b><span /><small>{p.role === 'owner' ? 'Owner' : 'Staff'}</small></button></li>)}</ul>
      {who && <Dialog title={who === 'new' ? 'Add a person' : who.name} onClose={() => setWho(null)}>
        <form onSubmit={async (e) => { e.preventDefault(); done(await act(() => (who === 'new' ? api('people', f) : api(`people/${who.id}/pin`, { pin: f.pin }, 'PUT')))) }}>
          {who === 'new' && <><Field label="Name"><input className="input" autoFocus required maxLength={40} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Role"><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="staff">Staff</option><option value="owner">Owner</option></select></Field></>}
          <Field label={who === 'new' ? 'PIN' : 'New PIN'} help="4 to 8 digits, nothing easy like 1234"><input className="input" required type="password" inputMode="numeric" pattern="\d{4,8}" autoComplete="new-password" value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value })} /></Field>
          <Problem>{error}</Problem>
          <Btn type="submit" kind="go" size="l" disabled={busy}>{who === 'new' ? 'Add them' : 'Change the PIN'}</Btn>
          {who !== 'new' && <Btn kind="bad" disabled={busy} onClick={async () => done(await act(() => api(`people/${who.id}`, undefined, 'DELETE')))}>Remove {who.name}</Btn>}
        </form>
      </Dialog>}
    </section>
  )
}
