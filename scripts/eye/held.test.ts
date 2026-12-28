import { held, Held, type Box } from '../../web/src/held.ts'
import assert from 'node:assert'
const P: Box = { what: 'person', x: .3, y: .1, w: .4, h: .9 }, H: Box = { what: 'phone', x: .45, y: .5, w: .05, h: .1 }
assert(held([P, H])); assert(!held([H])); assert(!held([P, { ...H, x: .9 }])); assert(!held([P, { ...H, w: .4, h: .4 }]))
const run = (f: (i: number) => boolean, secs: number) => { const u = new Held(); let n = 0; for (let i = 0; i < secs * 2; i++) if (u.add(i * 500, f(i))) n++; return n }
assert.equal(run((i) => i < 4, 30), 0, 'a two second glance'); assert.equal(run((i) => i % 4 === 0, 60), 0, 'flicker'); assert.equal(run(() => true, 30), 1, 'one call'); assert.equal(run((i) => i % 5 !== 0, 30), 1, 'missed looks'); assert.equal(run(() => true, 130), 3); console.log('phone rules ok')
