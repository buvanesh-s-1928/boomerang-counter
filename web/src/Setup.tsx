import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { api, type User } from './api'
import { Dialog, Problem, useAct } from './ui'

type All = {
  shop: Record<'name' | 'address' | 'phone' | 'gstin' | 'fssai' | 'prefix' | 'footer', string>; tax: { rate: number; inclusive: boolean }
  weight: Record<'per100g' | 'min_g' | 'max_g' | 'tub_g', number>; pay: { demo: boolean; upi_id: string; payee: string }; phone: { url: string }
  mail: { host: string; port: number; user: string; sender: string }; camera: { empty_s: number }
  ready: { mail: boolean; voice: boolean; phone: { url: string; public: boolean } }; people: User[]
}
type Part = Exclude<keyof All, 'ready' | 'people'>

export default function Setup() {
  const [s, setS] = useState<All | null>(null)
  const load = () => api<All>('settings').then(setS).catch(() => {})
  useEffect(() => { load() }, [])
  if (!s) return null
  const text = (part: Part, k: string, label: string, more: object = {}) => <label>{label}<input name={k} defaultValue={String((s[part] as Record<string, unknown>)[k])} {...more} /></label>
  const num = (part: Part, k: string, label: string, more: object = {}) => text(part, k, label, { type: 'number', required: true, ...more })
  const at = { s, onSaved: setS }
  return (
    <main className="page setup">
      <h1>Settings</h1>
      <Section {...at} part="weight" title="Price and weight" about="The tub’s own weight is taken off before the price is worked out.">
        {num('weight', 'per100g', 'Price for 100 g, in rupees')}{num('weight', 'tub_g', 'Empty tub weight, in grams')}{num('weight', 'min_g', 'Smallest weight to sell, in grams')}{num('weight', 'max_g', 'Largest weight to sell, in grams')}
      </Section>
      <Section {...at} part="pay" title="Paying by QR" about="In demo mode, scanning the QR opens the bill on the customer’s phone and finishes the sale. No money moves, and the bill says so. Turn it off to show a real UPI QR for the exact amount.">
        <label className="tick"><input type="checkbox" name="demo" defaultChecked={s.pay.demo} />Demo mode</label>{text('pay', 'upi_id', 'UPI ID', { placeholder: 'name@bank' })}{text('pay', 'payee', 'Name on the UPI account')}
      </Section>
      <Section {...at} part="phone" title="Bills on phones" about={s.ready.phone.public ? `Phones open bills at ${s.ready.phone.url}` : `No public link is running, so only phones on this Wi-Fi can open a bill, at ${s.ready.phone.url}. Start one with scripts/link.py.`}>
        {text('phone', 'url', 'Your own web address, if you have one', { placeholder: 'Leave empty to use the link' })}
      </Section>
      <Section {...at} part="mail" title="Bills by email" about={s.ready.mail ? 'Ready. Customers can send their bill to themselves from their phone.' : 'Add the sending account and its app password. Until then, phones only show the bill.'} extra={<MailPassword onDone={load} />}>
        {text('mail', 'user', 'Email address', { type: 'email' })}{text('mail', 'host', 'Mail server')}{num('mail', 'port', 'Port')}
      </Section>
      <Section {...at} part="shop" title="Shop details" about="Printed on every bill.">
        {text('shop', 'name', 'Shop name', { required: true })}{text('shop', 'address', 'Address')}{text('shop', 'phone', 'Phone')}{text('shop', 'gstin', 'GSTIN')}{text('shop', 'fssai', 'FSSAI number')}{text('shop', 'prefix', 'Bill number starts with', { maxLength: 6 })}{text('shop', 'footer', 'Last line on the bill')}
      </Section>
      <Section {...at} part="tax" title="GST" about="Ask your CA for the right rate. It depends on how the ice cream is sold.">
        {num('tax', 'rate', 'GST, in percent', { step: 'any' })}<label className="tick"><input type="checkbox" name="inclusive" defaultChecked={s.tax.inclusive} />Prices already include GST</label>
      </Section>
      <Section {...at} part="camera" title="Counter camera" about="How long the counter can be empty before a photo is saved.">{num('camera', 'empty_s', 'Seconds')}</Section>
      <Sample />
      <People people={s.people} onChange={load} />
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
    <section className="part">
      <div><h2>{title}</h2><p className="hint">{about}</p></div>
      <div className="fields">
        <form className="fields" onSubmit={save} onChange={() => setSaved(false)}>{children}<Problem>{error}</Problem><button disabled={busy}>{saved ? 'Saved' : 'Save'}</button></form>
        {extra}
      </div>
    </section>
  )
}

