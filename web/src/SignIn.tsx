import { useEffect, useState } from 'react'
import { api, type Me, type User } from './api'
import { Mark, Pad, Problem, useAct } from './ui'

/** Two shelves of the freezer behind the door. */
const SHELVES = [
  [['rose', 'Rose Gulkand'], ['mint', 'Mint Choc Chip'], ['mango', 'Alphonso Mango'], ['cookies', 'Cookies and Cream'], ['jamun', 'Jamun Sorbet'], ['kesarpista', 'Kesar Pista']],
  [['brownie', 'Choco Brownie Fudge'], ['strawberry', 'Mahabaleshwar Strawberry'], ['coconut', 'Tender Coconut'], ['blackcurrant', 'Black Currant'], ['butterscotch', 'Butterscotch Crunch'], ['paan', 'Paan Delight']],
]
const Freezer = () => <div className="freezer" aria-hidden>{SHELVES.map((row, i) => <div className="rack" key={i}>{row.map(([id, name]) => <figure key={id}><img src={`/tubs/${id}.webp`} alt="" /><figcaption>{name}</figcaption></figure>)}</div>)}</div>

/** The freezer door. Its glass is frosted over, and every digit of the PIN wipes a little more of it clear. */
export default function SignIn({ me, onIn }: { me: Me; onIn: () => void }) {
  const [digits, setDigits] = useState(0), [open, setOpen] = useState(false)
  const enter = () => { setOpen(true); setTimeout(onIn, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900) }
  return (
    <main className="door" data-digits={Math.min(4, digits)} data-open={open || undefined}>
      <Freezer />
      <div className="frost" aria-hidden />
      <div className="entry"><Mark size={52} />{me.new ? <First onIn={enter} /> : <Pins me={me} onIn={enter} onDigits={setDigits} />}</div>
    </main>
  )
}

function Pins({ me, onIn, onDigits }: { me: Me; onIn: () => void; onDigits: (n: number) => void }) {
  const [who, setWho] = useState<User | null>(me.people.length === 1 ? me.people[0] : null), [pin, setPin] = useState('')
  const { busy, error, act } = useAct()
  useEffect(() => onDigits(pin.length), [pin])
  const enter = async (p: string) => { if (await act(() => api('login', { staff_id: who!.id, pin: p }))) onIn(); else setPin('') }
  return (
    <>
      {!who ? <><h1>Who’s at the counter?</h1><div className="people">{me.people.map((p) => <button key={p.id} onClick={() => setWho(p)}>{p.name}</button>)}</div></> : (
        <form onSubmit={(e) => { e.preventDefault(); if (pin.length >= 4) enter(pin) }}>
          <h1>Hello, {who.name}</h1>
          <p className="dots" aria-label={`${pin.length} digits entered`}>{pin ? [...pin].map((_, i) => <i key={i} />) : <span>Enter your PIN</span>}</p>
          <Pad value={pin} onChange={setPin} max={8} />
          <Problem>{error}</Problem>
          <button className="main" disabled={busy || pin.length < 4}>Sign in</button>
          {me.people.length > 1 && <button type="button" className="quiet" onClick={() => { setWho(null); setPin('') }}>Not {who.name}?</button>}
        </form>
      )}
    </>
  )
}

function First({ onIn }: { onIn: () => void }) {
  const [f, setF] = useState({ shop: 'Boomerang Ice Creams', name: '', pin: '' })
  const { busy, error, act } = useAct()
  const field = (k: keyof typeof f) => ({ value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value }) })
  return (
    <>
      <form className="fields" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('first', f))) onIn() }}>
        <h1>Set up the shop</h1>
        <label>Shop name<input required minLength={2} {...field('shop')} /></label>
        <label>Your name<input required {...field('name')} autoFocus /></label>
        <label>Choose a PIN, 4 to 8 digits<input required type="password" inputMode="numeric" pattern="\d{4,8}" autoComplete="new-password" {...field('pin')} /></label>
        <Problem>{error}</Problem>
        <button className="main" disabled={busy}>Open the shop</button>
      </form>
    </>
  )
}
