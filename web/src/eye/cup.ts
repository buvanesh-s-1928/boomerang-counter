import { rank, sign, N, type Known, type Sig } from './read'

/**
 * Finds the scoops in a picture of a cup, one round patch for each flavour.
 * A patch that holds one flavour looks like a flavour it knows; a patch across two scoops looks like none of them.
 * So it tries round patches all over the picture and keeps the few that explain it best.
 */
export type Disc = { x: number; y: number; r: number }
export type Picture = { px: Uint8ClampedArray; side: number }
const DISCS: Disc[] = []
const spread = (r: number, step: number, far: number) => { for (let y = -far; y <= far + 1e-6; y += step) for (let x = -far; x <= far + 1e-6; x += step) if (Math.hypot(x, y) <= far + 1e-6) DISCS.push({ x: .5 + x, y: .5 + y, r }) }
spread(.44, 1, 0); spread(.35, .12, .12); spread(.27, .08, .24); spread(.2, .075, .3)
const G = 24, spots: [number, number][] = []
for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { const X = (x + .5) / G, Y = (y + .5) / G; if (Math.hypot(X - .5, Y - .5) < .47) spots.push([X, Y]) }
const under = (d: Disc) => spots.flatMap(([x, y], i) => (Math.hypot(x - d.x, y - d.y) < d.r ? [i] : []))
const cover = DISCS.map(under)

/** Cuts the patch out, `n` pixels wide. */
export function cut({ px, side }: Picture, d: Disc, n: number, grow = .94) {
  const out = new Uint8ClampedArray(n * n * 4), q = side * 2 * d.r * grow, x0 = side * d.x - q / 2, y0 = side * d.y - q / 2, sub = Math.max(1, Math.min(3, Math.round(q / n)))
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let r = 0, g = 0, b = 0
    for (let v = 0; v < sub; v++) for (let u = 0; u < sub; u++) { const X = Math.min(side - 1, Math.max(0, (x0 + (x + (u + .5) / sub) * q / n) | 0)), Y = Math.min(side - 1, Math.max(0, (y0 + (y + (v + .5) / sub) * q / n) | 0)), p = (Y * side + X) * 4; r += px[p]; g += px[p + 1]; b += px[p + 2] }
    const i = (y * n + x) * 4, k = sub * sub; out[i] = r / k; out[i + 1] = g / k; out[i + 2] = b / k; out[i + 3] = 255
  }
  return out
}

/** How much an unexplained spot costs, how much one more flavour costs, and how far patches may overlap. Fitted on made-up cups. */
export const RULES = { bare: 20, more: .35, lap: .35 }
export function scoops(pic: Picture, book: Known[], rules = RULES): (Disc & { sig: Sig; d: number })[] {
  const see = (d: Disc) => { const sig = sign(cut(pic, d, N)); return { ...d, sig, d: rank(sig, book)[0]?.d ?? 99 } }
  const all = DISCS.map(see), cost = new Float32Array(spots.length).fill(rules.bare), chosen: number[] = []
  while (chosen.length < 4) {
    let best = -1, most = 0
    all.forEach((p, j) => {
      if (chosen.includes(j)) return
      let gain = 0, over = 0
      for (const i of cover[j]) { if (cost[i] > p.d) gain += cost[i] - p.d; if (cost[i] < rules.bare) over++ }
      if (over / cover[j].length > rules.lap) return
      gain = gain / spots.length - rules.more
      if (gain > most) { most = gain; best = j }
    })
    if (best < 0) break
    chosen.push(best); for (const i of cover[best]) cost[i] = Math.min(cost[i], all[best].d)
  }
  // a small nudge puts each patch in the middle of its scoop
  return chosen.map((j) => { let p = all[j]; for (const [x, y, r] of [[.035, 0, 0], [-.035, 0, 0], [0, .035, 0], [0, -.035, 0], [0, 0, .03], [0, 0, -.03]]) { const t = see({ x: p.x + x, y: p.y + y, r: p.r + r }); if (t.d < p.d - .3) p = t } return p })
}
