import { Camera, CreditCard, FlaskConical, Mail, Scale, Store, Users } from 'lucide-react'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { api, type User } from './api'
import { Badge, Btn, Dialog, Field, Panel, Problem, useAct } from './ui'

type All = {
  shop: Record<'name' | 'address' | 'phone' | 'gstin' | 'fssai' | 'prefix' | 'footer', string>; tax: { rate: number; inclusive: boolean }
  weight: Record<'per100g' | 'min_g' | 'max_g' | 'tub_g', number>; pay: { demo: boolean; upi_id: string; payee: string }; phone: { url: string }
  mail: { host: string; port: number; user: string; sender: string }; camera: { empty_s: number }
  ready: { mail: boolean; voice: boolean; phone: { url: string; public: boolean } }; people: User[]
}
type Part = Exclude<keyof All, 'ready' | 'people'>

const TOPICS = [['price', 'Price and weight', Scale], ['pay', 'Payments', CreditCard], ['send', 'Phone and email', Mail], ['shop', 'Shop and GST', Store], ['people', 'People', Users], ['camera', 'Team camera', Camera], ['sample', 'Sample data', FlaskConical]] as const

export default function Setup() {
  const [topic, setTopic] = useState<typeof TOPICS[number][0]>('price')
  const [s, setS] = useState<All | null>(null)
  const load = () => api<All>('settings').then(setS).catch(() => {})
  useEffect(() => { load() }, [])
  if (!s) return null
  const text = (part: Part, k: string, label: string, more: object = {}) => <Field label={label}><input className="input" name={k} defaultValue={String((s[part] as Record<string, unknown>)[k])} {...more} /></Field>
  const num = (part: Part, k: string, label: string, more: object = {}) => text(part, k, label, { type: 'number', required: true, ...more })
  const at = { s, onSaved: setS }
  return (
    <main className="page setup">
      <header><div><h1>Settings</h1><p>Only owners see this page.</p></div></header>
      <nav className="topics" aria-label="Settings">{TOPICS.map(([id, name, Icon]) => <button key={id} aria-current={id === topic || undefined} onClick={() => setTopic(id)}><Icon size={20} strokeWidth={1.9} />{name}</button>)}</nav>
      <div className="stack" key={topic}>
      {topic === 'price' && <><Section {...at} part="weight" title="Price and weight" about="The cup’s own weight is taken off before the price is worked out.">
        <div className="two">{num('weight', 'per100g', 'Price for 100 g, in rupees')}{num('weight', 'tub_g', 'Empty cup, in grams')}{num('weight', 'min_g', 'Smallest sale, in grams')}{num('weight', 'max_g', 'Largest sale, in grams')}</div>
      </Section></>}
      {topic === 'pay' && <><Section {...at} part="pay" title="Paying by QR" about="In demo mode, scanning the QR opens the bill on the customer’s phone and finishes the sale. No money moves, and the bill says so. Turn it off to show a real UPI QR for the exact amount.">
        <label className="check"><input className="switch" type="checkbox" name="demo" defaultChecked={s.pay.demo} />Demo mode</label>{text('pay', 'upi_id', 'UPI ID', { placeholder: 'name@bank' })}{text('pay', 'payee', 'Name on the UPI account')}
      </Section></>}
      {topic === 'send' && <><Section {...at} part="phone" title="Bills on phones" about={s.ready.phone.public ? `Phones open bills at ${s.ready.phone.url}` : `No public link is running, so only phones on this Wi-Fi can open a bill, at ${s.ready.phone.url}. Start one with scripts/link.py.`}>
        {text('phone', 'url', 'Your own web address, if you have one', { placeholder: 'Leave empty to use the link' })}
      </Section>
      <Section {...at} part="mail" title="Bills by email" about={s.ready.mail ? 'Ready. Customers can send their bill to themselves from their phone.' : 'Add the sending account and its app password. Until then, phones only show the bill.'} extra={<MailPassword onDone={load} />}>
        {text('mail', 'user', 'Email address', { type: 'email' })}<div className="two">{text('mail', 'host', 'Mail server')}{num('mail', 'port', 'Port')}</div>
      </Section></>}
      {topic === 'shop' && <><Section {...at} part="shop" title="Shop details" about="Printed on every bill.">
        {text('shop', 'name', 'Shop name', { required: true })}{text('shop', 'address', 'Address')}<div className="two">{text('shop', 'phone', 'Phone')}{text('shop', 'gstin', 'GSTIN')}{text('shop', 'fssai', 'FSSAI number')}{text('shop', 'prefix', 'Bill number starts with', { maxLength: 6 })}</div>{text('shop', 'footer', 'Last line on the bill')}
      </Section>
      <Section {...at} part="tax" title="GST" about="Ask your CA for the right rate. It depends on how the ice cream is sold.">
        {num('tax', 'rate', 'GST, in percent', { step: 'any' })}<label className="check"><input className="switch" type="checkbox" name="inclusive" defaultChecked={s.tax.inclusive} />Prices already include GST</label>
      </Section></>}
      {topic === 'camera' && <><Section {...at} part="camera" title="Team camera" about="How long the counter can be empty before a photo is saved.">{num('camera', 'empty_s', 'Seconds')}</Section></>}
      {topic === 'sample' && <Sample />}
      {topic === 'people' && <People people={s.people} onChange={load} />}
      </div>
    </main>
  )
}

