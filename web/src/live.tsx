import type { Lang } from './voice/lang'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

export type Level = 'ideal' | 'watch' | 'warning' | 'critical'
export type Role = 'owner' | 'staff'
export type User = { id: number; name: string; role: Role }
export type Device = { id: string; name: string; kind: 'cabinet' | 'freezer'; temp_c?: number; level?: Level; door_open?: boolean; history?: number[]; online: boolean }
export type Incident = { id: number; ts: number; kind: string; checkpoint: string; severity: 'warning' | 'critical'; title: string; detail: string; snapshot: number; status: 'open' | 'confirmed' | 'dismissed'; source: string; amount: number; staff_id: number | null }
export type Checkpoint = { key: string; name: string; weight: number; passes: number; checks: number; score: number | null }
export type Report = {
  generated: number; total: number | null; checkpoints: Checkpoint[]
  trend: { date: string; label: string; score: number | null; sample: boolean }[]
  kpis: { customers: number; orders: number; sales: number; upsell_pct: number | null; billing_match: number | null; leakage: number; cold_chain: number | null; hospitality: number | null }
  incidents: Incident[]
}
export type Item = { label: string; price: number; qty?: number; flavours?: string[]; weigh?: boolean; est_g?: number }
export type Order = { id: number; ts: number; items: Item[]; total: number; token: number; phone: string | null; source: string; visits?: number; reward_due?: boolean }
export type BillRow = { id: number; ts: number; bill_no: string; total: number; payment: string; status: 'paid' | 'void'; phone: string | null; label: string }
export type Handover = { id: number; label: string; est: number; due: number; status: 'pending' | 'verified' | 'unbilled'; bill_total: number | null }
export type Zone = { x: number; y: number; w: number; h: number }
export type ListStatus = Record<'opening' | 'closing', { due: number; complete: boolean; items: { text: string; done: boolean; by: string | null }[] }>
export type Outbox = { queued: number; sent: number; failed: number; recent_failed: { id: number; ts: number; channel: string; kind: string; error: string }[] }
export type DemoState = { done: number; running: number; busy: boolean; titles: string[]; views: string[]; goto?: string }
export type State = {
  now: number; devices: Device[]; queue: Order[]; bills: BillRow[]; handovers: Handover[]; inside: number; zone: Zone; report: Report
  checklists: ListStatus; outbox: Outbox; channels: Record<string, boolean>; mic: boolean; staff: { id: number; name: string; role: Role }[]
  demo: DemoState | null; cart: Cart; camera: { source: 'webcam' | 'rtsp'; connected: boolean }
}
export type CartItem = { label: string; price: number; flavours: string[]; container: string; toppings: string[] }
export type Cart = { items: CartItem[]; total: number; avoid: string[]; lang?: 'en' | 'hi'; can_undo?: boolean }
export type Voice = { heard: string; reply: string; cards: string[]; tools: string[]; cart: Cart; order: { id: number; total: number; token: number } | null; lang?: 'en' | 'hi' }
export type Flavour = { id: string; name: string; price: number; color: string; vegan: boolean; allergens: string[]; note: string; tags: string[]; signature?: boolean; per100g?: number; image?: string | null }
export type Public = {
  brand: string; tagline: string; setup_needed: boolean; demo: boolean; user: User | null; roster: { id: number; name: string; role: Role }[] | null
  voice: { voice: string; voice_hi: string; speed: number; wake_phrase: string; hands_free: boolean }; hours: { open: string; close: string }
  whatsapp_bills: boolean; tax: { rate: number; inclusive: boolean }; sop: { listen: boolean; notice: string }
  payment: { upi_id: string; payee: string }; languages: Lang[]; default_lang: Lang; ui?: Record<string, Record<string, unknown>>; soldout: string[]; onboarding_done: boolean; loyalty: { every: number; reward: string }
  speech: { ears: boolean; voice: boolean; error: string; regional?: string[] }
}
export type Event = { type: string; data: any }

