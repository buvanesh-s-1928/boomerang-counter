import * as THREE from 'three'
import { N } from '../eye/read'
import { seeded } from './scoop'

/**
 * A photograph taken apart. Every grain is one spot of the real picture and keeps its real colour:
 * first it sits where it was in the picture, then it joins the grains of its own scoop, then it helps build the cup.
 */
/** Which scoop each spot belongs to (255 is none of them), and how much of the ice cream each scoop is. */
export type Parts = { group: Uint8Array; shares: number[] }
export class Dust {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>
  /** b: sorted by colour. m: drawn together in the middle. c: built into the scoop. */
  readonly at = { b: 0, m: 0, c: 0, fade: 1 }
  /** Where each colour's ball ends up, as shares of the screen, so the page can write beside it. */
  readonly balls: { x: number; y: number; r: number }[]
  private time = 0

  constructor(px: Uint8ClampedArray, side: number, { group, shares }: Parts, radius: number, unit: number, wide: number) {
    const rnd = seeded(77), A: number[] = [], B: number[] = [], M: number[] = [], C: number[] = [], K: number[] = [], D: number[] = []
    const room = Math.min(wide * .8, 5.4), size = shares.map((s) => Math.cbrt(s) * .92), gap = .62, full = size.reduce((s, v) => s + v * 2, 0) + gap * (size.length - 1), fit = Math.min(1, room / full)
    let x = -full * fit / 2; const mid = size.map((v) => { const c = x + v * fit; x += (v * 2 + gap) * fit; return c }), high = wide ? wide : 1
    this.balls = mid.map((c, i) => ({ x: .5 + c / high, y: 0, r: size[i] * fit }))
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
      const u = (i + .5) / side * 2 - 1, v = (j + .5) / side * 2 - 1; if (u * u + v * v > .985) continue
      const cell = Math.min(N - 1, (j / side * N) | 0) * N + Math.min(N - 1, (i / side * N) | 0), k = group[cell], q = (j * side + i) * 4
      if (k === 255) continue
      A.push(u * radius, -v * radius, 0)
      const dir = new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1).normalize(), far = Math.pow(rnd(), .12)      // mostly on the outside, so a ball looks solid
      B.push(mid[k] + dir.x * far * size[k] * fit, .1 + dir.y * far * size[k] * fit, dir.z * far * size[k] * fit)
      D.push(dir.x, dir.y, dir.z)
      const out = .16 + Math.pow(rnd(), .5) * .62, turn = rnd() * 6.283; M.push(Math.cos(turn) * out, (rnd() - .5) * .22 * (1 - out), Math.sin(turn) * out)
      C.push(px[q] / 255, px[q + 1] / 255, px[q + 2] / 255); K.push(rnd(), k / Math.max(1, shares.length - 1), rnd())
    }
    const geo = new THREE.BufferGeometry(), put = (n: string, a: number[], s = 3) => geo.setAttribute(n, new THREE.BufferAttribute(new Float32Array(a), s))
    put('position', A); put('sorted', B); put('drawn', M); put('built', A.slice()); put('tint', C); put('luck', K); put('dir', D)
    this.points = new THREE.Points(geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: true, toneMapped: false,
      uniforms: { b: { value: 0 }, m: { value: 0 }, c: { value: 0 }, fade: { value: 1 }, time: { value: 0 }, grain: { value: radius * 2 / side * unit * 1.5 }, away: { value: 9 } },
      vertexShader: `attribute vec3 sorted, drawn, built, tint, luck, dir; uniform float b, m, c, time, grain, away; varying vec3 vTint; varying float vLit;
        float ease(float t){ t = clamp(t, 0., 1.); return t * t * t * (t * (t * 6. - 15.) + 10.); }
        void main(){
          float eb = ease(b * 1.9 - luck.x * .55 - luck.y * .35), em = ease(m * 1.5 - luck.x * .5), ec = ease(c * 1.5 - luck.x * .5);
          vec3 q = mix(position, sorted, eb); float arc = sin(3.14159 * eb);
          q += vec3(sin(luck.x * 40. + eb * 5.) * .34, cos(luck.z * 40. + eb * 4.) * .34, .9 + luck.z * .9) * arc;
          float s = time * (.5 + .5 * (1. - length(drawn.xz))) * 1.4; vec3 d = vec3(drawn.x * cos(s) - drawn.z * sin(s), drawn.y, drawn.x * sin(s) + drawn.z * cos(s));
          d = vec3(d.x, d.y * .9 + d.z * .42, d.z * .9 - d.y * .42);
          q = mix(q, d, em); q.y += sin(3.14159 * em) * (luck.z - .5) * .8;
          float t = 3.14159 * ec; q = mix(q, built, ec) + vec3(sin(t) * cos(luck.x * 6.3 + ec * 4.), sin(t) * .5, sin(t) * sin(luck.x * 6.3 + ec * 4.)) * .7;
          vTint = tint; vLit = mix(1., .72 + .42 * max(0., dot(dir, normalize(vec3(-.5, .75, .6)))), eb * (1. - em));   // the balls are lit from the same window as the ice cream
          vec4 v = modelViewMatrix * vec4(q, 1.); gl_Position = projectionMatrix * v; gl_PointSize = grain * (away / -v.z) * mix(mix(1., 1.75, eb), 1.15, max(em, ec));
        }`,
      fragmentShader: `uniform float fade; varying vec3 vTint; varying float vLit;
        void main(){ vec2 p = gl_PointCoord * 2. - 1.; float r = dot(p, p); if (r > 1.) discard; gl_FragColor = vec4(vTint * vLit, fade); }`.replace('dot(p, p)', 'p.x * p.x + p.y * p.y'),
    }))
    this.points.frustumCulled = false
  }
  /** Gives every grain a place on the finished scoop. */
  gather(g: THREE.BufferGeometry, turn: number) {
    const p = g.attributes.position, to = this.points.geometry.attributes.built as THREE.BufferAttribute, r = seeded(3), c = Math.cos(turn), s = Math.sin(turn)
    for (let i = 0; i < to.count; i++) { const k = (r() * p.count) | 0, x = p.getX(k) * 1.01, z = p.getZ(k) * 1.01; to.setXYZ(i, x * c + z * s, p.getY(k) * 1.01, z * c - x * s) }
    to.needsUpdate = true
  }
  turn(dt: number) { this.time += dt; const u = this.points.material.uniforms; u.b.value = this.at.b; u.m.value = this.at.m; u.c.value = this.at.c; u.fade.value = this.at.fade; u.time.value = this.time }
  dispose() { this.points.geometry.dispose(); this.points.material.dispose() }
}
