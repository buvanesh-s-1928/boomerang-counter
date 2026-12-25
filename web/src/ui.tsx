import { CircleAlert, Delete, X } from 'lucide-react'
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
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

/** A full cup of one flavour. */
export const cupOf = (id: string) => `/tubs/${OWN.has(id) ? id : 'coconut'}.webp`

/** A few scoops side by side, for lists. */
export const Scoops = ({ of }: { of: Pick<Flavour, 'id' | 'color'>[] }) => <span className="scoops">{of.slice(0, 3).map((f) => <Scoop key={f.id} f={f} />)}</span>

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'plain' | 'ghost' | 'outline' | 'danger'; size?: 's' | 'm' | 'l'; icon?: boolean }
export const Btn = ({ kind = 'plain', size = 'm', icon, className = '', type = 'button', ...p }: BtnProps) => <button type={type} className={`btn ${className}`} data-kind={kind} data-size={size} data-icon={icon || undefined} {...p} />

export const Field = ({ label, help, children }: { label: string; help?: string; children: ReactNode }) => <label className="field"><span>{label}</span>{children}{help && <span className="help">{help}</span>}</label>
export const Panel = ({ title, side, children, className = '' }: { title?: string; side?: ReactNode; children: ReactNode; className?: string }) => <section className={`panel ${className}`}>{(title || side) && <header>{title && <h2>{title}</h2>}{side}</header>}{children}</section>
export const Badge = ({ tone, children }: { tone?: 'good' | 'warn' | 'bad'; children: ReactNode }) => <span className="badge" data-tone={tone}>{children}</span>
export const Empty = ({ pic, title, children, action }: { pic?: string; title: string; children?: ReactNode; action?: ReactNode }) => <div className="empty">{pic && <img src={`/tubs/${pic}.webp`} alt="" />}<h3>{title}</h3>{children && <p>{children}</p>}{action}</div>
export const Seg = <T extends string>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) => <div className="seg" role="group" aria-label={label}>{options.map(([v, name]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{name}</button>)}</div>

/** Bars for one measure over time. The best one is named; touching another names that one instead. */
export function Chart({ bars, format, label }: { bars: { key: string | number; axis?: string; name: string; value: number }[]; format: (n: number) => string; label: string }) {
  const [at, setAt] = useState<number | null>(null)
  const peak = Math.max(1, ...bars.map((b) => b.value)), unit = 10 ** Math.floor(Math.log10(peak)), top = [1, 2, 3, 4, 5, 6, 8, 10].map((n) => n * unit).find((n) => n >= peak)!
  const best = bars.findIndex((b) => b.value === peak), on = at ?? best
  return (
    <>
      <div className="chart" role="img" aria-label={label} onPointerLeave={() => setAt(null)}>
        {[top, top / 2, 0].map((v) => <div key={v} className="grid" style={{ bottom: `calc(26px + (100% - 56px) * ${v / top})` }}><span>{format(v)}</span></div>)}
        <div className="bars" data-on={at !== null || undefined}>{bars.map((b, i) => <div key={b.key} data-at={i === at || undefined} style={{ '--h': `${b.value / top * 100}%` } as CSSProperties} onPointerEnter={() => setAt(i)} onClick={() => setAt(i)}>
          {i === on && b.value > 0 && <b>{b.name}, {format(b.value)}</b>}<i style={{ height: `${b.value / top * 100}%`, animationDelay: `${i * 14}ms` }} />{b.axis && <span>{b.axis}</span>}</div>)}</div>
      </div>
      <table className="sr"><caption>{label}</caption><tbody>{bars.map((b) => <tr key={b.key}><th>{b.name}</th><td>{format(b.value)}</td></tr>)}</tbody></table>
    </>
  )
}

/** The best sellers, longest bar first. */
export const Rank = ({ of }: { of: { id: string; name: string; color: string; share: number; value: string }[] }) => (
  <ol className="rank">{of.map((f) => <li key={f.id}><Scoop f={f} /><div className="line"><span>{f.name}</span><i style={{ '--w': `${Math.max(2, f.share * 100)}%` } as CSSProperties} /></div><b>{f.value}</b></li>)}</ol>
)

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
          {k === 'back' ? <Delete size={28} strokeWidth={1.8} /> : k}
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
        <header><h2>{title}</h2><Btn kind="ghost" icon onClick={onClose} aria-label="Close"><X size={22} /></Btn></header>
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

export const Problem = ({ children }: { children: ReactNode }) => (children ? <p className="problem" role="alert"><CircleAlert size={18} /><span>{children}</span></p> : null)
