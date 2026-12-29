import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from './api'
import { openCamera } from './camera'
import { held, Held, type Box } from './held'

/** Phone watch: this laptop's own webcam looks twice a second for a phone being used at the counter. Nothing else is noted.
 *  Pictures are checked on this computer. One is kept for the owner to check when a phone stays in someone's hand, and it is deleted after a week. */
type Watch = { on: boolean; starting: boolean; error: string; phone: Box | null; stream: MediaStream | null; cameras: MediaDeviceInfo[]; camera: string; start: (id?: string) => void; stop: () => void; pause: (yes: boolean) => void }
const Ctx = createContext<Watch>(null!)
export const useWatch = () => useContext(Ctx)
const LOOK_MS = 500

export function WatchProvider({ children }: { children: ReactNode }) {
  const [on, setOn] = useState(false), [starting, setStarting] = useState(false), [error, setError] = useState(''), [phone, setPhone] = useState<Box | null>(null)
  const [stream, setStream] = useState<MediaStream | null>(null), [cameras, setCameras] = useState<MediaDeviceInfo[]>([]), [camera, setCamera] = useState(localStorage.getItem('camera') ?? '')
  const end = useRef(() => {}), paused = useRef(false)

  const start = async (id = camera) => {
    end.current(); setStarting(true); setError('')
    let dead = false, timer = 0, s: MediaStream | undefined, eye: Worker | undefined
    const video = document.createElement('video'); video.muted = true; video.playsInline = true
    end.current = () => { if (dead) return; dead = true; clearTimeout(timer); s?.getTracks().forEach((t) => t.stop()); eye?.terminate(); setOn(false); setStarting(false); setStream(null); setPhone(null) }
    try {
      s = id ? await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, deviceId: { exact: id } } }) : await openCamera({ width: 640, height: 480 }, '')
      if (dead) return s.getTracks().forEach((t) => t.stop())
      const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'), used = s.getVideoTracks()[0].getSettings().deviceId ?? ''
      setCameras(list); setCamera(used); localStorage.setItem('camera', used)
      video.srcObject = s; await video.play()
      const w = eye = new Worker(new URL('./watch.worker.ts', import.meta.url))
      await new Promise<void>((ok, no) => { w.onmessage = (e) => ('ready' in e.data ? ok() : no(new Error(e.data.failed))); w.onerror = (e) => no(new Error(e.message)); w.postMessage({ start: true }) })
      if (dead) return
      s.getVideoTracks()[0].onended = () => { end.current(); setError('The camera was unplugged. Plug it in and start it again.') }
      setStream(s); setOn(true); setStarting(false); localStorage.setItem('watching', '1')
      const use = new Held()
      const look = async () => { if (dead) return; if (video.videoWidth && !paused.current) { const f = await createImageBitmap(video); if (!dead) w.postMessage({ frame: f }, [f]) } else { use.forget(); timer = window.setTimeout(look, LOOK_MS) } }
      w.onmessage = (e: MessageEvent<{ found: Box[]; ms: number }>) => {
        if (dead) return
        const it = held(e.data.found) ?? null
        if (use.add(performance.now(), !!it) && it) save(video, it)
        setPhone(it); timer = window.setTimeout(look, Math.max(60, LOOK_MS - e.data.ms))
      }
      look()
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
  const value = useMemo(() => ({ on, starting, error, phone, stream, cameras, camera, start, stop, pause: (yes: boolean) => { paused.current = yes } }), [on, starting, error, phone, stream, cameras, camera])
  return <Ctx value={value}>{children}</Ctx>
}

function save(video: HTMLVideoElement, mark: Box) {
  const c = document.createElement('canvas'), g = c.getContext('2d')!
  c.width = 640; c.height = Math.round(640 * video.videoHeight / video.videoWidth)
  g.drawImage(video, 0, 0, c.width, c.height); g.strokeStyle = '#fff'; g.lineWidth = 4; g.strokeRect(mark.x * c.width - 6, mark.y * c.height - 6, mark.w * c.width + 12, mark.h * c.height + 12)
  api('phones', { photo: c.toDataURL('image/jpeg', .7) }).catch(() => {})
}
