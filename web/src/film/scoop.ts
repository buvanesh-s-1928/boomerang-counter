import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { smallCard } from './card'
import type { Bit, LookOf } from './looks'

/** Ice cream, sculpted once and dressed in any flavour. */
const P = new Uint8Array(512), rnd = seeded(5)
{ const p = Array.from({ length: 256 }, (_, i) => i); for (let i = 255; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]] } for (let i = 0; i < 512; i++) P[i] = p[i & 255] }
export function seeded(s: number) { return () => ((s = (s * 16807) % 2147483647) / 2147483647) }
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10), mix = (a: number, b: number, t: number) => a + (b - a) * t
const grad = (h: number, x: number, y: number, z: number) => { h &= 15; const u = h < 8 ? x : y, v = h < 4 ? y : h === 12 || h === 14 ? x : z; return (h & 1 ? -u : u) + (h & 2 ? -v : v) }
function noise(x: number, y: number, z: number) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z); x -= X; y -= Y; z -= Z
  const u = fade(x), v = fade(y), w = fade(z), A = P[X & 255] + (Y & 255), B = P[(X + 1) & 255] + (Y & 255), a = P[A & 255] + (Z & 255), b = P[(A + 1) & 255] + (Z & 255), c = P[B & 255] + (Z & 255), d = P[(B + 1) & 255] + (Z & 255)
  return mix(mix(mix(grad(P[a & 255], x, y, z), grad(P[c & 255], x - 1, y, z), u), mix(grad(P[b & 255], x, y - 1, z), grad(P[d & 255], x - 1, y - 1, z), u), v),
    mix(mix(grad(P[(a + 1) & 255], x, y, z - 1), grad(P[(c + 1) & 255], x - 1, y, z - 1), u), mix(grad(P[(b + 1) & 255], x, y - 1, z - 1), grad(P[(d + 1) & 255], x - 1, y - 1, z - 1), u), v), w)
}
const fbm = (x: number, y: number, z: number, o = 4) => { let s = 0, a = .5; for (let i = 0; i < o; i++) { s += a * noise(x, y, z); x = x * 2.03 + 11.3; y = y * 2.03 + 4.7; z = z * 2.03 + 8.1; a *= .5 } return s }
const step = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

/** One scoop: a ball dragged out of the tub, so it carries long drag lines, torn patches, and a ragged skirt where it was cut off. */
export function sculpt(seed: number, detail = 1, skirt = 1): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.SphereGeometry(1, Math.round(560 * detail), Math.round(360 * detail))
  g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g, 1e-5)
  const pos = g.attributes.position, n = pos.count, fold = new Float32Array(n), k = seed * 13.7
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
    const bend = fbm(x * 1.2 + k, y * 1.2, z * 1.2, 3), rough = step(.0, .3, fbm(x * 1.7 - k, y * 1.9 + 5, z * 1.7, 3))
    const lines = 1 - Math.abs(noise(x * 1.5 + k + bend * 1.2, y * 5.6 + bend * 4.6 + x * 1.1, z * 1.5)) * 1.9          // the scoop's drag marks
    const lines2 = 1 - Math.abs(noise(x * 2.6 - k, y * 17 + bend * 13 + x * 2.4, z * 2.6)) * 2
    const torn = 1 - Math.abs(fbm(x * 4.4 + bend * 2, y * 6 + k, z * 4.4, 3)) * 3.2                                   // where it tore instead of sliding
    const pits = Math.max(0, noise(x * 15 + k, y * 15, z * 15) - .22)
    let h = bend * .13 + (Math.sqrt(Math.max(0, lines) + .04) - .7) * .055 + (lines2 - .5) * .009 + rough * (torn - .55) * .062 - rough * pits * .075 + fbm(x * 22, y * 25, z * 22, 2) * .007 * (.3 + rough)
    fold[i] = Math.min(1, Math.max(0, .5 + (lines - .62) * .55 + (lines2 - .55) * .16 + rough * (torn - .62) * .75 - rough * pits * 2.4))
    // the skirt
    const ang = Math.atan2(z, x), ring = Math.exp(-(((y + .66 + .06 * noise(Math.cos(ang) * 1.6 + k, Math.sin(ang) * 1.6, 3)) / .13) ** 2))
    const rag = .55 + 1.1 * fbm(Math.cos(ang) * 2.3 + k, Math.sin(ang) * 2.3, y * 2.5, 4) + .5 * Math.max(0, noise(Math.cos(ang) * 6, Math.sin(ang) * 6, k + y * 6))
    h += ring * rag * .3 * skirt
    const r = 1 + h, low = y < -.6 ? mix(y, -.78, step(-.6, -.98, y)) : y
    pos.setXYZ(i, x * r, low * (1 + h * .7), z * r)
  }
  g.setAttribute('fold', new THREE.BufferAttribute(fold, 1)); g.computeVertexNormals()
  return g
}

