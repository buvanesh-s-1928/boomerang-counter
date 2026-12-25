import fs from 'node:fs'
import { N, parts, read, type Sig } from '../boomerang-scoopos/web/src/eye/read.ts'
const ids: string[] = JSON.parse(fs.readFileSync('ids.json', 'utf8')), S = N * N * 4
const load = (f: string) => { const b = fs.readFileSync(f); return Array.from({ length: b.length / S }, (_, i) => read(new Uint8ClampedArray(b.subarray(i * S, i * S + S))).sig) }
// what is known: the clean picture and four disturbed copies (from their own seed); fitted on seed 1, scored on seed 2
const know = load('s3_clean.raw').map((s, i) => ({ c: i, s })).concat(load('s3_tests.raw').flatMap((s, i) => (i % 8 < 5 ? [{ c: i >> 3, s }] : [])))
const cases = (p: string, half: boolean) => load(p + 'tests.raw').map((s, i) => ({ c: i >> 3, s })).concat(half ? load(p + 'right.raw').map((s, i) => ({ c: i, s })) : [])
const prep = (xs: { c: number; s: Sig }[], K = know) => xs.map((x) => ({ c: x.c, d: K.map((k) => ({ c: k.c, p: parts(x.s, k.s) })) }))
const train = prep(cases('s1_', true)), test = prep(cases('s2_', false)), half = prep(load('s2_right.raw').map((s, i) => ({ c: i, s })))
const run = (set: typeof train, w: number[]) => { let nll = 0, one = 0, three = 0, sure = 0, ok = 0; const ds: number[] = []
  for (const x of set) { const b = new Float64Array(28).fill(1e9); for (const k of x.d) { let d = 0; for (let i = 0; i < 9; i++) d += k.p[i] * w[i]; if (d < b[k.c]) b[k.c] = d } const top = Math.min(...b), o = [...b].map((v) => Math.exp(top - v)), z = o.reduce((p, q) => p + q, 0); nll -= Math.log(o[x.c] / z + 1e-9); const r = [...b].filter((v) => v < b[x.c]).length; if (!r) one++; if (r < 3) three++; if (1 / z > .7) { sure++; if (!r) ok++ } ds.push(top) }
  ds.sort((p, q) => p - q); return { nll: nll / set.length, one: one / set.length, three: three / set.length, sure: sure / set.length, ok: ok / Math.max(1, sure), far: ds[Math.floor(ds.length * .98)] } }
let w = [.5, .4, .5, .4, .1, .2, .3, .3, 10], best = run(train, w).nll; const t = Date.now(); let step = .5
while (Date.now() - t < 25000) { const k = Math.floor(Math.random() * 9), v = w.slice(); v[k] *= Math.exp((Math.random() - .5) * 2 * step); if (Math.random() < .3) { const j = Math.floor(Math.random() * 9); v[j] *= Math.exp((Math.random() - .5) * step) } const n = run(train, v).nll; if (n < best) { best = n; w = v } else step = Math.max(.12, step * .999) }
console.log('weights', w.map((v) => +v.toFixed(3)).join(', ')); for (const [n, s] of [['fitted on', train], ['new copies', test], ['half in shade', half]] as const) console.log(n, Object.entries(run(s, w)).map(([k, v]) => `${k} ${v.toFixed(2)}`).join('  '))