let onDenied: () => void = () => {}
export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const r = await fetch(path, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await r.json().catch(() => ({}))
  if (r.status === 401 && !path.startsWith('/api/auth/')) onDenied()
  if (!r.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Check the details and try again.')
  return data
}
export const send = api

type Ctx = {
  pub: Public | null; state: State | null; online: boolean; path: string; go: (p: string) => void
  on: (fn: (e: Event) => void) => () => void; refresh: () => Promise<void>; signOut: () => Promise<void>
  toast: (text: string, bad?: boolean) => void
}
const LiveCtx = createContext<Ctx>(null!)
export const useLive = () => useContext(LiveCtx)

export function useEvents(fn: (e: Event) => void) {
  const { on } = useLive()
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => on((e) => ref.current(e)), [on])
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const [pub, setPub] = useState<Public | null>(null)
  const [state, setState] = useState<State | null>(null)
  const [online, setOnline] = useState(true)
  const [sessionTick, setSessionTick] = useState(0)
  const [path, setPath] = useState(location.pathname)
  const [toasts, setToasts] = useState<{ id: number; text: string; bad: boolean }[]>([])
  const subs = useRef(new Set<(e: Event) => void>())
  const on = useCallback((fn: (e: Event) => void) => { subs.current.add(fn); return () => { subs.current.delete(fn) } }, [])
  const go = useCallback((p: string) => { if (p !== location.pathname) history.pushState(null, '', p); setPath(p); scrollTo(0, 0) }, [])
  const toast = useCallback((text: string, bad = false) => {
    const id = Math.random(); setToasts((t) => [...t, { id, text, bad }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), bad ? 7000 : 4000)
  }, [])

  const refresh = useCallback(async () => {
    try { setPub(await api('/api/public')); setOnline(true) } catch { setOnline(false) }
  }, [])
  onDenied = () => {
    setState(null)
    setPub((p) => (p ? { ...p, user: null } : p))
    setSessionTick((t) => t + 1)
    refresh()
  }
  const signOut = useCallback(async () => { await api('/api/auth/logout', {}).catch(() => {}); setState(null); await refresh(); go('/') }, [refresh, go])

  useEffect(() => { refresh() }, [refresh])
  useEffect(() => {
    const pop = () => setPath(location.pathname)
    addEventListener('popstate', pop)
    return () => removeEventListener('popstate', pop)
  }, [])

  const userId = pub?.user?.id
  useEffect(() => {
    if (!userId) return
    let ws: WebSocket, timer = 0, retry = 0, attempt = 0, closed = false
    const load = async () => { try { const s = await api<State>('/api/state'); if (!closed) setState(s) } catch { /* the socket shows outages */ } }
    const soon = () => { clearTimeout(timer); timer = window.setTimeout(load, 120) }
    const connect = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
      ws.onopen = () => { attempt = 0; setOnline(true); load() }
      ws.onmessage = (m) => {
        try {
          const e: Event = JSON.parse(m.data)
          if (e.type === 'temp') setState((s) => s && { ...s, devices: e.data })
          else {
            if (e.type === 'demo') setState((s) => s && { ...s, demo: { ...(s.demo as DemoState), ...e.data } })
            soon()
          }
          subs.current.forEach((fn) => fn(e))
        } catch { /* ignore malformed ws frame */ }
      }
      ws.onclose = () => {
        if (closed) return
        setOnline(false)
        const delay = Math.min(15000, 1500 * Math.pow(2, attempt++))
        retry = window.setTimeout(connect, delay)
      }
    }
    connect()
    return () => { closed = true; clearTimeout(timer); clearTimeout(retry); ws.close() }
  }, [userId, sessionTick])

  return (
    <LiveCtx.Provider value={{ pub, state, online, path, go, on, refresh, signOut, toast }}>
      {children}
      <div className="toasts" role="status" aria-live="polite">{toasts.map((t) => <div key={t.id} className={t.bad ? 'toast bad' : 'toast'}>{t.text}</div>)}</div>
    </LiveCtx.Provider>
  )
}

export const rupees = (n: number) => '₹' + n.toLocaleString('en-IN')
export const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
export const day = (ts: number) => new Date(ts * 1000).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
export const LEVEL_TEXT: Record<Level, string> = { ideal: 'Good', watch: 'Watch', warning: 'Too warm', critical: 'Critical' }
export const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()
