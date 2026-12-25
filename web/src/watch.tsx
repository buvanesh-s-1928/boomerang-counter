import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from './api'

/** The team camera: this laptop's own webcam. Twice a second it checks who is at the counter and whether a phone is in someone's hand.
 *  It keeps going while staff move between pages. Pictures are checked on this computer, and only a moment that matters is saved. */
export type Box = { what: 'person' | 'phone'; x: number; y: number; w: number; h: number }
export type Now = { is: 'here' | 'phone' | 'away'; since: number }
type Watch = {
  on: boolean; starting: boolean; error: string; boxes: Box[]; now: Now | null; ms: number; stream: MediaStream | null; cameras: MediaDeviceInfo[]; camera: string
  start: (id?: string) => void; stop: () => void; emptyAfter: (s: number) => void
}
const Ctx = createContext<Watch>(null!)
export const useWatch = () => useContext(Ctx)
const HOLD_MS = 3000, GAP_MS = 1100, LOOK_MS = 500, TELL_MS = 30_000
const touching = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

export function WatchProvider({ children }: { children: ReactNode }) {
  const [on, setOn] = useState(false), [starting, setStarting] = useState(false), [error, setError] = useState(''), [boxes, setBoxes] = useState<Box[]>([]), [now, setNow] = useState<Now | null>(null), [ms, setMs] = useState(0)
  const [stream, setStream] = useState<MediaStream | null>(null), [cameras, setCameras] = useState<MediaDeviceInfo[]>([])
  const [camera, setCamera] = useState(localStorage.getItem('camera') ?? '')
  const end = useRef(() => {}), empty = useRef(60)

  const start = async (id = camera) => {
    end.current(); setStarting(true); setError('')
    let dead = false, timer = 0, tell = 0, s: MediaStream | undefined, eye: Worker | undefined
    const sum = { here: 0, phone: 0, away: 0 }
    const report = () => { const b = { ...sum }; sum.here = sum.phone = sum.away = 0; if (b.here + b.phone + b.away > .5) api('watched', b).catch(() => {}) }
    const video = document.createElement('video'); video.muted = true; video.playsInline = true
    end.current = () => { if (dead) return; dead = true; clearTimeout(timer); clearInterval(tell); report(); s?.getTracks().forEach((t) => t.stop()); eye?.terminate(); setOn(false); setStarting(false); setStream(null); setBoxes([]); setNow(null) }
    try {
      s = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, ...(id ? { deviceId: { exact: id } } : {}) } })
      if (dead) return s.getTracks().forEach((t) => t.stop())
      const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'), used = s.getVideoTracks()[0].getSettings().deviceId ?? ''
      setCameras(list); setCamera(used); localStorage.setItem('camera', used)
      video.srcObject = s; await video.play()
      eye = new Worker(new URL('./watch.worker.ts', import.meta.url)); const w = eye
      await new Promise<void>((ok, no) => { w.onmessage = (e) => ('ready' in e.data ? ok() : no(new Error(e.data.failed))); w.onerror = (e) => no(new Error(e.message)); w.postMessage({ start: true }) })
      if (dead) return
      s.getVideoTracks()[0].onended = () => { end.current(); setError('The camera was unplugged. Plug it in and start it again.') }
      setStream(s); setOn(true); setStarting(false); localStorage.setItem('watching', '1')

      let since = 0, seen = 0, told = 0, lastPerson = performance.now(), toldEmpty = false, was = performance.now(), is: Now['is'] | null = null
      const look = async () => { if (dead) return; if (video.videoWidth) { const f = await createImageBitmap(video); if (!dead) w.postMessage({ frame: f }, [f]) } else timer = window.setTimeout(look, LOOK_MS) }
      w.onmessage = (e: MessageEvent<{ found: Box[]; ms: number }>) => {
        if (dead) return
        const t = performance.now(), step = Math.min(5, (t - was) / 1000), { found } = e.data; was = t
        const people = found.filter((b) => b.what === 'person'), phone = found.find((b) => b.what === 'phone' && people.some((p) => touching(b, p)))
        if (phone) { since ||= t; seen = t } else if (t - seen > GAP_MS) since = 0
        if (people.length) { lastPerson = t; toldEmpty = false }
        // a person who turns away for a moment has not left
        const next: Now['is'] = t - lastPerson > 2500 ? 'away' : since && t - since > 1200 ? 'phone' : 'here'
        sum[next] += step
        if (next !== is) { is = next; setNow({ is, since: Date.now() }) }
        if (since && phone && t - since > HOLD_MS && t - told > 30_000) { told = t; save('phone', video, phone) }
        if (t - lastPerson > empty.current * 1000 && !toldEmpty) { toldEmpty = true; save('empty', video) }
        setBoxes(found.filter((b) => b.what === 'person' || people.some((p) => touching(b, p)))); setMs(e.data.ms)
        timer = window.setTimeout(look, Math.max(60, LOOK_MS - e.data.ms))
      }
      tell = window.setInterval(report, TELL_MS); look()
    } catch (e) {
      if (dead) return
      end.current()
      const n = (e as Error).name
      if (n === 'OverconstrainedError' && id) { localStorage.removeItem('camera'); return start('') }
      setError(n === 'NotAllowedError' ? 'The browser blocked the camera. Allow it in the address bar, then start again.' : n === 'NotFoundError' ? 'No camera found on this computer.'
        : n === 'NotReadableError' ? 'Another program is using this camera. Close it, or pick another camera.' : 'The camera could not start. Close other programs that use it and try again.')
    }
  }
  const stop = () => { end.current(); localStorage.removeItem('watching') }
  useEffect(() => { if (localStorage.getItem('watching')) start(); return () => end.current() }, [])
  const value = useMemo(() => ({ on, starting, error, boxes, now, ms, stream, cameras, camera, start, stop, emptyAfter: (s: number) => { empty.current = s } }), [on, starting, error, boxes, now, ms, stream, cameras, camera])
  return <Ctx value={value}>{children}</Ctx>
}

function save(kind: 'phone' | 'empty', video: HTMLVideoElement, mark?: Box) {
  const c = document.createElement('canvas'), g = c.getContext('2d')!
  c.width = 640; c.height = Math.round(640 * video.videoHeight / video.videoWidth)
  g.drawImage(video, 0, 0, c.width, c.height)
  if (mark) { g.strokeStyle = '#fff'; g.lineWidth = 4; g.strokeRect(mark.x * c.width - 6, mark.y * c.height - 6, mark.w * c.width + 12, mark.h * c.height + 12) }
  api('moments', { kind, photo: c.toDataURL('image/jpeg', .7) }).catch(() => {})
}
