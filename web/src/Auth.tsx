import { useEffect, useState, type FormEvent } from 'react'
import { api, initials, useLive } from './live'
import { Logo } from './ui'

function Art({ title, line }: { title: string; line: string }) {
  const { pub } = useLive()
  return (
    <div className="art">
      <div className="brand"><Logo id="la" />{pub?.brand}</div>
      <div><h1>{title}</h1><p style={{ marginTop: 16 }}>{line}</p></div>
      <svg className="arc" viewBox="0 0 48 32" aria-hidden><path d="M3 25C9 6 33 1 45 13c-10-4-23-2-30 6-2 2-3.500 4.500-4 7L3 25Z" fill="#fff" /></svg>
    </div>
  )
}

export function Setup() {
  const { refresh, go } = useLive()
  const [f, setF] = useState({ shop: 'Boomerang Ice Creams', name: '', pin: '', again: '' })
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError('')
    if (f.pin !== f.again) return setError('The two PINs are different')
    setBusy(true)
    try { await api('/api/auth/setup', { shop: f.shop, name: f.name, pin: f.pin }); await refresh(); go('/owner') } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  return (
    <div className="auth">
      <Art title="Let’s open your shop’s books." line="One owner PIN to start. Staff, WhatsApp and reports come next, in Settings." />
      <div className="panel"><form className="box" onSubmit={submit}>
        <div><h2 style={{ fontSize: 28 }}>Set up your shop</h2><p className="mute">This takes under a minute.</p></div>
        <label className="field">Shop name<input value={f.shop} onChange={set('shop')} required maxLength={60} autoFocus /></label>
        <label className="field">Your name<input value={f.name} onChange={set('name')} required maxLength={40} placeholder="Owner’s name" autoComplete="off" /></label>
        <div className="cols2" style={{ gap: 12 }}>
          <label className="field">Choose a PIN<input value={f.pin} onChange={set('pin')} required inputMode="numeric" pattern="\d{4,8}" type="password" placeholder="4 to 8 digits" autoComplete="new-password" /></label>
          <label className="field">Repeat it<input value={f.again} onChange={set('again')} required inputMode="numeric" pattern="\d{4,8}" type="password" autoComplete="new-password" /></label>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary big" disabled={busy}>{busy ? 'Setting up…' : 'Create my shop'}</button>
      </form></div>
    </div>
  )
}

export function Login() {
  const { pub, refresh, go } = useLive()
  const [who, setWho] = useState<{ id: number; name: string } | null>(null)
  const [pin, setPin] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)

  const submit = async (p: string) => {
    if (!who || busy) return
    setBusy(true); setError('')
    try {
      const u = await api('/api/auth/login', { staff_id: who.id, pin: p })
      await refresh(); go(u.role === 'owner' ? '/owner' : '/counter')
    } catch (err) { setError((err as Error).message); setPin('') } finally { setBusy(false) }
  }
  const press = (d: string) => setPin((p) => { const n = (p + d).slice(0, 8); return n })
  useEffect(() => {
    if (!who) return
    const key = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1))
      else if (e.key === 'Enter') setPin((p) => { if (p.length >= 4) submit(p); return p })
      else if (e.key === 'Escape') { setWho(null); setPin('') }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  return (
    <div className="auth">
      <Art title={pub?.demo ? 'Pitch demo.' : 'Good to see you.'} line={pub?.tagline || 'Pick your name and enter your PIN.'} />
      <div className="panel"><div className="box">
        {!who ? <>
          <div><h2 style={{ fontSize: 28 }}>Who’s on shift?</h2>{pub?.demo && <p className="mute">Demo PINs: owner 1234, staff 1111.</p>}</div>
          <div className="people">{pub?.roster?.map((r) => <button key={r.id} className="person" onClick={() => setWho(r)}><span className="avatar">{initials(r.name)}</span>{r.name}<small className="mute">{r.role === 'owner' ? 'Owner' : 'Staff'}</small></button>)}</div>
        </> : <>
          <div className="row"><button className="btn ghost sm" onClick={() => { setWho(null); setPin(''); setError('') }}>← Back</button></div>
          <div><h2 style={{ fontSize: 28 }}>Hi, {who.name}</h2><p className="mute">Enter your PIN</p></div>
          <div className="pin" aria-label={`${pin.length} digits entered`}>{Array.from({ length: Math.max(4, pin.length) }, (_, i) => <i key={i} className={i < pin.length ? 'on' : ''} />)}</div>
          {error && <p className="error" role="alert" style={{ textAlign: 'center' }}>{error}</p>}
          <div className="pad">{['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => press(d)}>{d}</button>)}
            <button onClick={() => setPin((p) => p.slice(0, -1))} aria-label="Delete">⌫</button><button onClick={() => press('0')}>0</button>
            <button className="btn primary" style={{ background: 'var(--blue)', color: '#fff', borderColor: 'var(--blue)' }} disabled={pin.length < 4 || busy} onClick={() => submit(pin)}>Go</button></div>
        </>}
      </div></div>
    </div>
  )
}
