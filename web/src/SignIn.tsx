import { useEffect, useState } from 'react'
import { api, type Me, type User } from './api'
import { Btn, Field, Mark, Pad, Problem, useAct } from './ui'

/** Two shelves of the freezer behind the door. */
const SHELVES = [
  [['rose', 'Rose Gulkand'], ['mint', 'Mint Choc Chip'], ['mango', 'Alphonso Mango']],
  [['brownie', 'Choco Brownie Fudge'], ['strawberry', 'Mahabaleshwar Strawberry'], ['kesarpista', 'Kesar Pista']],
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
      <div className="entry"><div className="stack"><Mark size={44} />{me.new ? <First onIn={enter} /> : <Pins me={me} onIn={enter} onDigits={setDigits} />}</div></div>
    </main>
  )
}

function Pins({ me, onIn, onDigits }: { me: Me; onIn: () => void; onDigits: (n: number) => void }) {
  const [who, setWho] = useState<User | null>(me.people.length === 1 ? me.people[0] : null), [pin, setPin] = useState('')
  const { busy, error, act } = useAct()
  useEffect(() => onDigits(pin.length), [pin])
  const enter = async (p: string) => { if (await act(() => api('login', { staff_id: who!.id, pin: p }))) onIn(); else setPin('') }
  if (!who) return <><div><h1>Who’s at the counter?</h1><p className="sub">Choose your name to sign in.</p></div><div className="who">{me.people.map((p) => <button key={p.id} onClick={() => setWho(p)}><span className="face">{p.name[0]}</span>{p.name}</button>)}</div></>
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (pin.length >= 4) enter(pin) }}>
      <div><h1>Hello, {who.name}</h1><p className="sub">Enter your PIN.</p></div>
      <p className="dots" aria-label={`${pin.length} digits entered`}>{Array.from({ length: Math.max(4, pin.length) }, (_, i) => <i key={i} data-on={i < pin.length || undefined} />)}</p>
      <Pad value={pin} onChange={setPin} max={8} />
      <Problem>{error}</Problem>
      <Btn type="submit" kind="primary" size="l" disabled={busy || pin.length < 4}>Sign in</Btn>
      {me.people.length > 1 && <Btn kind="ghost" onClick={() => { setWho(null); setPin('') }}>Not {who.name}?</Btn>}
    </form>
  )
}

function First({ onIn }: { onIn: () => void }) {
  const [f, setF] = useState({ shop: 'Boomerang Ice Creams', name: '', pin: '' })
  const { busy, error, act } = useAct()
  const field = (k: keyof typeof f) => ({ className: 'input', value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value }) })
  return (
    <form onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('first', f))) onIn() }}>
      <div><h1>Set up the shop</h1><p className="sub">You will be the owner. Add your team later in Settings.</p></div>
      <Field label="Shop name"><input required minLength={2} {...field('shop')} /></Field>
      <Field label="Your name"><input required {...field('name')} autoFocus /></Field>
      <Field label="Choose a PIN" help="4 to 8 digits"><input required type="password" inputMode="numeric" pattern="\d{4,8}" autoComplete="new-password" {...field('pin')} /></Field>
      <Problem>{error}</Problem>
      <Btn type="submit" kind="primary" size="l" disabled={busy}>Open the shop</Btn>
    </form>
  )
}
