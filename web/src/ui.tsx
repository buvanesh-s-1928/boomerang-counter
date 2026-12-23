import { useEffect, useRef, useState, type ReactNode } from 'react'

/** The Boomerang mark: a boomerang that always comes back. */
export function Logo({ id = 'lg' }: { id?: string }) {
  return (
    <svg viewBox="0 0 48 32" aria-hidden>
      <defs><linearGradient id={id} x1="0" x2="1"><stop offset="0" stopColor="#0b8a74" /><stop offset="1" stopColor="#e23d78" /></linearGradient></defs>
      <path d="M3 25C9 6 33 1 45 13c-10-4-23-2-30 6-2 2-3.500 4.500-4 7L3 25Z" fill={`url(#${id})`} />
    </svg>
  )
}

export function Ring({ value, size = 168 }: { value: number | null; size?: number }) {
  const r = 52, c = 2 * Math.PI * r, v = value ?? 0
  const color = value === null ? 'var(--line)' : v >= 90 ? 'var(--mint)' : v >= 75 ? 'var(--blue)' : v >= 60 ? 'var(--mango)' : 'var(--red)'
  return (
    <div className="ring" style={{ width: size }}>
      <svg viewBox="0 0 120 120"><circle className="t" cx="60" cy="60" r={r} /><circle className="v" cx="60" cy="60" r={r} stroke={color} strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} /></svg>
      <div className="c"><b>{value ?? '–'}</b><span>out of 100</span></div>
    </div>
  )
}

export function Bar({ label, value, note }: { label: string; value: number | null; note?: string }) {
  const color = value === null ? 'var(--line)' : value >= 90 ? 'var(--mint)' : value >= 75 ? 'var(--blue)' : value >= 60 ? 'var(--mango)' : 'var(--red)'
  return (
    <div className="bar"><div className="row between"><span>{label}</span><b className="num">{value === null ? 'No checks yet' : value}</b></div>
      <div className="t"><div className="v" style={{ width: `${value ?? 0}%`, background: color }} /></div>{note && <small className="mute">{note}</small>}</div>
  )
}

export function Modal({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close() }, [open])
  return <dialog ref={ref} onClose={onClose}>{open && children}</dialog>
}

export function Field({ label, hint, children, wide }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return <label className={wide ? 'field wide' : 'field'}>{label}{children}{hint && <small>{hint}</small>}</label>
}

export function useNow(ms = 1000) {
  const [n, setN] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setN(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return n / 1000
}

/** Runs an async action and says what happened, in one place. */
export function useAction(toast: (t: string, bad?: boolean) => void) {
  const [busy, setBusy] = useState(false)
  const run = async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    setBusy(true)
    try { const r = await fn(); if (ok) toast(ok); return r } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  return { busy, run }
}
