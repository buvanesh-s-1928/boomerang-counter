import { useEffect, useRef, useState } from 'react'
import { api, type Me, type User } from './api'
import { inkOn, lookOf } from './film/looks'
import { Stage } from './film/stage'
import { Btn, Field, Mark, Pad, Problem, useAct } from './ui'
import { Backdrop, Wall } from './wall'

/** Every digit of the PIN is one more scoop in the cup. */
const SCOOPS = ['mango', 'jamun', 'mint', 'rose', 'kesarpista', 'dark', 'strawberry'].map((id) => ({ id, color: '#F6DDAA' }))
const SET = lookOf(SCOOPS[0]).set

export default function SignIn({ me, onIn }: { me: Me; onIn: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), stage = useRef<Stage>(null), [digits, setDigits] = useState(0), [narrow, setNarrow] = useState(innerWidth < 900)
  useEffect(() => {
    try { stage.current = new Stage(canvas.current!, true) } catch { /* signing in works without the picture */ }
    const f = () => setNarrow(innerWidth < 900); addEventListener('resize', f); return () => { removeEventListener('resize', f); stage.current?.dispose(); stage.current = null }
  }, [])
  useEffect(() => { stage.current?.order([{ flavours: SCOOPS, count: Math.min(7, digits) }], { side: narrow ? 0 : -.17, z: 8.8, y: 2.6, look: narrow ? -.6 : .62, room: .62 }) }, [digits, narrow])
  return (
    <main className="door" style={{ '--set': SET, '--ink': inkOn(SET) } as React.CSSProperties}>
      <Backdrop set={SET} />
      <Wall words={['Boomerang']} />
      <canvas ref={canvas} aria-hidden />
      <Mark size={40} className="mark" />
      <div className="entry glass-box">{me.new ? <First onIn={onIn} /> : <Pins me={me} onIn={onIn} onDigits={setDigits} />}</div>
    </main>
  )
}

function Pins({ me, onIn, onDigits }: { me: Me; onIn: () => void; onDigits: (n: number) => void }) {
  const [who, setWho] = useState<User | null>(me.people.length === 1 ? me.people[0] : null), [pin, setPin] = useState(''), { busy, error, act } = useAct()
  useEffect(() => onDigits(pin.length), [pin])
  const enter = async () => { if (await act(() => api('login', { staff_id: who!.id, pin }))) onIn(); else setPin('') }
  if (!who) return <div className="stack"><h1>Who’s at the counter?</h1><div className="who">{me.people.map((p) => <Btn key={p.id} kind="glass" size="l" onClick={() => setWho(p)}>{p.name}</Btn>)}</div></div>
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (pin.length >= 4) enter() }}>
      <h1>Hello, {who.name}</h1>
      <p className="dots" aria-label={`${pin.length} digits entered`}>{pin.length ? Array.from({ length: Math.max(4, pin.length) }, (_, i) => <i key={i} data-on={i < pin.length || undefined} />) : 'Enter your PIN'}</p>
      <Pad value={pin} onChange={setPin} max={8} />
      <Problem>{error}</Problem>
      <Btn type="submit" kind="go" size="l" disabled={busy || pin.length < 4}>Sign in</Btn>
      {me.people.length > 1 && <Btn kind="bare" onClick={() => { setWho(null); setPin('') }}>Not {who.name}?</Btn>}
    </form>
  )
}

function First({ onIn }: { onIn: () => void }) {
  const [f, setF] = useState({ shop: 'Boomerang Ice Creams', name: '', pin: '' }), { busy, error, act } = useAct()
  const field = (k: keyof typeof f) => ({ className: 'input', value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value }) })
  return (
    <form onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('first', f))) onIn() }}>
      <h1>Set up the shop</h1><p>You will be the owner. Add your team later in Settings.</p>
      <Field label="Shop name"><input required minLength={2} {...field('shop')} /></Field>
      <Field label="Your name"><input required {...field('name')} autoFocus /></Field>
      <Field label="Choose a PIN" help="4 to 8 digits, nothing easy like 1234"><input required type="password" inputMode="numeric" pattern="\d{4,8}" autoComplete="new-password" {...field('pin')} /></Field>
      <Problem>{error}</Problem>
      <Btn type="submit" kind="go" size="l" disabled={busy}>Open the shop</Btn>
    </form>
  )
}
