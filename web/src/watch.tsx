import type { ObjectDetector } from '@mediapipe/tasks-vision'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from './api'

/** The counter camera. Looks twice a second for a phone in someone's hand, or nobody at the counter.
 *  It keeps running while staff move between pages. Pictures are checked on this computer and only a moment that matters is saved. */
type Box = { what: 'person' | 'phone'; x: number; y: number; w: number; h: number }
type Watch = {
  on: boolean; starting: boolean; error: string; boxes: Box[]; stream: MediaStream | null; cameras: MediaDeviceInfo[]; camera: string
  start: (id?: string) => void; stop: () => void; emptyAfter: (s: number) => void
}
const Ctx = createContext<Watch>(null!)
export const useWatch = () => useContext(Ctx)
const HOLD_MS = 3000, GAP_MS = 900
const touching = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

export function WatchProvider({ children }: { children: ReactNode }) {
  const [on, setOn] = useState(false), [starting, setStarting] = useState(false), [error, setError] = useState(''), [boxes, setBoxes] = useState<Box[]>([])
  const [stream, setStream] = useState<MediaStream | null>(null), [cameras, setCameras] = useState<MediaDeviceInfo[]>([])
  const [camera, setCamera] = useState(localStorage.getItem('camera') ?? '')
  const end = useRef(() => {}), empty = useRef(60)

  const start = async (id = camera) => {
    end.current(); setStarting(true); setError('')
    let dead = false, timer = 0, s: MediaStream | undefined, eye: ObjectDetector | undefined
    const video = document.createElement('video'); video.muted = true; video.playsInline = true
    end.current = () => { dead = true; clearTimeout(timer); s?.getTracks().forEach((t) => t.stop()); eye?.close(); eye = undefined; setOn(false); setStarting(false); setStream(null); setBoxes([]) }
    try {
      s = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, ...(id ? { deviceId: { exact: id } } : {}) } })
      if (dead) return s.getTracks().forEach((t) => t.stop())
      const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
      const used = s.getVideoTracks()[0].getSettings().deviceId ?? ''
      setCameras(list); setCamera(used); localStorage.setItem('camera', used)
      video.srcObject = s; await video.play()
      const { FilesetResolver, ObjectDetector } = await import('@mediapipe/tasks-vision')
      const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
      eye = await ObjectDetector.createFromOptions(files, { baseOptions: { modelAssetPath: '/mediapipe/detector.tflite', delegate: 'CPU' }, runningMode: 'IMAGE', scoreThreshold: .3, maxResults: 10, categoryAllowlist: ['person', 'cell phone'] })
      if (dead) return eye.close()
      s.getVideoTracks()[0].onended = () => { end.current(); setError('The camera was unplugged. Plug it in and start it again.') }
      setStream(s); setOn(true); setStarting(false); localStorage.setItem('watching', '1')

      let since = 0, seen = 0, told = 0, lastPerson = performance.now(), toldEmpty = 0
      const look = () => {
        if (dead || !eye) return
        const now = performance.now()
        const found: Box[] = eye.detect(video).detections.filter((d) => d.boundingBox && (d.categories[0].categoryName !== 'person' || d.categories[0].score > .4)).map((d) => ({
          what: d.categories[0].categoryName === 'person' ? 'person' : 'phone', x: d.boundingBox!.originX / video.videoWidth, y: d.boundingBox!.originY / video.videoHeight,
          w: d.boundingBox!.width / video.videoWidth, h: d.boundingBox!.height / video.videoHeight }))
        const people = found.filter((b) => b.what === 'person'), phone = found.find((b) => b.what === 'phone' && people.some((p) => touching(b, p)))
        if (phone) { since ||= now; seen = now } else if (now - seen > GAP_MS) since = 0
        if (since && phone && now - since > HOLD_MS && now - told > 30_000) { told = now; save('phone', video, phone) }
        if (people.length) { lastPerson = now; toldEmpty = 0 }
        if (now - lastPerson > empty.current * 1000 && !toldEmpty) { toldEmpty = now; save('empty', video) }
        setBoxes(found)
        timer = window.setTimeout(look, 500)
      }
      look()
    } catch (e) {
      if (dead) return
      end.current()
      const n = (e as Error).name
      if (n === 'OverconstrainedError' && id) { localStorage.removeItem('camera'); return start('') }
      setError(n === 'NotAllowedError' ? 'The browser blocked the camera. Allow it in the address bar, then start again.' : n === 'NotFoundError' ? 'No camera found. Plug one in and start again.'
        : n === 'NotReadableError' ? 'Another program is using this camera. The scale’s camera can’t do both jobs, so pick the other one.' : 'The camera could not start. Unplug it, plug it in and try again.')
    }
  }
  const stop = () => { end.current(); localStorage.removeItem('watching') }
  useEffect(() => { if (localStorage.getItem('watching')) start(); return () => end.current() }, [])
  const value = useMemo(() => ({ on, starting, error, boxes, stream, cameras, camera, start, stop, emptyAfter: (s: number) => { empty.current = s } }), [on, starting, error, boxes, stream, cameras, camera])
  return <Ctx value={value}>{children}</Ctx>
}

function save(kind: 'phone' | 'empty', video: HTMLVideoElement, mark?: Box) {
  const c = document.createElement('canvas'), g = c.getContext('2d')!
  c.width = 640; c.height = Math.round(640 * video.videoHeight / video.videoWidth)
  g.drawImage(video, 0, 0, c.width, c.height)
  if (mark) { g.strokeStyle = '#fff'; g.lineWidth = 4; g.beginPath(); g.roundRect(mark.x * c.width - 6, mark.y * c.height - 6, mark.w * c.width + 12, mark.h * c.height + 12, 10); g.stroke() }
  api('moments', { kind, photo: c.toDataURL('image/jpeg', .7) }).catch(() => {})
}
