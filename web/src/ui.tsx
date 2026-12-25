import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Flavour } from './api'

export function Mark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
      <path d="M6 26.5 11.2 9.8Q12.7 5.4 17.1 6.9L27.6 10.8" stroke="currentColor" strokeWidth="6.6" strokeLinecap="round" />
    </svg>
  )
}

const OWN = new Set('almond blackcurrant brownie bubblegum butterscotch chai chikoo coconut coffee cookies dark fig guava hazelnut jamun kesarpista litchi mango mint oatmilk paan peanut rose saltedcaramel strawberry unicorn vanilla walnut'.split(' '))
export const hasPhoto = (id: string) => OWN.has(id)
/** One scoop, photographed on the 3D set. A flavour the owner added borrows the plainest scoop and tints it. */
export function Scoop({ f, className = '' }: { f: Pick<Flavour, 'id' | 'color'>; className?: string }) {
  if (OWN.has(f.id)) return <img className={`scoop ${className}`} src={`/scoops/${f.id}.webp`} alt="" draggable={false} />
  return <span className={`scoop own ${className}`} style={{ '--c': f.color } as CSSProperties}><img src="/scoops/coconut.webp" alt="" draggable={false} /></span>
}

/** A few scoops side by side, for lists. */
export const Scoops = ({ of }: { of: Pick<Flavour, 'id' | 'color'>[] }) => <span className="scoops">{of.map((f) => <Scoop key={f.id} f={f} />)}</span>

export function Pad({ value, onChange, max = 5 }: { value: string; onChange: (v: string) => void; max?: number }) {
  const press = (k: string) => onChange(k === 'back' ? value.slice(0, -1) : (value + k).slice(0, max))
  const now = useRef(press), el = useRef<HTMLDivElement>(null); now.current = press
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return
      if (/^\d$/.test(e.key)) now.current(e.key)
      if (e.key === 'Backspace') now.current('back')
      if (e.key === 'Enter' && (el.current?.contains(e.target as Node) || !(e.target as HTMLElement).closest('button'))) { e.preventDefault(); el.current?.closest('form')?.requestSubmit() }
    }
    addEventListener('keydown', key); return () => removeEventListener('keydown', key)
  }, [])
  return (
    <div className="pad" ref={el}>
      {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'back'].map((k, i) => k === '' ? <span key={i} /> : (
        <button key={i} type="button" onClick={() => press(k)} aria-label={k === 'back' ? 'Delete last digit' : k}>
          {k === 'back' ? <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5h11v14H9l-6-7z" /><path d="m12 9.5 5 5m0-5-5 5" /></svg> : k}
        </button>
      ))}
    </div>
  )
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current!; d.showModal(); (d.querySelector<HTMLElement>('input, select') ?? d).focus(); return () => d.close() }, [])
  return (
    <dialog ref={ref} tabIndex={-1} className={wide ? 'wide' : ''} onCancel={(e) => { e.preventDefault(); onClose() }} onClick={(e) => { if (e.target === ref.current) onClose() }} aria-label={title}>
      <div className="dialog">
        <header><h2>{title}</h2><button className="quiet" onClick={onClose}>Close</button></header>
        {children}
      </div>
    </dialog>
  )
}

/** Runs an action, holds the button while it works, and keeps what went wrong next to it. */
export function useAct() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const act = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (busy) return
    setBusy(true); setError('')
    try { return await fn() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return { busy, error, act, setError }
}

export const Problem = ({ children }: { children: ReactNode }) => (children ? <p className="problem" role="alert">{children}</p> : null)