function Section({ part, title, about, children, extra, s, onSaved }: { part: Part; title: string; about: string; children: ReactNode; extra?: ReactNode; s: All; onSaved: (s: All) => void }) {
  const { busy, error, act } = useAct(), [saved, setSaved] = useState(false)
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget), was = s[part] as Record<string, unknown>
    const next = Object.fromEntries(Object.entries(was).filter(([k, v]) => typeof v === 'boolean' || f.has(k)).map(([k, v]) => [k, typeof v === 'boolean' ? f.has(k) : typeof v === 'number' ? Number(f.get(k)) : f.get(k)]))
    const r = await act(() => api<All>('settings', { [part]: next }, 'PATCH'))
    if (r) { onSaved(r); setSaved(true) }
  }
  return (
    <Panel><div className="part">
      <div><h2>{title}</h2><p>{about}</p></div>
      <div className="stack">
        <form onSubmit={save} onChange={() => setSaved(false)}>{children}<Problem>{error}</Problem><Btn type="submit" disabled={busy}>{saved ? 'Saved' : 'Save'}</Btn></form>
        {extra}
      </div>
    </div></Panel>
  )
}

function Sample() {
  const { busy, error, act } = useAct(), [said, setSaid] = useState('')
  return (
    <Panel><div className="part">
      <div><h2>Sample month</h2><p>Fills the last 30 days with made-up sales, so the owner’s pages have something to show. They are marked as samples, stay out of the export and never use a real bill number.</p></div>
      <div className="stack"><div className="row"><Btn disabled={busy} onClick={async () => { if (await act(() => api('sample', {}))) setSaid('Added. See Sales, then 30 days.') }}>Add the sample month</Btn><Btn kind="ghost" disabled={busy} onClick={async () => { if (await act(() => api('sample', undefined, 'DELETE'))) setSaid('Removed.') }}>Remove it</Btn></div>{said && <Badge tone="good">{said}</Badge>}<Problem>{error}</Problem></div>
    </div></Panel>
  )
}

function MailPassword({ onDone }: { onDone: () => void }) {
  const [v, setV] = useState(''), { busy, error, act } = useAct()
  return (
    <form onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('settings/mail-password', { password: v }, 'PUT'))) { setV(''); onDone() } }}>
      <Field label="App password"><input className="input" type="password" autoComplete="new-password" required value={v} onChange={(e) => setV(e.target.value)} /></Field>
      <Problem>{error}</Problem><Btn type="submit" disabled={busy || !v}>Save app password</Btn>
    </form>
  )
}

function People({ people, onChange }: { people: User[]; onChange: () => void }) {
  const [who, setWho] = useState<User | 'new' | null>(null), [f, setF] = useState({ name: '', pin: '', role: 'staff' }), { busy, error, act, setError } = useAct()
  const open = (w: User | 'new') => { setError(''); setF({ name: '', pin: '', role: 'staff' }); setWho(w) }
  const done = (ok: unknown) => { if (ok) { setWho(null); onChange() } }
  return (
    <Panel><div className="part">
      <div><h2>People</h2><p>Staff can sell, see bills and mark a flavour sold out. Everything else is for owners.</p></div>
      <div className="stack">
        <ul className="list">{people.map((p) => <li key={p.id}><button className="person" onClick={() => open(p)}><span className="face">{p.name[0]}</span><span>{p.name}<small>{p.role === 'owner' ? 'Owner' : 'Staff'}</small></span></button></li>)}</ul>
        <Btn onClick={() => open('new')}>Add a person</Btn>
      </div>
      {who && <Dialog title={who === 'new' ? 'Add a person' : who.name} onClose={() => setWho(null)}>
        <form onSubmit={async (e) => { e.preventDefault(); done(await act(() => (who === 'new' ? api('people', f) : api(`people/${who.id}/pin`, { pin: f.pin }, 'PUT')))) }}>
          {who === 'new' && <><Field label="Name"><input className="input" autoFocus required maxLength={40} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Role"><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="staff">Staff</option><option value="owner">Owner</option></select></Field></>}
          <Field label={who === 'new' ? 'PIN' : 'New PIN'} help="4 to 8 digits"><input className="input" required type="password" inputMode="numeric" pattern="\d{4,8}" autoComplete="new-password" value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value })} /></Field>
          <Problem>{error}</Problem>
          <Btn type="submit" kind="primary" size="l" disabled={busy}>{who === 'new' ? 'Add person' : 'Change PIN'}</Btn>
          {who !== 'new' && <Btn kind="danger" disabled={busy} onClick={async () => done(await act(() => api(`people/${who.id}`, {}, 'DELETE')))}>Remove {who.name}</Btn>}
        </form>
      </Dialog>}
    </div></Panel>
  )
}