function Sample() {
  const { busy, error, act } = useAct(), [said, setSaid] = useState('')
  return (
    <section className="part">
      <div><h2>Sample month</h2><p className="hint">Fills the last 30 days with made-up sales, so the owner’s pages have something to show. They are marked as samples, stay out of the export and never use a real bill number.</p></div>
      <div className="fields"><div className="row"><button disabled={busy} onClick={async () => { if (await act(() => api('sample', {}))) setSaid('Added. See Today, then 30 days.') }}>Add the sample month</button><button disabled={busy} onClick={async () => { if (await act(() => api('sample', undefined, 'DELETE'))) setSaid('Removed.') }}>Remove it</button></div><p role="status">{said}</p><Problem>{error}</Problem></div>
    </section>
  )
}

function MailPassword({ onDone }: { onDone: () => void }) {
  const [v, setV] = useState(''), { busy, error, act } = useAct()
  return (
    <form className="fields" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('settings/mail-password', { password: v }, 'PUT'))) { setV(''); onDone() } }}>
      <label>App password<input type="password" autoComplete="new-password" required value={v} onChange={(e) => setV(e.target.value)} /></label>
      <Problem>{error}</Problem><button disabled={busy || !v}>Save app password</button>
    </form>
  )
}

function People({ people, onChange }: { people: User[]; onChange: () => void }) {
  const [who, setWho] = useState<User | 'new' | null>(null), [f, setF] = useState({ name: '', pin: '', role: 'staff' }), { busy, error, act, setError } = useAct()
  const open = (w: User | 'new') => { setError(''); setF({ name: '', pin: '', role: 'staff' }); setWho(w) }
  const done = (ok: unknown) => { if (ok) { setWho(null); onChange() } }
  return (
    <section className="part">
      <div><h2>People</h2><p className="hint">Staff can sell, see bills and mark a flavour sold out. Everything else is for owners.</p></div>
      <div className="fields">
        <ul className="list">{people.map((p) => <li key={p.id}><button onClick={() => open(p)}><span>{p.name}<small>{p.role === 'owner' ? 'Owner' : 'Staff'}</small></span></button></li>)}</ul>
        <button onClick={() => open('new')}>Add a person</button>
      </div>
      {who && <Dialog title={who === 'new' ? 'Add a person' : who.name} onClose={() => setWho(null)}>
        <form className="fields" onSubmit={async (e) => { e.preventDefault(); done(await act(() => (who === 'new' ? api('people', f) : api(`people/${who.id}/pin`, { pin: f.pin }, 'PUT')))) }}>
          {who === 'new' && <><label>Name<input autoFocus required maxLength={40} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label>Role<select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="staff">Staff</option><option value="owner">Owner</option></select></label></>}
          <label>{who === 'new' ? 'PIN, 4 to 8 digits' : 'New PIN, 4 to 8 digits'}<input required type="password" inputMode="numeric" pattern="\d{4,8}" autoComplete="new-password" value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value })} /></label>
          <Problem>{error}</Problem>
          <button className="main" disabled={busy}>{who === 'new' ? 'Add person' : 'Change PIN'}</button>
          {who !== 'new' && <button type="button" disabled={busy} onClick={async () => done(await act(() => api(`people/${who.id}`, {}, 'DELETE')))}>Remove {who.name}</button>}
        </form>
      </Dialog>}
    </section>
  )
}
