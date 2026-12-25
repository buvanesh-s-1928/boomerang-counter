import data from './clip.json'
import { rank as byColour, type Known, type Match, type Sig } from './read'

/**
 * Two readers, one answer. CLIP, a ready-made model by OpenAI, knows what things look like and what they are called;
 * the colour reader in read.ts knows exactly which colours and pieces are there. Together they were right far more often than either alone.
 */
export type Look = Known & { e?: string }
export const SIDE = 224
const open = (s: string) => { const b = Int8Array.from(atob(s), (c) => c.charCodeAt(0) << 24 >> 24), n = Math.hypot(...b); return Float32Array.from(b, (v) => v / n) }
export const shut = (v: Float32Array) => { const top = Math.max(...v.map(Math.abs)); return btoa(Array.from(v, (x) => String.fromCharCode(Math.round(x / top * 127) & 255)).join('')) }
const dot = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }
const lean = data.lean as Record<string, number>, words = new Map(Object.entries(data.words).map(([k, v]) => [k, open(v)])), seen = new Map(Object.entries(data.seen).map(([k, v]) => [k, v.map(open)])), not = data.not.map(open)

let worker: Worker | undefined, ready: Promise<boolean> | undefined, turn = 0
export function wake() {
  return (ready ??= new Promise((ok) => {
    worker = new Worker(new URL('./clip.worker.ts', import.meta.url), { type: 'module' })
    worker.addEventListener('message', (e) => { if ('ready' in e.data) ok(e.data.ready) }); worker.addEventListener('error', () => ok(false))
  }))
}
export async function look(px: Uint8ClampedArray): Promise<Float32Array | null> {
  if (!(await wake())) return null
  const id = ++turn
  return new Promise((ok) => { const f = (e: MessageEvent) => { if (e.data.id === id) { worker!.removeEventListener('message', f); ok(e.data.v) } }; worker!.addEventListener('message', f); worker!.postMessage({ id, px }) })
}

export type Verdict = { order: (Match & { z?: number })[]; strange: boolean; near?: number }
export function decide(sig: Sig, v: Float32Array | null, book: Look[]): Verdict {
  const colour = byColour(sig, book), far = colour[0]?.d ?? 99
  if (!v) return { order: colour, strange: far > 20 }
  const own = new Map<string, Float32Array[]>(); for (const k of book) if (k.e) own.set(k.id, [...(own.get(k.id) ?? []), open(k.e)])
  const score = colour.map((m) => {
    const w = words.get(m.id), name = w ? dot(v, w) - lean[m.id] : 0, like = Math.max(.6, ...[...(seen.get(m.id) ?? []), ...(own.get(m.id) ?? [])].map((k) => dot(v, k)))
    return { ...m, z: 60 * name + 30 * like - .45 * m.d }
  }).sort((a, b) => b.z - a.z), odds = score.map((m) => Math.exp(m.z - score[0].z)), sum = odds.reduce((a, b) => a + b, 0)
  // not ice cream: closer to some other thing, and unlike every picture it knows (scripts/eye/strange.py measures this)
  const near = Math.max(...[...seen.values(), ...own.values()].flat().map((k) => dot(v, k)))
  const food = Math.max(...[...words.values()].map((w) => dot(v, w))), thing = Math.max(...not.map((w) => dot(v, w)))
  return { order: score.map((m, i) => ({ id: m.id, d: m.d, z: m.z, chance: odds[i] / sum })), strange: (food < thing && near < .86) || far > 32, near }
}
