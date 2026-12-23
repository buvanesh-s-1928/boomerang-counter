import { useState } from 'react'
import { api, useLive } from './live'
import { Field, useAction } from './ui'

const STEPS = ['Your shop', 'GST', 'Payments', 'Reports', 'Team']

/** Five short steps for a new owner. Every step can be skipped and finished later in Settings. */
export default function Wizard({ cfg, onDone }: { cfg: any; onDone: () => void }) {
  const { toast, go, refresh } = useLive(), { busy, run } = useAction(toast)
  const [n, setN] = useState(0)
  const [f, setF] = useState({
    address: cfg?.brand.address ?? '', phone: cfg?.brand.phone ?? '', rate: String(cfg?.tax.rate ?? 5), gstin: cfg?.brand.gstin ?? '', confirmed: !!cfg?.tax.confirmed,
    upi: cfg?.payment.upi_id ?? '', whatsapp: cfg?.owner.whatsapp ?? '', email: cfg?.owner.email ?? '', staff: '', pin: '',
  })
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }))
  const save = (patch: object, extra?: () => Promise<unknown>) => run(async () => {
    await api('/api/settings', patch, 'PUT')
    if (extra) await extra()
    if (n < STEPS.length - 1) setN(n + 1)
    else { await api('/api/settings', { onboarding: { done: true } }, 'PUT'); await refresh(); onDone() }
  })
  const skip = () => (n < STEPS.length - 1 ? setN(n + 1) : save({ onboarding: { done: true } }))
  const steps = [
    () => save({ brand: { address: f.address, phone: f.phone } }),
    () => save({ brand: { gstin: f.gstin.toUpperCase() }, tax: { rate: Number(f.rate), confirmed: f.confirmed } }),
    () => save({ payment: { upi_id: f.upi.trim() } }),
    () => save({ owner: { whatsapp: f.whatsapp, email: f.email } }),
    () => save({}, async () => { if (f.staff.trim() && f.pin) await api('/api/team', { name: f.staff.trim(), pin: f.pin, role: 'staff' }) }),
  ]
  return (
    <section className="card wizard" aria-label="Setup">
      <div className="dots" aria-hidden>{STEPS.map((s, i) => <i key={s} className={i <= n ? 'on' : ''} />)}</div>
      <p className="mute" style={{ margin: 0 }}>Step {n + 1} of {STEPS.length}</p>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); steps[n]() }}>
        {n === 0 && <><h2>Tell customers where you are</h2><p className="mute">This prints on every bill.</p>
          <Field label="Shop address"><input value={f.address} onChange={(e) => set('address', e.target.value)} autoFocus /></Field>
          <Field label="Shop phone"><input value={f.phone} inputMode="tel" onChange={(e) => set('phone', e.target.value)} /></Field></>}
        {n === 1 && <><h2>Set your GST</h2><p className="mute">Ice cream is taxed differently if sold from a parlour or a restaurant. Ask your CA, then tick the box.</p>
          <Field label="GST rate (%)"><input value={f.rate} inputMode="decimal" onChange={(e) => set('rate', e.target.value)} /></Field>
          <Field label="GSTIN" hint="Leave empty if you are not registered."><input value={f.gstin} maxLength={15} onChange={(e) => set('gstin', e.target.value)} /></Field>
          <label className="check"><input type="checkbox" checked={f.confirmed} onChange={(e) => set('confirmed', e.target.checked)} />My CA has confirmed this rate</label></>}
        {n === 2 && <><h2>Get paid by UPI</h2><p className="mute">A QR code with this UPI ID shows at the counter. Money goes straight to your bank.</p>
          <Field label="Shop UPI ID" hint="Looks like boomerang@okbank. Scan it once with your own phone to check."><input value={f.upi} placeholder="shopname@bank" onChange={(e) => set('upi', e.target.value)} autoFocus /></Field></>}
        {n === 3 && <><h2>Where should we send your reports?</h2><p className="mute">A daily, weekly and monthly summary, and instant alerts. Connect WhatsApp or Telegram later in Settings; email works with your mail login.</p>
          <Field label="Your WhatsApp number"><input value={f.whatsapp} inputMode="tel" onChange={(e) => set('whatsapp', e.target.value)} autoFocus /></Field>
          <Field label="Your email"><input type="email" value={f.email} onChange={(e) => set('email', e.target.value)} /></Field></>}
        {n === 4 && <><h2>Add your first staff member</h2><p className="mute">They sign in at the counter with a PIN. Add more any time under Team.</p>
          <Field label="Name"><input value={f.staff} maxLength={40} onChange={(e) => set('staff', e.target.value)} autoFocus /></Field>
          <Field label="PIN" hint="4 to 8 digits."><input value={f.pin} type="password" inputMode="numeric" autoComplete="new-password" pattern="\d{4,8}" onChange={(e) => set('pin', e.target.value)} /></Field></>}
        <div className="row between"><button type="button" className="btn ghost" onClick={skip} disabled={busy}>Skip for now</button>
          <button className="btn primary" disabled={busy || (n === 4 && !!f.staff && !/^\d{4,8}$/.test(f.pin))}>{n === STEPS.length - 1 ? 'Finish' : 'Save and continue'}</button></div>
      </form>
      {n === STEPS.length - 1 && <p className="mute">After this: open the <a href="/counter" onClick={(e) => { e.preventDefault(); go('/counter') }}>counter</a> for staff.</p>}
    </section>
  )
}
