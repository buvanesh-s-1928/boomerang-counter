import { scoops, type Disc, type Picture } from './cup'
import type { Known, Sig } from './read'

/** Looks for the scoops off the screen's own thread. A tall or wide photo is looked at in three places, and a small cup is looked at again from closer. */
export type Found = { from: Disc; scoops: (Disc & { sig: Sig; d: number })[] }
const sum = (f: Found) => f.scoops.reduce((n, s) => n + s.r * s.r * (22 - s.d), 0)
onmessage = (e: MessageEvent<{ id: number; px: Uint8ClampedArray; w: number; h: number; book: Known[]; close: boolean }>) => {
  const { id, px, w, h, book, close } = e.data, low = Math.min(w, h)
  const square = (x0: number, y0: number, side: number): Picture => { const out = new Uint8ClampedArray(side * side * 4); for (let y = 0; y < side; y++) out.set(px.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x0 + side) * 4), y * side * 4); return { px: out, side } }
  const look = (x0: number, y0: number, side: number): Found => ({ from: { x: x0, y: y0, r: side }, scoops: scoops(square(x0, y0, side), book) })
  const at = (k: number) => look(Math.round((w - low) * k), Math.round((h - low) * k), low), tall = Math.max(w, h) / low > 1.3
  let best = close ? at(.5) : (tall ? [at(.5), at(0), at(1)] : [at(.5)]).sort((a, b) => sum(b) - sum(a))[0]
  if (!close && best.scoops.length) {
    const s = best.scoops, x0 = Math.min(...s.map((p) => p.x - p.r)), x1 = Math.max(...s.map((p) => p.x + p.r)), y0 = Math.min(...s.map((p) => p.y - p.r)), y1 = Math.max(...s.map((p) => p.y + p.r)), size = Math.max(x1 - x0, y1 - y0) * 1.12
    if (size < .72) { const f = best.from, side = Math.max(120, Math.round(size * f.r)), cx = f.x + (x0 + x1) / 2 * f.r, cy = f.y + (y0 + y1) / 2 * f.r, near = look(Math.max(0, Math.min(w - side, Math.round(cx - side / 2))), Math.max(0, Math.min(h - side, Math.round(cy - side / 2))), side); if (near.scoops.length) best = near }
  }
  postMessage({ id, ...best })
}
