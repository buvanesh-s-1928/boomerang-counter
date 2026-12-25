// A test bench for the ice cream, and the camera that takes every flavour's still. Not part of the app.
import '@fontsource-variable/anek-latin/standard.css'
import * as THREE from 'three'
import { LOOKS } from './looks'
import { HEAP, seat, tub } from './stage'
import { cream, pieces, sculpt, studioLight } from './scoop'

// ?stills takes one see-through picture of every flavour; anything else is a test print of the ids asked for
const q = new URLSearchParams(location.search), ids = (q.get('ids') ?? 'mango').split(',')
const R = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); R.setSize(innerWidth, innerHeight); R.setPixelRatio(1); R.toneMapping = THREE.NeutralToneMapping; R.shadowMap.enabled = true; R.shadowMap.type = THREE.VSMShadowMap; document.body.append(R.domElement)
const env = studioLight(R), t0 = performance.now(), body = [sculpt(1), sculpt(2)], took = performance.now() - t0
if (q.has('tubs')) {
  // every flavour in its own full tub, seen from just above the rim
  R.setSize(960, 960); R.setClearAlpha(0); await document.fonts.load("800 100px 'Anek Latin Variable'")
  const out: Record<string, string> = {}, only = q.get('tubs')?.split(',').filter(Boolean)
  for (const [n, id] of Object.keys(LOOKS).entries()) {
    if (only?.length && !only.includes(id)) continue
    const l = LOOKS[id], s = new THREE.Scene(), cam = new THREE.PerspectiveCamera(20, 1, .1, 60), g = new THREE.Group(); s.environment = env; s.environmentIntensity = .82; g.add(tub()); g.rotation.y = -.52
    for (let i = 0; i < HEAP; i++) { const one = new THREE.Group(), b = body[1], m = new THREE.Mesh(b, cream(l)); m.castShadow = m.receiveShadow = true; one.add(m, pieces(b, l, n * 9 + i)); seat(one, i); one.rotation.y += n * .9; g.add(one) }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: .2, color: '#2a1f40' })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true
    const key = new THREE.DirectionalLight('#fff6ea', 1.7); key.position.set(-1.9, 7, 3.2); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 12; key.shadow.blurSamples = 20; key.shadow.normalBias = .02; Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3.4, bottom: -3, near: .5, far: 14 })
    s.add(g, floor, key); cam.position.set(.12, 3.1, 10); cam.lookAt(.12, 1.2, 0); await new Promise((r) => setTimeout(r, 60)); R.render(s, cam); out[id] = R.domElement.toDataURL('image/webp', .88)
  }
  Object.assign(window, { ready: true, out })
} else if (q.has('stills')) {
  R.setSize(520, 520); R.setClearAlpha(0)
  const out: Record<string, string> = {}
  Object.keys(LOOKS).forEach((id, i) => {
    const { s, cam } = shot(id, i, 1, true); R.render(s, cam); out[id] = R.domElement.toDataURL('image/webp', .9)
  })
  Object.assign(window, { ready: true, out })
} else {
const cols = Math.ceil(Math.sqrt(ids.length * 1.4)), rows = Math.ceil(ids.length / cols), w = innerWidth / cols, h = innerHeight / rows
R.setScissorTest(true)
ids.forEach((id, i) => {
  const { s, cam } = shot(id, i, w / h, false)
  const x = (i % cols) * w, y = innerHeight - (Math.floor(i / cols) + 1) * h; R.setViewport(x, y, w, h); R.setScissor(x, y, w, h); R.render(s, cam)
})
Object.assign(window, { ready: { took, gpu: R.getContext().getParameter(R.getContext().RENDERER) } })
}

function shot(id: string, i: number, aspect: number, clear: boolean) {
  const l = LOOKS[id], s = new THREE.Scene(), cam = new THREE.PerspectiveCamera(24, aspect, .1, 60)
  if (!clear) { s.background = new THREE.Color(l.set); s.fog = new THREE.Fog(l.set, 8, 18) }
  s.environment = env; s.environmentIntensity = .8
  const g = body[i % 2], mesh = new THREE.Mesh(g, cream(l)); mesh.castShadow = mesh.receiveShadow = true
  const hold = new THREE.Group(); hold.add(mesh, pieces(g, l, i + 1)); hold.rotation.y = i * 1.3 + .4; s.add(hold)
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), clear ? new THREE.ShadowMaterial({ opacity: .2, color: '#2a0f20' }) : new THREE.MeshStandardMaterial({ color: l.set, roughness: .9 })); floor.rotation.x = -Math.PI / 2; floor.position.y = -.76; floor.receiveShadow = true; s.add(floor)
  const key = new THREE.DirectionalLight('#fff6ea', 1.7); key.position.set(-3.2, clear ? 6.4 : 4.2, 2.4); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 14; key.shadow.blurSamples = 20; key.shadow.normalBias = .02; Object.assign(key.shadow.camera, { left: -2.4, right: 2.4, top: 2.4, bottom: -2.4, near: .5, far: 12 }); s.add(key)
  cam.position.set(0, clear ? 1.7 : 1.15, clear ? 6.7 : 6.4); cam.lookAt(0, clear ? .02 : .02, 0)
  return { s, cam }
}