/** The same shape as plain arrays, so a worker can hand it over. */
export type Clay = { position: Float32Array; normal: Float32Array; fold: Float32Array; index: Uint32Array }
export const pack = (g: THREE.BufferGeometry): Clay => ({ position: g.attributes.position.array as Float32Array, normal: g.attributes.normal.array as Float32Array, fold: g.attributes.fold.array as Float32Array, index: new Uint32Array(g.index!.array) })
export function unpack(c: Clay) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(c.position, 3)); g.setAttribute('normal', new THREE.BufferAttribute(c.normal, 3)); g.setAttribute('fold', new THREE.BufferAttribute(c.fold, 1)); g.setIndex(new THREE.BufferAttribute(c.index, 1))
  return g
}

const shared = { crystals: null as THREE.DataTexture | null }
function crystals() {
  if (shared.crystals) return shared.crystals
  const n = 256, d = new Uint8Array(n * n * 4), r = seeded(9)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const t = (o: number) => { const f = o / n; const a = noise(x * f, y * f, o), b = noise((x - n) * f, y * f, o), c = noise(x * f, (y - n) * f, o), e = noise((x - n) * f, (y - n) * f, o), u = x / n, v = y / n; return mix(mix(a, b, u), mix(c, e, u), v) }
    const v = 128 + 90 * t(20) + 60 * t(44) + 34 * t(90) + (r() - .5) * 26, i = (y * n + x) * 4
    d[i] = d[i + 1] = d[i + 2] = Math.min(255, Math.max(0, v)); d[i + 3] = 255
  }
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true
  return (shared.crystals = t)
}

export type Cream = THREE.MeshPhysicalMaterial & { dress: (l: LookOf) => void; tints: Record<'uBase' | 'uDeep' | 'uRipple', { value: THREE.Color }> & { uMuch: { value: number } } }
/** Cream lets light in a little way: folds glow in their own deeper colour instead of going grey, and thin edges go pale. */
export function cream(l: LookOf): Cream {
  const m = new THREE.MeshPhysicalMaterial(smallCard() ? { roughness: .55, specularIntensity: .4 } : { roughness: .5, sheen: .12, sheenRoughness: .7, clearcoat: .16, clearcoatRoughness: .35, specularIntensity: .4 }) as Cream
  const u = { uBase: { value: new THREE.Color() }, uDeep: { value: new THREE.Color() }, uRipple: { value: new THREE.Color() }, uMuch: { value: 0 }, uIce: { value: crystals() } }
  m.tints = u
  m.dress = (k) => { u.uBase.value.set(k.base); u.uDeep.value.set(k.deep); u.uRipple.value.set(k.ripple ?? k.deep); u.uMuch.value = k.ripple ? k.much ?? .3 : 0; m.sheenColor = new THREE.Color(k.base).lerp(new THREE.Color('#fff'), .6) }
  m.dress(l)
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u)
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float fold; varying float vFold; varying vec3 vP; varying vec3 vN0;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFold = fold; vP = position; vN0 = normal;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      uniform vec3 uBase, uDeep, uRipple; uniform float uMuch; uniform sampler2D uIce; varying float vFold; varying vec3 vP; varying vec3 vN0;
      float ice(float s){ vec3 w = abs(vN0); w /= w.x + w.y + w.z; return texture2D(uIce, vP.yz * s).r * w.x + texture2D(uIce, vP.xz * s).r * w.y + texture2D(uIce, vP.xy * s).r * w.z; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      float smallN = ice(1.7);
      float flow = vP.y * 5.2 + sin(vP.x * 2.1 + vP.y * 1.7) * 1.5 + sin(vP.z * 2.7 - vP.x * 1.2) * 1.2 + sin(vP.x * 5.1 + vP.z * 4.3) * .3 + (vFold - .5) * 1.1;
      float rip = smoothstep(1. - uMuch * 1.25, 1. - uMuch * 1.25 + .16, sin(flow)) * step(.001, uMuch);
      vec3 body = mix(uDeep, uBase, smoothstep(.02, .74, vFold + (smallN - .5) * .25));
      body = mix(body, mix(uBase, vec3(1.), .3), smoothstep(.74, 1., vFold) * .55);
      diffuseColor.rgb = mix(body, uRipple * mix(.72, 1.08, vFold), rip * .92);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      float bh = ice(2.6) * .6 + ice(6.) * .4; vec2 bd = vec2(dFdx(bh), dFdy(bh)); vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
      vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float dt = dot(sx, r1);
      normal = normalize(abs(dt) * normal - .006 * sign(dt) * (bd.x * r1 + bd.y * r2));`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      float edge = pow(1. - saturate(dot(normal, normalize(vViewPosition))), 2.2);
      totalEmissiveRadiance += diffuseColor.rgb * (.13 + .24 * edge) + uDeep * (1. - smoothstep(0., .6, vFold)) * .13;`)
  }
  return m
}

