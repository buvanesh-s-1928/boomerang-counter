import { CircleAlert, Delete, X } from 'lucide-react'
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import { rupees, weigh, type Flavour } from './api'
import { hasPhoto } from './film/looks'

export function Mark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
      <path d="M6 26.5 11.2 9.8Q12.7 5.4 17.1 6.9L27.6 10.8" stroke="currentColor" strokeWidth="6.6" strokeLinecap="round" />
    </svg>
  )
}

type Look = Pick<Flavour, 'id' | 'color'>
/** One scoop, photographed on the 3D set. A flavour the owner added borrows the plainest scoop and tints it. */
export function Scoop({ f, className = '' }: { f: Look; className?: string }) {
  if (hasPhoto(f.id)) return <img className={`scoop ${className}`} src={`/scoops/${f.id}.webp`} alt="" draggable={false} />
  return <span className={`scoop own ${className}`} style={{ '--c': f.color } as CSSProperties}><img src="/scoops/coconut.webp" alt="" draggable={false} /></span>
}
/** A few scoops side by side, for lists. */
export const Scoops = ({ of }: { of: Look[] }) => <span className="scoops">{of.slice(0, 3).map((f) => <Scoop key={f.id} f={f} />)}</span>

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'go' | 'glass' | 'bad' | 'bare'; size?: 's' | 'l'; icon?: boolean }
export const Btn = ({ kind, size, icon, className = '', type = 'button', ...p }: BtnProps) => <button type={type} className={`btn ${className}`} data-kind={kind} data-size={size} data-icon={icon || undefined} {...p} />
export const Field = ({ label, help, children }: { label: string; help?: string; children: ReactNode }) => <label className="field"><span>{label}</span>{children}{help && <small>{help}</small>}</label>
export const Check = ({ label, help, ...p }: { label: string; help?: string } & React.InputHTMLAttributes<HTMLInputElement>) => <label className="check"><span>{label}{help && <small>{help}</small>}</span><input className="switch" type="checkbox" {...p} /></label>

/** The bill, as paper. The till, the customer's screen and the day's records all show this same strip. */
export type Row = { names: string[]; grams: number; rate?: number; price: number; now?: boolean }
export function Paper({ title, side, rows, total, empty, extra, foot, onRow, open, tools, stamp }: { title: string; side?: ReactNode; rows: Row[]; total: number; empty?: string; extra?: ReactNode; foot?: ReactNode; onRow?: (i: number) => void; open?: number | null; tools?: (i: number) => ReactNode; stamp?: { text: string; bad?: boolean } }) {
  const many = rows.length > 1, end = useRef<HTMLOListElement>(null)
  useEffect(() => { const e = end.current; if (e) e.scrollTop = e.scrollHeight }, [rows.length])
  return (
    <div className="paper"><div>
      <header><b>{title}</b>{side && <span>{side}</span>}</header>
      <ol ref={end}>{rows.length ? rows.map((r, i) => {
        const body = <><b>{r.names.join(', ') || 'Flavour not picked yet'}</b><span className="cost">{r.price ? rupees(r.price) : ''}</span><small>{many && `Cup ${i + 1}, `}{weigh(r.grams)}{r.rate ? ` at ${rupees(r.rate)} for 100 g` : ''}</small></>
        return <li key={i} data-now={r.now || undefined} data-open={open === i || undefined}>{onRow && !r.now ? <button aria-expanded={open === i} onClick={() => onRow(i)}>{body}</button> : body}{open === i && tools?.(i)}</li>
      }) : <li className="none">{empty}</li>}</ol>
      {extra}
      <p className="total"><span>{many ? `${rows.length} cups` : 'Total'}</span><span className="big">{rupees(total)}</span></p>
      {foot && <div className="foot">{foot}</div>}
      {stamp && <span className="stamp-paid" data-bad={stamp.bad || undefined}>{stamp.text}</span>}
    </div></div>
  )
}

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
  return <div className="pad" ref={el}>{['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'back'].map((k, i) => k === '' ? <span key={i} /> : <button key={i} type="button" onClick={() => press(k)} aria-label={k === 'back' ? 'Delete last digit' : k}>{k === 'back' ? <Delete size={27} strokeWidth={1.9} /> : k}</button>)}</div>
}

export function Dialog({ title, onClose, children, bare }: { title: string; onClose: () => void; children: ReactNode; bare?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current!; d.showModal(); (d.querySelector<HTMLElement>('input, select') ?? d).focus(); return () => d.close() }, [])
  return (
    <dialog ref={ref} tabIndex={-1} className={bare ? 'clear' : ''} onCancel={(e) => { e.preventDefault(); onClose() }} onClick={(e) => { if (e.target === ref.current) onClose() }} aria-label={title}>
      {bare ? children : <div className="dialog"><header><h2>{title}</h2><Btn kind="bare" icon onClick={onClose} aria-label="Close"><X size={23} /></Btn></header>{children}</div>}
    </dialog>
  )
}

/** Taking weighed ice cream off a bill always needs a reason. The owner sees it in the day's record. */
const WHY = [['left', 'The customer left'], ['mistake', 'Rung up by mistake'], ['wasted', 'Spilled or wasted'], ['test', 'Just testing']] as const
export const Why = ({ title, note, onClose, onPick }: { title: string; note: string; onClose: () => void; onPick: (why: string) => void }) => <Dialog title={title} onClose={onClose}><p>{note}</p><div className="why">{WHY.map(([k, name]) => <Btn key={k} onClick={() => onPick(k)}>{name}</Btn>)}</div></Dialog>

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
export const Problem = ({ children }: { children: ReactNode }) => (children ? <p className="problem" role="alert"><CircleAlert size={19} /><span>{children}</span></p> : null)

export function printBill(id: number) {
  document.getElementById('receipt')?.remove()
  const f = Object.assign(document.createElement('iframe'), { id: 'receipt', src: `/api/bills/${id}/receipt`, title: 'Receipt' })
  f.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden'
  f.onload = () => f.contentWindow!.print()
  document.body.append(f)
}
