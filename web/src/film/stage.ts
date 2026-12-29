import gsap from 'gsap'
import * as THREE from 'three'
import { smallCard } from './card'
import { lookOf, type LookOf } from './looks'
import { Dust, type Parts } from './dust'
import { cream, pieces, studioLight, unpack, type Clay } from './scoop'

gsap.config({ nullTargetWarn: false })

/** The film set. It is see-through, so big type can stand behind the ice cream and glass can slide in front. */
export type Ref = { id: string; color: string }
type Scoop = THREE.Group & { userData: { id: string } }
type Cup = { g: THREE.Group; seats: (Scoop | null)[] }
/** How far apart cups stand, and how many are shown at once. */
const MOST = 6, gap = (n: number) => (n < 3 ? 2.6 : 1.8)

const clay = new Map<string, Promise<THREE.BufferGeometry>>()
function shape(seed: number, detail: number) {
  const key = `${seed}/${detail}`
  if (!clay.has(key)) clay.set(key, new Promise((ok) => {
    const w = new Worker(new URL('./sculpt.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<Clay>) => { ok(unpack(e.data)); w.terminate() }
    w.postMessage({ seed, detail, skirt: seed === 2 ? .1 : 1 })
  }))
  return clay.get(key)!
}
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

// where each scoop comes to rest in the tub, lowest first
export const SEATS = [[-.43, 1.4, .26], [.45, 1.42, .22], [.02, 1.44, -.43], [-.3, 1.9, -.12], [.33, 1.89, -.12], [.05, 1.95, .38], [.04, 2.42, .02]]
/** How many scoops fill a tub of one flavour. */
export const HEAP = 6
export function seat(s: THREE.Object3D, i: number) { const [x, y, z] = SEATS[i]; s.scale.setScalar(.53); s.position.set(x, y, z); s.rotation.set((i % 3 - 1) * .24, i * 1.7, i % 2 ? .2 : -.2) }
/** Points all over a group of shapes, for the grains to settle on. */
function cloud(g: THREE.Object3D) {
  const at: number[] = [], v = new THREE.Vector3(); g.updateMatrixWorld(true); const home = g.parent ? g.parent.matrixWorld.clone().invert() : new THREE.Matrix4()
  g.traverse((o) => { if (!(o instanceof THREE.Mesh) || o instanceof THREE.InstancedMesh) return; const p = o.geometry.attributes.position, m = home.clone().multiply(o.matrixWorld), step = Math.max(1, Math.floor(p.count / 4000)); for (let i = 0; i < p.count; i += step) { v.fromBufferAttribute(p, i).applyMatrix4(m); at.push(v.x, v.y, v.z) } })
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
}
export const scoopsFor = (grams: number) => (grams < 1 ? 0 : Math.min(SEATS.length, Math.max(1, Math.round(grams / 65))))

export class Stage {
  private r: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private cam = new THREE.PerspectiveCamera(24, 1, .1, 60)
  private hero = new THREE.Group()
  private cup = tub()
  private cups: Cup[] = []
  private wing: THREE.Object3D
  private key = new THREE.DirectionalLight('#fff6ea', 1.75)
  private floor: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>
  private shot = { x: 0, y: 1.1, z: 8.4, look: .15, side: 0, wide: 0, room: 1 }
  private now: Scoop | null = null
  private wanted = ''
  private raf = 0
  private t = 0
  private off = false
  private small = smallCard()
  private sharp = this.small ? .6 : 1
  private until = 0
  private slow = 0
  private frames = 0
  private ro: ResizeObserver
  private dust: Dust | null = null
  readonly ready: Promise<void>
  /** Told on every frame where the foot of each cup is on the page. */
  placed: ((at: { x: number; y: number }[]) => void) | null = null

  constructor(private canvas: HTMLCanvasElement, private lite = false) {
    this.r = new THREE.WebGLRenderer({ canvas, antialias: !this.small, alpha: true, powerPreference: 'high-performance' })
    this.r.toneMapping = THREE.NeutralToneMapping; this.r.shadowMap.enabled = true; this.r.shadowMap.autoUpdate = false; this.r.shadowMap.type = THREE.VSMShadowMap; this.r.setClearAlpha(0)
    this.scene.environment = studioLight(this.r); this.scene.environmentIntensity = .8
    const key = this.key; key.position.set(-3.6, 5, 3); key.castShadow = true
    key.shadow.mapSize.set(lite ? 1024 : 1536, lite ? 1024 : 1536); key.shadow.radius = 16; key.shadow.blurSamples = lite ? 8 : 12; key.shadow.normalBias = .02
    Object.assign(key.shadow.camera, { left: -3.6, right: 3.6, top: 4, bottom: -2.6, near: .5, far: 14 })
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.ShadowMaterial({ opacity: .26, color: '#2a0f20' })); this.floor.rotation.x = -Math.PI / 2; this.floor.position.y = -.77; this.floor.receiveShadow = true
    this.wing = boomerang(); this.wing.visible = false
    this.scene.add(key, this.floor, this.hero, this.wing)
    this.stir(); this.ready = Promise.all([shape(1, this.fine), shape(2, this.rough)]).then(() => {})
    this.ro = new ResizeObserver(() => this.size()); this.ro.observe(canvas); this.size()
    // if the graphics card drops the picture, light it again once it is back
    canvas.addEventListener('webglcontextrestored', () => { if (!this.off) this.scene.environment = studioLight(this.r) })
    let last = performance.now()
    const tick = (n: number) => { this.raf = requestAnimationFrame(tick); const real = (n - last) / 1000; last = n; this.pace(real); if (!(this.small && this.lite) || this.moving(n)) this.draw(Math.min(.05, real)) }
    this.raf = requestAnimationFrame(tick)
  }
  private get fine() { return this.lite ? .4 : .58 }
  private get rough() { return this.lite ? .26 : .42 }

  /** Something on the set is about to move. On a small card the shadows rest otherwise, and the till's picture stands still. */
  private stir(secs = 3) { this.until = Math.max(this.until, performance.now() + secs * 1000) }
  private moving(n: number) { return n < this.until || !!this.dust || this.wing.visible }
  private size() {
    this.stir(.5)
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1
    this.r.setPixelRatio(this.lite ? Math.min(devicePixelRatio * 1.25, 2) * Math.max(.8, this.sharp) : Math.min(devicePixelRatio, 2, 2560 / w) * this.sharp); this.r.setSize(w, h, false); this.cam.aspect = w / h
  }
  /** Keeps it smooth on a weak graphics card: fewer shadow updates first, then a slightly softer picture. */
  private pace(dt: number) {
    this.frames++
    this.r.shadowMap.needsUpdate = this.small ? this.frames % 5 === 0 && this.moving(performance.now()) : this.sharp === 1 || this.frames % 3 === 0
    if (this.small) return
    if (this.dust || dt > .25) return                                 // a pause is not slowness
    this.slow = this.slow * .97 + dt * .03
    if (this.frames < 45 || this.slow < .021 || this.sharp < .6) return
    this.sharp = this.sharp === 1 ? .85 : this.sharp - .15; this.frames = 1; this.slow = .016; this.size()
  }
  private draw(dt: number) {
    const s = this.shot, still = calm()
    if (!still) this.t += dt
    this.dust?.turn(dt)
    if (!still) { this.hero.rotation.y = -.6 + Math.sin(this.t * .3) * .2; this.cups.forEach((c, i) => { c.g.rotation.y = -.6 + Math.sin(this.t * .3 + i * .5) * .2 }) }
    // step back on a narrow screen, or as far as a row of cups needs
    const far = s.wide ? Math.max(s.z, s.wide / (2 * Math.tan(12 * Math.PI / 180) * this.cam.aspect * s.room) + 1) : s.z * Math.max(1, 1.25 / this.cam.aspect)
    const sway = this.dust && s.z > 8.9 ? 0 : 1                       // hold still while the picture has to line up with the page
    this.cam.position.set(s.x + Math.sin(this.t * .21) * .22 * sway, s.y * (s.wide ? far / s.z : 1) + Math.sin(this.t * .17) * .08 * sway, far)
    this.cam.lookAt(0, s.look, 0)
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1; this.cam.setViewOffset(w, h, -s.side * w, 0, w, h)   // slides the subject aside without turning the lens
    this.cam.updateProjectionMatrix(); this.r.render(this.scene, this.cam)
    if (this.placed && this.cups.length) this.placed(this.cups.map((c) => { const v = new THREE.Vector3(c.g.position.x, c.g.position.y + .02, c.g.position.z + .84).project(this.cam); return { x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h } }))
  }

  private async make(f: Ref, fine: boolean, seed: number): Promise<Scoop> {
    const l: LookOf = lookOf(f), g = await shape(fine ? 1 : 2, fine ? this.fine : this.rough), m = new THREE.Mesh(g, cream(l))
    m.castShadow = m.receiveShadow = true
    const s = new THREE.Group() as Scoop; s.add(m, pieces(g, l, seed)); s.userData.id = f.id
    return s
  }
  /** A full tub, already served. With several flavours each gets its turn. */
  private async served(of: Ref | Ref[], fine: boolean): Promise<Scoop> {
    const all = Array.isArray(of) ? of : [of], s = new THREE.Group() as Scoop; s.userData.id = all.map((f) => f.id).join(); s.position.y = -.77; s.add(tub())
    for (let i = 0; i < HEAP; i++) { const one = await this.make(all[i % all.length], fine && i > 3, i * 7 + 5); seat(one, i); s.add(one) }
    return s
  }
  private drop(s: THREE.Object3D) { s.removeFromParent(); s.traverse((o) => { if (o instanceof THREE.Mesh) { const m = o.material as THREE.MeshStandardMaterial; m.map?.dispose(); m.dispose() } if (o instanceof THREE.InstancedMesh) o.dispose() }) }

  private shoot(to: Partial<Stage['shot']>, secs = 1.5) { this.stir(); gsap.to(this.shot, { ...to, duration: calm() ? 0 : secs, ease: 'power3.inOut', overwrite: true }) }

  /** A full tub. The last one leaves on the left as it arrives from the right. */
  async solo(of: Ref | Ref[], o: { side?: number; z?: number; y?: number; look?: number } = {}) {
    const key = 'solo' + [of].flat().map((f) => f.id).join(); this.shoot({ x: 0, y: o.y ?? 2.5, z: o.z ?? 9.4, look: o.look ?? .5, side: o.side ?? 0, wide: 0 })
    if (this.wanted === key) return
    this.wanted = key
    const s = await this.served(of, true)
    if (this.wanted !== key || this.off) return this.drop(s)
    this.stir(4)
    const old = this.now, quick = calm(); this.now = s; this.hero.add(s); this.hero.visible = true
    this.clearCups()
    if (old) gsap.to(old.position, { x: -8, duration: quick ? 0 : .9, ease: 'power3.in', onComplete: () => this.drop(old) })
    if (!quick) gsap.timeline({ delay: old ? .45 : 0 }).fromTo(s.position, { x: 8 }, { x: 0, duration: 1.4, ease: 'expo.out' }).fromTo(s.rotation, { y: 2.4 }, { y: 0, duration: 1.7, ease: 'expo.out' }, 0)
  }
  /** Set down gently into its place. */
  private land(s: THREE.Object3D, y: number, k: number, delay = 0) {
    this.stir(delay + 2)
    if (calm()) return s.position.setY(y)
    s.scale.setScalar(.001); s.position.y = y + .35
    gsap.timeline({ delay }).to(s.scale, { x: k, y: k, z: k, duration: .75, ease: 'expo.out' }).to(s.position, { y, duration: .6, ease: 'power3.inOut' }, .05)
  }

  private clearCups() { this.cups.forEach((c) => { c.seats.forEach((s) => s && this.drop(s)); c.g.removeFromParent() }); this.cups = [] }
  /** The order as it stands: a cup for every cup, each holding as many scoops as its weight calls for, in its own flavours. */
  async order(want: { flavours: Ref[]; count: number }[], o: { side?: number; z?: number; y?: number; look?: number; room?: number } = {}) {
    const n = Math.min(MOST, want.length), list = want.slice(-n), quick = calm(), fresh = !this.now && !this.cups.length
    this.wanted = 'order'; this.shoot({ x: 0, y: o.y ?? 3, z: o.z ?? 9, look: o.look ?? .5, side: o.side ?? 0, wide: 3 + (n - 1) * gap(n), room: o.room ?? .95 }, fresh ? 0 : 1.5)   // opened in the middle of an order: start at the right distance
    if (this.now) { const old = this.now; this.now = null; gsap.to(old.position, { x: -8, duration: quick ? 0 : .7, ease: 'power3.in', onComplete: () => this.drop(old) }) }
    while (this.cups.length > n) { const c = this.cups.pop()!; gsap.killTweensOf(c.g.position); gsap.to(c.g.position, { x: 9, duration: quick ? 0 : .6, ease: 'power3.in', onComplete: () => { c.seats.forEach((s) => s && this.drop(s)); c.g.removeFromParent() } }) }
    while (this.cups.length < n) { const g = new THREE.Group(); g.add(this.cup.clone()); g.position.set(9, -.77, 0); g.rotation.y = -.6; this.scene.add(g); this.cups.push({ g, seats: [] }) }
    // side by side, every second one a step back, so each is seen
    this.cups.forEach((c, i) => gsap.to(c.g.position, { x: (i - (n - 1) / 2) * gap(n), z: n > 2 ? (i % 2 ? -1.5 : .7) : 0, duration: quick ? 0 : 1.1, ease: 'power4.out', overwrite: true }))
    const sc = this.key.shadow.camera, reach = 3.6 + (n - 1) * gap(n) / 2; if (sc.right !== reach) { sc.left = -reach; sc.right = reach; sc.updateProjectionMatrix() }
    let wait = 0
    await Promise.all(list.map(async (one, k) => {
      const c = this.cups[k]
      for (let i = 0; i < SEATS.length; i++) {
        const f = one.flavours.length && i < one.count ? one.flavours[i % one.flavours.length] : undefined, had = c.seats[i]
        if (had && had.userData.id === f?.id) continue
        if (had) { c.seats[i] = null; gsap.to(had.scale, { x: 0, y: 0, z: 0, duration: quick ? 0 : .22, ease: 'power2.in', onComplete: () => this.drop(had) }) }
        if (!f) continue
        const s = await this.make(f, false, i * 7 + 5)
        if (this.wanted !== 'order' || this.off || c.seats[i] || !this.cups.includes(c)) { this.drop(s); continue }
        c.seats[i] = s; seat(s, i); c.g.add(s); this.land(s, SEATS[i][1], .53, wait); wait += .12
      }
    }))
  }

  /** Turns a picture into dust, standing exactly where the round picture on the page is. `size` is that circle's share of the screen's height. */
  picture(px: Uint8ClampedArray, side: number, parts: Parts, size: number) {
    this.empty(); this.wanted = 'dust'; gsap.killTweensOf(this.shot); Object.assign(this.shot, { x: 0, y: 0, z: 9, look: 0, side: 0, wide: 0 })
    const tall = Math.max(1, 1.25 / this.cam.aspect), high = 2 * 9 * tall * Math.tan(12 * Math.PI / 180)
    this.dust = new Dust(px, side, parts, size * high / 2, this.canvas.clientHeight * this.r.getPixelRatio() / high, high * this.cam.aspect)
    this.scene.add(this.dust.points)
    return this.dust
  }
  /** Just under each ball of colour, as shares of the screen. */
  spots() { const d = this.dust; if (!d) return []; const tall = Math.max(1, 1.25 / this.cam.aspect), high = 2 * 9 * tall * Math.tan(12 * Math.PI / 180); return d.balls.map((b) => ({ x: b.x, y: .5 - (.1 - b.r - .16) / high })) }
  /** Gathers the dust into the cup it turned out to be. */
  async become(of: Ref[]) {
    const d = this.dust, s = await this.served(of, true)
    if (!d || this.dust !== d || this.off) return this.drop(s)
    this.wanted = 'solo' + of.map((f) => f.id).join(); this.now = s; this.hero.add(s); this.hero.visible = true; s.visible = false; this.floor.visible = false
    d.gather(cloud(s), this.hero.rotation.y)
    this.shoot({ x: 0, y: 2.5, z: 9.2, look: .5, side: 0, wide: 0 }, 1.6)
    const quick = calm()
    await new Promise<void>((ok) => { gsap.timeline({ onComplete: ok }).to(d.at, { c: 1, duration: quick ? 0 : 1.5, ease: 'power2.inOut' }).add(() => { s.visible = this.floor.visible = true })
      .fromTo(s.scale, { x: .93, y: .93, z: .93 }, { x: 1, y: 1, z: 1, duration: quick ? 0 : .8, ease: 'elastic.out(1, .5)' }).to(d.at, { fade: 0, duration: quick ? 0 : .55, ease: 'power1.in' }, '<') })
    if (this.dust === d) { this.dust = null; d.points.removeFromParent(); d.dispose() }
  }
  /** Clears the set. */
  empty() {
    this.wanted = ''; this.floor.visible = true; this.clearCups()
    if (this.dust) { this.dust.points.removeFromParent(); this.dust.dispose(); this.dust = null }
    if (this.now) { this.drop(this.now); this.now = null }
  }

  /** Out past the lens, round the back, and home again. */
  fly() {
    if (calm()) return
    const w = this.wing, p = { a: 0 }; w.visible = true
    gsap.timeline({ onComplete: () => { w.visible = false } }).to(p, { a: 1, duration: 2.7, ease: 'power1.inOut', onUpdate: () => {
      const a = -Math.PI * .85 + p.a * Math.PI * 2.7, r = 2.3 + Math.sin(p.a * Math.PI) * .4
      w.position.set(Math.cos(a) * r * 1.15, .9 + Math.sin(p.a * Math.PI * 2) * .55, Math.sin(a) * r); w.rotation.set(1.25, .25, p.a * 34)
    } }).fromTo(w.scale, { x: 0, y: 0, z: 0 }, { x: .62, y: .62, z: .62, duration: .3, ease: 'power2.out' }, 0).to(w.scale, { x: 0, y: 0, z: 0, duration: .35, ease: 'power2.in' }, 2.35)
  }

  /** Just the picture as it stands, for taking stills. */
  snap() { this.r.render(this.scene, this.cam); return this.canvas.toDataURL('image/png') }
  dispose() {
    this.off = true; cancelAnimationFrame(this.raf); this.ro.disconnect(); gsap.killTweensOf(this.shot)
    this.dust?.dispose(); this.clearCups(); if (this.now) this.drop(this.now); this.scene.environment?.dispose(); this.key.shadow.dispose(); this.r.dispose()
  }
}

export function tub() {
  const g = new THREE.Group(), paper = new THREE.MeshPhysicalMaterial({ color: '#fffefb', roughness: .62, side: THREE.DoubleSide, sheen: .1, emissive: '#fff6ee', emissiveIntensity: .13 })
  const v = (x: number, y: number) => new THREE.Vector2(x, y)
  const cup = new THREE.Mesh(new THREE.LatheGeometry([v(0, .02), v(.82, .02), v(.86, .05), v(1.16, 1.36)], 120), paper)
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.17, .04, 20, 140), paper); rim.rotation.x = Math.PI / 2; rim.position.y = 1.36
  cup.castShadow = cup.receiveShadow = rim.castShadow = true; g.add(cup, rim)
  // the name, printed on the side
  const c = document.createElement('canvas'), x = c.getContext('2d')!, t = new THREE.CanvasTexture(c); c.width = 2048; c.height = 256; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  document.fonts.load("800 100px 'Anek Latin Variable'").finally(() => { x.fillStyle = '#2A1530'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = "800 150px 'Anek Latin Variable'"; for (const k of [512, 1536]) x.fillText('Boomerang', k, 140, 600); t.needsUpdate = true })
  const at = (y: number) => .86 + (y - .05) / 1.31 * .3 + .004, low = .5, high = 1
  const band = new THREE.Mesh(new THREE.CylinderGeometry(at(high), at(low), high - low, 120, 1, true), new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: .7 })); band.position.y = (low + high) / 2; band.rotation.y = 2.07; g.add(band)
  return g
}
function boomerang() {
  const c = new THREE.CatmullRomCurve3([[-.55, -.62], [-.33, .08], [-.2, .4], [.02, .52], [.32, .44], [.95, .2]].map(([x, y]) => new THREE.Vector3(x, y, 0)))
  const m = new THREE.MeshPhysicalMaterial({ color: '#fffdf9', roughness: .35, clearcoat: .5 }), g = new THREE.Group(), body = new THREE.Mesh(new THREE.TubeGeometry(c, 60, .15, 20), m); g.add(body)
  for (const t of [0, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(.15, 24, 16), m); e.position.copy(c.getPoint(t)); g.add(e) }
  g.traverse((o) => { o.castShadow = true }); const out = new THREE.Group(); out.add(g); return out
}
