import { decide, look, ONE_SCOOP, shut, SIDE, WHOLE, type Look } from './eye/clip'
import { cut, type Disc } from './eye/cup'
import type { Found } from './eye/cup.worker'
import { N, type Match, type Sig } from './eye/read'

/** One flavour found in the picture: where it is, what it looks like, and what it could be, best guess first. */
export type Item = Disc & { sig?: Sig; e?: string; order: Match[]; id: string }
export type Seen = { picture: ImageData; items: Item[] }

let finder: Worker | undefined, turn = 0
export const warm = () => (finder ??= new Worker(new URL('./eye/cup.worker.ts', import.meta.url), { type: 'module' }))
const find = (px: ImageData, book: Look[], close: boolean) => new Promise<Found>((ok) => {
  const w = warm(), id = ++turn, f = (e: MessageEvent<Found & { id: number }>) => { if (e.data.id === id) { w.removeEventListener('message', f); ok(e.data) } }
  w.addEventListener('message', f); w.postMessage({ id, px: px.data, w: px.width, h: px.height, book, close })
})

/** Works out every flavour in a picture. `close` means the ice cream already fills it, as it does in the camera's ring. */
export async function readCup(src: CanvasImageSource, w: number, h: number, book: Look[], close: boolean): Promise<Seen> {
  const k = Math.min(1, 480 / Math.min(w, h)), c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true })!
  c.width = Math.round(w * k); c.height = Math.round(h * k); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height)
  const { from, scoops } = await find(x.getImageData(0, 0, c.width, c.height), book, close), side = from.r, picture = x.getImageData(from.x, from.y, side, side), one = scoops.length === 1, items: Item[] = []
  for (const s of scoops) {
    const v = await look(cut({ px: picture.data, side }, s, SIDE)), said = decide(s.sig, v, book, one ? WHOLE : ONE_SCOOP)
    if (said.strange) continue
    const top = said.order[0], twin = items.find((i) => i.id === top.id)
    // two patches of the same flavour are one flavour; the bigger patch speaks for both
    if (twin) { if (s.r > twin.r) Object.assign(twin, { x: s.x, y: s.y, r: s.r }); continue }
    items.push({ x: s.x, y: s.y, r: s.r, sig: s.sig, e: v ? shut(v) : undefined, order: said.order, id: top.id })
  }
  return { picture, items: items.sort((a, b) => b.r - a.r) }
}

/** Gives every spot of the picture to the scoop it sits in, for the film. */
export function parts(items: Disc[]) {
  const group = new Uint8Array(N * N).fill(255), count = items.map(() => 1)
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    let best = 1.12, k = 255
    items.forEach((s, n) => { const d = Math.hypot((i + .5) / N - s.x, (j + .5) / N - s.y) / s.r; if (d < best) { best = d; k = n } })
    group[j * N + i] = k; if (k < 255) count[k]++
  }
  const all = count.reduce((a, b) => a + b, 0)
  return { group, shares: count.map((n) => n / all) }
}
