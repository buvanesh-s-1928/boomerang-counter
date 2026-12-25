// Measures the whole reader exactly as the app runs it. Open eyetest.html on the dev server; not part of the app.
import known from './known.json'
import { decide, look, SIDE, type Look } from './clip'
import { N, read } from './read'
const canvas = (n: number) => { const c = document.createElement('canvas'); c.width = c.height = n; return c.getContext('2d', { willReadFrequently: true })! }
async function check(big: Uint8ClampedArray, n = SIDE) {
  const a = canvas(n), b = canvas(N), c = canvas(SIDE); a.putImageData(new ImageData(new Uint8ClampedArray(big), n, n), 0, 0); b.imageSmoothingQuality = c.imageSmoothingQuality = 'high'; b.drawImage(a.canvas, 0, 0, N, N); c.drawImage(a.canvas, 0, 0, SIDE, SIDE)
  const t = performance.now(), v = await look(c.getImageData(0, 0, SIDE, SIDE).data), d = decide(read(b.getImageData(0, 0, N, N).data).sig, v, known as Look[])
  return { top: d.order.slice(0, 3).map((m) => m.id), chance: d.order[0].chance, strange: d.strange, model: !!v, ms: performance.now() - t }
}
/** Everything the reader thinks of several squares of one photo. */
async function squares(url: string, list: [number, number, number][]) {
  const i = await createImageBitmap(await (await fetch(url)).blob()), out = []
  for (const [s, cx, cy] of list) {
    const q = Math.min(i.width, i.height) * s, a = [Math.max(0, Math.min(i.width - q, i.width * cx - q / 2)), Math.max(0, Math.min(i.height - q, i.height * cy - q / 2)), q, q] as const, b = canvas(N), c = canvas(SIDE)
    b.imageSmoothingQuality = c.imageSmoothingQuality = 'high'; b.drawImage(i, ...a, 0, 0, N, N); c.drawImage(i, ...a, 0, 0, SIDE, SIDE)
    const v = await look(c.getImageData(0, 0, SIDE, SIDE).data), d = decide(read(b.getImageData(0, 0, N, N).data).sig, v, known as Look[])
    out.push({ near: d.near, strange: d.strange, z: Object.fromEntries(d.order.map((m) => [m.id, +m.z!.toFixed(2)])), d: Object.fromEntries(d.order.map((m) => [m.id, +m.d.toFixed(1)])) })
  }
  return out
}
Object.assign(window, { check, squares })
