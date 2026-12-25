import fs from 'node:fs'
import { N, read, rank, STRANGE, type Known } from '../boomerang-scoopos/web/src/eye/read.ts'
const ids: string[] = JSON.parse(fs.readFileSync('ids.json', 'utf8')), S = N * N * 4
const load = (f: string) => { const b = fs.readFileSync(f); return Array.from({ length: b.length / S }, (_, i) => read(new Uint8ClampedArray(b.subarray(i * S, i * S + S))).sig) }
const known: Known[] = load('s3_clean.raw').map((sig, i) => ({ id: ids[i], sig })).concat(load('s3_tests.raw').flatMap((sig, i) => (i % 8 < 5 ? [{ id: ids[i >> 3], sig }] : [])))
fs.writeFileSync('../boomerang-scoopos/web/src/eye/known.json', JSON.stringify(known)); console.log(known.length, fs.statSync('../boomerang-scoopos/web/src/eye/known.json').size)
// things that are not ice cream
const make = (fn: (x: number, y: number) => number[]) => { const p = new Uint8ClampedArray(S); for (let i = 0; i < N * N; i++) { const [r, g, b] = fn(i % N, i / N | 0); p.set([r, g, b, 255], i * 4) } return p }
const R = Math.random, odd: Record<string, Uint8ClampedArray> = { screen: make((x, y) => ((x >> 3) + (y >> 3)) % 2 ? [20, 30, 60] : [230, 235, 240]), sky: make((_, y) => [90 + y / 2, 150 + y / 2, 235]), jeans: make(() => { const v = R() * 40; return [40 + v, 60 + v, 110 + v] }), black: make(() => [12 + R() * 8, 12, 14]), leaf: make((x, y) => [40 + ((x * y) % 37), 110 + ((x + y) % 50), 30]), steel: make((x) => [150 + x / 4, 155 + x / 4, 160 + x / 4]) }
for (const [k, v] of Object.entries(odd)) { const m = rank(read(v).sig, known); console.log(k, m[0].id, m[0].d.toFixed(1), m[0].d > STRANGE ? 'refused' : 'ACCEPTED') }
