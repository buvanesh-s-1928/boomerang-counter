export type Flavour = { id: string; name: string; color: string; per100g: number | null; sold_out: boolean; hidden: boolean; left?: number | null }
export type Need = 'take_off' | 'scale' | 'unreadable' | 'weight' | 'too_heavy' | 'flavour' | 'settling' | null
export type Line = { flavours: string[]; names: string[]; grams: number; rate: number; price: number; source: 'scale' | 'typed' | 'test' }
export type Sale = {
  stage: 'open' | 'qr' | 'cash' | 'done'
  tub: { flavours: string[]; grams: number; rate: number; price: number; source: Line['source']; need: Need }
  typed: number | null; lines: Line[]; total: number; demo: boolean
  bill: { id: number; bill_no: string; total: number; payment: Payment; tendered: number | null; change_due: number | null } | null
  scale: { online: boolean; test: boolean }
}
export type Payment = 'cash' | 'upi' | 'demo'
export type User = { id: number; name: string; role: 'owner' | 'staff' }
export type Me = { shop: string; new: boolean; user: User | null; people: User[] }
export type Menu = { flavours: Flavour[]; rate: number; voice: boolean; camera: { empty_s: number } }

export class Refused extends Error {
  constructor(message: string, public status: number) { super(message) }
}

export async function api<T = unknown>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  let r: Response
  try {
    r = await fetch(`/api/${path}`, {
      method, headers: body instanceof Blob || body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
    })
  } catch { throw new Refused('The counter computer is not answering. Check that Boomerang is running.', 0) }
  const data = await r.json().catch(() => null)
  if (!r.ok) {
    const d = data?.detail
    if (r.status === 401 && path !== 'login') dispatchEvent(new Event('signed-out'))
    throw new Refused(typeof d === 'string' ? d : 'Check what you typed and try again.', r.status)
  }
  return data as T
}

export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`
export const weigh = (g: number) => (g >= 1000 ? `${(g / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg` : `${g} g`)
export const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
export const isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
