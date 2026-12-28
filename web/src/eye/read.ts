/**
 * Reads ice cream from a picture: which colours it is made of, how they are spread, how rough it is and what pieces are in it.
 * Plain arithmetic on the picture's own pixels, so it runs in the browser and nothing leaves the counter.
 */
export const N = 128
export type Lab = [number, number, number]
/** Spreads of lightness and of two colour directions, roughness fine and coarse, and the share taken up by pieces. */
export type Sig = { l: number[]; a: number[]; b: number[]; t: number[]; p: number }
export type Swatch = { hex: string; lab: Lab; share: number }
export type Piece = { x: number; y: number; r: number; hex: string }
export type Reading = { sig: Sig; palette: Swatch[]; pieces: Piece[]; body: string; group: Uint8Array; inside: Uint8Array }

const lin = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 })
const f = (t: number) => (t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
export function toLab(r: number, g: number, b: number): Lab {
  const R = lin[r], G = lin[g], B = lin[b], x = f((.4124 * R + .3576 * G + .1805 * B) / .95047), y = f(.2126 * R + .7152 * G + .0722 * B), z = f((.0193 * R + .1192 * G + .9505 * B) / 1.08883)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}
const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
const quant = (v: Float32Array, n = 11) => { const s = v.slice().sort(); return Array.from({ length: n }, (_, i) => +s[Math.min(s.length - 1, Math.round((.03 + .94 * i / (n - 1)) * (s.length - 1)))].toFixed(2)) }

/** The average round every spot, by running sums, so a wide blur costs no more than a narrow one. */
function blur(src: Float32Array, r: number) {
  const run = (from: Float32Array, step: number, line: number) => {
    const out = new Float32Array(N * N)
    for (let k = 0; k < N; k++) {
      const o = k * line; let s = 0, n = 0
      for (let i = 0; i < r; i++) { s += from[o + i * step]; n++ }
      for (let i = 0; i < N; i++) { if (i + r < N) { s += from[o + (i + r) * step]; n++ } if (i - r - 1 >= 0) { s -= from[o + (i - r - 1) * step]; n-- } out[o + i * step] = s / n }
    }
    return out
  }
  return run(run(src, 1, N), N, 1)
}

/** `px` is an N by N picture with the ice cream filling the ring. */
export function read(px: Uint8ClampedArray): Reading { return work(px, true) as Reading }
/** Only the numbers used for comparing. Five times quicker, for looking at many patches of one picture. */
export const sign = (px: Uint8ClampedArray): Sig => work(px, false).sig!
function work(px: Uint8ClampedArray, full: boolean): Partial<Reading> {
  const L = new Float32Array(N * N), A = new Float32Array(N * N), B = new Float32Array(N * N), inside = new Uint8Array(N * N), at: number[] = []
  for (let i = 0; i < N * N; i++) {
    const [l, a, b] = toLab(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]); L[i] = l; A[i] = a; B[i] = b
    const x = (i % N) - N / 2 + .5, y = Math.floor(i / N) - N / 2 + .5
    if (x * x + y * y < (N * .47) ** 2) { inside[i] = 1; at.push(i) }
  }
  const take = (v: Float32Array) => Float32Array.from(at, (i) => v[i]), l = take(L), a = take(A), b = take(B)

  // the colours: groups of like pixels, started far apart so that a few dark chips still get a group of their own
  const ql = quant(l), seeds: Lab[] = [], group = new Uint8Array(N * N).fill(255); let palette: Swatch[] = []
  if (full) {
  const mid = (v: number[]) => v[5], qa = quant(a), qb = quant(b)
  seeds.push([mid(ql), mid(qa), mid(qb)])
  const near = (i: number, c: Lab[]) => { let best = 0, d = 1e9; for (let k = 0; k < c.length; k++) { const e = ((l[i] - c[k][0]) * .7) ** 2 + (a[i] - c[k][1]) ** 2 + (b[i] - c[k][2]) ** 2; if (e < d) { d = e; best = k } } return [best, d] }
  while (seeds.length < 5) { const d = Array.from(at, (_, i) => near(i, seeds)[1]), order = d.map((v, i) => [v, i]).sort((p, q) => q[0] - p[0]), i = order[Math.floor(order.length * .012)][1]; seeds.push([l[i], a[i], b[i]]) }
  const own = new Uint8Array(at.length); let sums: number[][] = []
  for (let turn = 0; turn < 9; turn++) {
    sums = seeds.map(() => [0, 0, 0, 0, 0, 0, 0])
    for (let i = 0; i < at.length; i++) { const k = near(i, seeds)[0], s = sums[k], p = at[i] * 4; own[i] = k; s[0] += l[i]; s[1] += a[i]; s[2] += b[i]; s[3]++; s[4] += px[p]; s[5] += px[p + 1]; s[6] += px[p + 2] }
    sums.forEach((s, k) => { if (s[3]) seeds[k] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]] })
  }
  const order = sums.map((s, k) => [s[3], k]).filter(([n]) => n > at.length * .008).sort((p, q) => q[0] - p[0]).map(([, k]) => k), rank = new Map(order.map((k, i) => [k, i]))
  palette = order.map((k) => ({ hex: hex(sums[k][4] / sums[k][3], sums[k][5] / sums[k][3], sums[k][6] / sums[k][3]), lab: seeds[k], share: sums[k][3] / at.length }))
  own.forEach((k, i) => { group[at[i]] = rank.get(k) ?? 0 })
  }

  // the pieces: spots that stand out from the ice cream round them
  const bl = blur(L, 11), ba = blur(A, 11), bb = blur(B, 11), sl = blur(L, 1), sa = blur(A, 1), sb = blur(B, 1), odd = new Uint8Array(N * N)
  for (const i of at) { const dl = sl[i] - bl[i], dc = Math.hypot(sa[i] - ba[i], sb[i] - bb[i]); odd[i] = dl < -16 || dc > 14 ? 1 : 0 }
  const pieces: (Piece & { n: number })[] = [], seen = new Uint8Array(N * N); let odds = 0
  for (const s of at) {
    if (!odd[s] || seen[s]) continue
    const todo = [s], got: number[] = []; seen[s] = 1
    while (todo.length) { const i = todo.pop()!; got.push(i); for (const j of [i - 1, i + 1, i - N, i + N]) if (odd[j] && !seen[j]) { seen[j] = 1; todo.push(j) } }
    if (got.length < 14 || got.length > at.length * .07) continue
    let x = 0, y = 0, r = 0, g = 0, u = 0; for (const i of got) { x += i % N; y += Math.floor(i / N); r += px[i * 4]; g += px[i * 4 + 1]; u += px[i * 4 + 2] }
    const n = got.length, far = Math.max(...got.map((i) => Math.hypot(i % N - x / n, Math.floor(i / N) - y / n)))
    if (n / (Math.PI * (far + .5) ** 2) < .22) continue                       // long thin marks are folds, not pieces
    odds += n; pieces.push({ x: x / n / N, y: y / n / N, r: (Math.sqrt(n / Math.PI) * 1.25 + 1.5) / N, hex: hex(r / n, g / n, u / n), n })
  }
  pieces.sort((p, q) => q.n - p.n)

  const rough = [1, 3].map((r) => { const s = blur(L, r); let v = 0; for (const i of at) v += Math.abs(L[i] - s[i]); return +(v / at.length).toFixed(3) })
  // colour measured against its own brightness stays the same in shade and in light
  const hue = (v: Float32Array) => quant(Float32Array.from(v, (x, i) => x / (l[i] + 16) * 100))
  return { sig: { l: ql, a: hue(a), b: hue(b), t: rough.map((v) => +(v / (ql[5] + 16) * 100).toFixed(3)), p: +(odds / at.length).toFixed(4) }, palette, pieces: pieces.slice(0, 9).map(({ n: _, ...p }) => p), body: palette[0]?.hex ?? '', group, inside }
}