const shapes: Partial<Record<Bit['kind'], THREE.BufferGeometry>> = {}
function shape(kind: Bit['kind']) {
  if (shapes[kind]) return shapes[kind]!
  let g: THREE.BufferGeometry = kind === 'shard' ? new THREE.IcosahedronGeometry(1, 2) : new THREE.IcosahedronGeometry(1, kind === 'crumb' ? 2 : 6)
  g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g, 1e-4)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i); const o = kind.length * 3
    const box = kind === 'chip' ? 1 / Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) : 1, r = mix(1, box, kind === 'chip' ? .55 : 0) * (1 + noise(x * 1.3 + o, y * 1.3, z * 1.3) * .42 + (kind === 'crumb' ? 0 : noise(x * 3, y * 3 + o, z * 3) * .06))
    x *= r; y *= r; z *= r
    if (kind === 'nut') { y *= .62; z *= .78; x *= 1.12 } if (kind === 'chip') y *= .62; if (kind === 'shard') { y *= .16; z *= .42 }
    p.setXYZ(i, x, y, z)
  }
  g.computeVertexNormals()
  return (shapes[kind] = g)
}

/** Presses the pieces into the surface, half buried. */
export function pieces(body: THREE.BufferGeometry, l: LookOf, seed: number): THREE.Group {
  const out = new THREE.Group(), r = seeded(seed * 977 + 31), pos = body.attributes.position, nor = body.attributes.normal, o = new THREE.Object3D(), v = new THREE.Vector3(), nn = new THREE.Vector3(), c = new THREE.Color()
  for (const b of l.bits ?? []) {
    const m = new THREE.InstancedMesh(shape(b.kind), new THREE.MeshPhysicalMaterial({ roughness: b.kind === 'chip' ? .38 : .55, clearcoat: b.kind === 'crumb' || smallCard() ? 0 : .25, clearcoatRoughness: .4 }), b.n)
    for (let k = 0, tries = 0; k < b.n && tries < 6000; tries++) {
      const i = (r() * pos.count) | 0; v.fromBufferAttribute(pos, i); nn.fromBufferAttribute(nor, i)
      if (v.y < -.55 || (Math.abs(v.y) > .8 && r() < .75)) continue              // a sphere's points crowd at its poles
      const s = b.size * (.55 + r() * .8)
      o.position.copy(v).addScaledVector(nn, s * (b.kind === 'crumb' ? .12 : -.06)); o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), nn); o.rotateY(r() * 6.3); o.rotateX((r() - .5) * 1.3); o.scale.setScalar(s); o.updateMatrix()
      m.setMatrixAt(k, o.matrix); m.setColorAt(k, c.set(b.color).multiplyScalar(.82 + r() * .36)); k++
    }
    m.castShadow = m.receiveShadow = true; out.add(m)
  }
  return out
}

/** A photo studio: one big soft window high on the left, a long strip on the right, and a white ceiling. */
export function studioLight(renderer: THREE.WebGLRenderer): THREE.Texture {
  const s = new THREE.Scene(), box = (w: number, h: number, x: number, y: number, z: number, i: number) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(i, i, i), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m) }
  s.background = new THREE.Color(.34, .34, .36)
  box(7, 6, -7, 6, 4, 7.5); box(1.4, 8, 8, 2.5, 1, 6); box(10, 3, 0, 5, -8, 2.6); box(12, 12, 0, 10, 0, .9); box(14, 14, 0, -8, 0, .32)
  const g = new THREE.PMREMGenerator(renderer), t = g.fromScene(s, .035).texture; g.dispose()
  return t
}