/**
 * How unlike two readings are, part by part: the middle and the spread of each colour direction and of brightness, then roughness and pieces.
 * The weights were fitted on disturbed copies of the catalogue pictures (scripts/eye). Brightness weighs little, because every lamp changes it.
 */
export const WEIGHTS = [.112, .245, .645, 1.618, .177, 1.335, 0, .279, 70.4]
export function parts(p: Sig, q: Sig) {
  const m = (v: number[]) => v[5], w1 = (x: number[], y: number[]) => x.reduce((s, v, i) => s + Math.abs((v - m(x)) - (y[i] - m(y))), 0) / x.length
  return [Math.abs(m(p.a) - m(q.a)), Math.abs(m(p.b) - m(q.b)), w1(p.a, q.a), w1(p.b, q.b), Math.abs(m(p.l) - m(q.l)), w1(p.l, q.l), Math.abs(p.t[0] - q.t[0]), Math.abs(p.t[1] - q.t[1]), Math.abs(p.p - q.p)]
}
export const unlike = (p: Sig, q: Sig, w = WEIGHTS) => parts(p, q).reduce((s, v, i) => s + v * w[i], 0)

export type Known = { id: string; sig: Sig; taught?: boolean }
export type Match = { id: string; d: number; chance: number }
/** Every flavour, most alike first. A flavour taught at this counter is trusted over its catalogue picture. */
export function rank(sig: Sig, known: Known[], w = WEIGHTS): Match[] {
  const best = new Map<string, number>()
  for (const k of known) { const d = unlike(sig, k.sig, w) * (k.taught ? .8 : 1); if (d < (best.get(k.id) ?? 1e9)) best.set(k.id, d) }
  const all = [...best].map(([id, d]) => ({ id, d })).sort((x, y) => x.d - y.d), top = all[0]?.d ?? 0
  const odds = all.map((m) => Math.exp(-(m.d - top))), sum = odds.reduce((x, y) => x + y, 0)
  return all.map((m, i) => ({ ...m, chance: odds[i] / sum }))
}
