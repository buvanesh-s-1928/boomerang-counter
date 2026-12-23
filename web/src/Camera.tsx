import type { ObjectDetector } from '@mediapipe/tasks-vision'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { api, useLive, type Zone } from './live'
import { StoreScene } from './StoreScene'

type Clip = { id: string; url: string; session: string; recordedAt: string; durationS: number; filename: string }
type SessionKind = 'Service Script' | 'Opening Routine' | 'Closing Routine'

type Box = { label: 'person' | 'cell phone'; score: number; x: number; y: number; w: number; h: number }
// Phones score lower than people because they are small and often partly hidden by a hand.
const MIN_SCORE = { person: 0.4, 'cell phone': 0.3 }
const HOLD_MS = 3000, GAP_MS = 800, COOLDOWN_MS = 30000, ENTRY_MS = 2000, EMPTY_MS = 15000

const hits = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const inZone = (b: Box, z: Zone) => { const cx = b.x + b.w / 2, cy = b.y + b.h / 2; return cx > z.x && cx < z.x + z.w && cy > z.y && cy < z.y + z.h }
type Source = HTMLVideoElement | HTMLImageElement
const dims = (el: Source) => (el instanceof HTMLVideoElement ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight])

function snapshot(el: Source, boxes: Box[]): string | null {
  const [w, h] = dims(el)
  const c = document.createElement('canvas')
  c.width = 640; c.height = Math.round((640 * h) / w)
  const g = c.getContext('2d')!
  g.drawImage(el, 0, 0, c.width, c.height)
  g.lineWidth = 4; g.font = '700 18px Inter, sans-serif'
  for (const b of boxes) {
    g.strokeStyle = g.fillStyle = b.label === 'person' ? '#ffffff' : '#ffb11a'
    g.strokeRect(b.x * c.width, b.y * c.height, b.w * c.width, b.h * c.height)
    if (b.label !== 'person') { g.fillRect(b.x * c.width, b.y * c.height - 26, 76, 26); g.fillStyle = '#0b1b33'; g.fillText('Phone', b.x * c.width + 10, b.y * c.height - 7) }
  }
  for (const q of [0.75, 0.55, 0.35]) {
    const url = c.toDataURL('image/jpeg', q)
    if (url.length * 0.75 < 98_000) return url
  }
  return null
}

export function Camera({ canEdit, enableRecording = false, showStageHeader = false }: { canEdit: boolean; enableRecording?: boolean; showStageHeader?: boolean }) {
  const { state, pub } = useLive()
  const rtsp = state!.camera.source === 'rtsp'
  const [mode, setMode] = useState<'off' | 'starting' | 'on' | 'failed'>('off')
  const [error, setError] = useState('')
  const [boxes, setBoxes] = useState<Box[]>([])
  const [held, setHeld] = useState(0)
  const [ratio, setRatio] = useState(4 / 3)
  const [zone, setZone] = useState<Zone>(state!.zone)
  const [recording, setRecording] = useState(false)
  const [recSec, setRecSec] = useState(0)
  const [recSession, setRecSession] = useState<SessionKind>('Service Script')
  const [recErr, setRecErr] = useState('')
  const [clips, setClips] = useState<Clip[]>([])
  const video = useRef<HTMLVideoElement>(null), feed = useRef<HTMLImageElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const recCanvasTimer = useRef<number>(0)
  const recTimer = useRef<number>(0)
  const recStartTs = useRef<number>(0)
  const stop = useRef<() => void>(() => {})
  const alive = useRef(true)
  const zoneRef = useRef(zone), micRef = useRef(state!.mic)
  zoneRef.current = zone; micRef.current = state!.mic
  const mem = useRef({ since: 0, seen: 0, fired: 0, cust: 0, custSeen: 0, entry: 0, empty: 0, emptyFired: 0 })
  const drag = useRef<{ kind: 'move' | 'size'; px: number; py: number; from: Zone } | null>(null)

  useEffect(() => { if (!drag.current) setZone(state!.zone) }, [state!.zone.x, state!.zone.y, state!.zone.w, state!.zone.h])
  const phoneStep = state!.demo?.running === 3
  useEffect(() => { if (phoneStep) mem.current = { ...mem.current, since: 0, seen: 0, fired: 0 } }, [phoneStep])

  const stopRecording = () => {
    clearInterval(recTimer.current)
    clearInterval(recCanvasTimer.current)
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop()
    }
    setRecording(false)
  }

  const start = async () => {
    setMode('starting'); setError('')
    let stream: MediaStream | undefined, detector: ObjectDetector | undefined, timer = 0, dead = false
    const end = () => {
      dead = true; clearTimeout(timer)
      stopRecording()
      streamRef.current = null
      stream?.getTracks().forEach((t) => t.stop()); detector?.close(); detector = undefined
      if (feed.current) feed.current.removeAttribute('src')
    }
    stop.current = end
    try {
      let el: Source
      if (rtsp) {
        el = feed.current!
        await new Promise<void>((ok, bad) => { el.onload = () => ok(); el.onerror = () => bad(new Error('feed')); (el as HTMLImageElement).src = `/api/camera/stream?t=${Date.now()}` })
      } else {
        stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false })
        if (dead || !alive.current) return end()
        streamRef.current = stream
        el = video.current!
        ;(el as HTMLVideoElement).srcObject = stream
        await (el as HTMLVideoElement).play()
      }
      const [w, h] = dims(el); setRatio(w / h)
      const { FilesetResolver, ObjectDetector } = await import('@mediapipe/tasks-vision')
      const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
      const make = (delegate: 'GPU' | 'CPU') => ObjectDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: '/mediapipe/detector.tflite', delegate }, runningMode: 'IMAGE', scoreThreshold: 0.3, maxResults: 12, categoryAllowlist: ['person', 'cell phone'],
      })
      const made = await make('GPU').catch(() => make('CPU'))
      if (dead || !alive.current) { made.close(); return end() }
      detector = made
      if (stream) stream.getVideoTracks()[0].onended = () => { end(); setMode('failed'); setError('The camera was disconnected. Plug it in and start it again.') }
      sessionStorage.setItem('camera', 'on'); setMode('on')

      const look = () => {
        if (dead || !detector) return
        const now = performance.now()
        const ready = el instanceof HTMLVideoElement ? el.readyState >= 2 : el.complete && el.naturalWidth > 0
        if (!document.hidden && ready) {
          const [vw, vh] = dims(el)
          const found: Box[] = detector.detect(el).detections.filter((d) => d.boundingBox).map((d) => ({
            label: d.categories[0].categoryName as Box['label'], score: d.categories[0].score,
            x: d.boundingBox!.originX / vw, y: d.boundingBox!.originY / vh, w: d.boundingBox!.width / vw, h: d.boundingBox!.height / vh,
          })).filter((b) => b.score >= MIN_SCORE[b.label])
          const z = zoneRef.current
          const staff = found.filter((b) => b.label === 'person' && inZone(b, z))
          const customers = found.filter((b) => b.label === 'person' && !inZone(b, z))
          const using = found.some((b) => b.label === 'cell phone' && staff.some((p) => hits(b, p)))
          const m = mem.current
          if (using) { if (!m.since) m.since = now; m.seen = now } else if (m.since && now - m.seen > GAP_MS) m.since = 0
          const cooling = m.fired && now - m.fired < COOLDOWN_MS
          if (using && !cooling && now - m.since >= HOLD_MS) {
            m.fired = now
            api('/api/vision/events', { kind: 'phone', source: 'live', snapshot: snapshot(el, found) }).catch(() => { m.fired = 0 })
          }
          // A customer arriving, and a counter nobody is minding.
          if (customers.length) { if (!m.cust) m.cust = now; m.custSeen = now } else if (m.cust && now - m.custSeen > 3000) { m.cust = 0; m.entry = 0 }
          if (m.cust && !m.entry && now - m.cust >= ENTRY_MS && micRef.current) { m.entry = now; api('/api/vision/events', { kind: 'entry', source: 'live' }).catch(() => { m.entry = 0 }) }
          if (m.cust && !staff.length) { if (!m.empty) m.empty = now } else m.empty = 0
          if (m.empty && now - m.empty >= EMPTY_MS && (!m.emptyFired || now - m.emptyFired > 60000)) { m.emptyFired = now; api('/api/vision/events', { kind: 'empty_counter', source: 'live' }).catch(() => {}) }
          setBoxes(found)
          setHeld(m.since && !cooling ? Math.min(1, (now - m.since) / HOLD_MS) : 0)
        } else mem.current.since = 0
        timer = window.setTimeout(look, 250)
      }
      look()
    } catch (err) {
      end()
      if (!alive.current) return
      const name = (err as Error).name
      setMode('failed')
      setError(rtsp ? 'The shop camera did not respond. Check its address and that ffmpeg is installed, then try again.'
        : name === 'NotAllowedError' ? 'The browser blocked the camera. Click the camera icon in the address bar, allow it, then start again.'
        : name === 'NotFoundError' ? 'No camera found. Connect one and try again.' : 'The camera could not start. Close other apps using it, then start again.')
    }
  }
  const halt = () => { stop.current(); sessionStorage.removeItem('camera'); setMode('off'); setBoxes([]); setHeld(0) }

  useEffect(() => {
    alive.current = true
    if (sessionStorage.getItem('camera') === 'on') start()
    return () => { alive.current = false; stop.current() }
  }, [])

  const grab = (kind: 'move' | 'size') => (e: PointerEvent<SVGElement>) => {
    if (!canEdit) return
    e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { kind, px: e.clientX, py: e.clientY, from: zone }
  }
  const pull = (e: PointerEvent<SVGElement>) => {
    const d = drag.current
    if (!d) return
    const b = (e.currentTarget.ownerSVGElement ?? e.currentTarget).getBoundingClientRect()
    const dx = (e.clientX - d.px) / b.width, dy = (e.clientY - d.py) / b.height, f = d.from
    const lim = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
    setZone(d.kind === 'move' ? { ...f, x: lim(f.x + dx, 0, 1 - f.w), y: lim(f.y + dy, 0, 1 - f.h) } : { ...f, w: lim(f.w + dx, 0.15, 1 - f.x), h: lim(f.h + dy, 0.15, 1 - f.y) })
  }
  const drop = () => { if (drag.current) { drag.current = null; api('/api/zone', zoneRef.current, 'PUT').catch(() => {}) } }
  const live = mode === 'on'
  const demo = pub!.demo

  const startRecording = async () => {
    setRecErr('')
    if (mode !== 'on') {
      setRecErr('Start the camera first to record staff routines and service.')
      return
    }
    if (typeof MediaRecorder === 'undefined') {
      setRecErr('Video recording is not supported in this browser.')
      return
    }
    try {
      let recStream = streamRef.current
      if (!recStream && rtsp && feed.current) {
        const [w, h] = dims(feed.current)
        const c = document.createElement('canvas')
        c.width = w || 640; c.height = h || 480
        const g = c.getContext('2d')!
        recCanvasTimer.current = window.setInterval(() => {
          if (feed.current && feed.current.complete && feed.current.naturalWidth > 0) g.drawImage(feed.current, 0, 0, c.width, c.height)
        }, 100)
        recStream = c.captureStream(10)
      }
      if (!recStream) {
        setRecErr('Camera video stream is not ready yet.')
        return
      }
      const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || ''
      const chunks: Blob[] = []
      const recorder = mime ? new MediaRecorder(recStream, { mimeType: mime }) : new MediaRecorder(recStream)
      const sessionAtStart = recSession
      const started = new Date()
      recStartTs.current = Date.now()
      setRecSec(0)
      recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data) }
      recorder.onstop = () => {
        clearInterval(recTimer.current)
        clearInterval(recCanvasTimer.current)
        const blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' })
        if (!blob.size) return
        const url = URL.createObjectURL(blob)
        const stamp = started.toISOString().slice(0, 16).replace('T', '_').replace(':', '-')
        const slug = sessionAtStart.toLowerCase().replace(/\s+/g, '-')
        const durationS = Math.max(1, Math.round((Date.now() - recStartTs.current) / 1000))
        setClips((cur) => [{
          id: `${Date.now()}`,
          url,
          session: sessionAtStart,
          recordedAt: started.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }),
          durationS,
          filename: `boomerang-${slug}-${stamp}.webm`,
        }, ...cur].slice(0, 5))
      }
      recorder.start(1000)
      recorderRef.current = recorder
      setRecording(true)
      recTimer.current = window.setInterval(() => setRecSec(Math.round((Date.now() - recStartTs.current) / 1000)), 500)
    } catch {
      setRecErr('Could not start video recording on this camera stream.')
    }
  }

  return (
    <section className="card camera">
      <div className="row between">
        <h3>Shop camera</h3>
        <div className="row" style={{ gap: 8 }}>
          {enableRecording && (
            <span className={`chip ${recording ? 'warn' : ''}`} role="status">
              {recording ? `● Recording (${recSec}s)` : 'Not Recording'}
            </span>
          )}
          {live ? <button className="btn sm" onClick={halt}>Stop camera</button> : <button className="btn primary sm" onClick={start} disabled={mode === 'starting'}>{mode === 'starting' ? 'Starting…' : 'Start camera'}</button>}
        </div>
      </div>
      <div className="frame" style={{ aspectRatio: ratio }}>
        <video ref={video} className="feed" muted playsInline style={{ display: live && !rtsp ? 'block' : 'none' }} />
        <img ref={feed} className="feed" alt="Shop camera" style={{ display: live && rtsp ? 'block' : 'none' }} />
        {!live && (demo ? <StoreScene phone={phoneStep} inside={state!.inside} /> : <div className="empty" style={{ position: 'absolute', inset: 0, color: '#9db0d0', alignContent: 'center' }}><b style={{ color: '#fff' }}>Camera is off</b>Start it to watch the counter.</div>)}
        {live && <svg className="overlay" viewBox="0 0 100 100" preserveAspectRatio="none">
          <rect className="zone" x={zone.x * 100} y={zone.y * 100} width={zone.w * 100} height={zone.h * 100} onPointerDown={grab('move')} onPointerMove={pull} onPointerUp={drop} onPointerCancel={drop} style={{ cursor: canEdit ? 'move' : 'default' }} />
          {boxes.map((b, i) => <rect key={i} className={b.label === 'person' ? 'box' : 'box phone'} x={b.x * 100} y={b.y * 100} width={b.w * 100} height={b.h * 100} />)}
          {canEdit && <rect className="corner" x={(zone.x + zone.w) * 100 - 3} y={(zone.y + zone.h) * 100 - 4} width="3" height="4" onPointerDown={grab('size')} onPointerMove={pull} onPointerUp={drop} onPointerCancel={drop} />}
        </svg>}
        {live && boxes.map((b, i) => <span key={i} className={b.label === 'person' ? 'tag' : 'tag phone'} style={{ left: `${Math.max(0, b.x) * 100}%`, top: `${Math.max(0, b.y) * 100}%` }}>{b.label === 'person' ? 'Person' : 'Phone'}</span>)}
        {live && <span className="zonetag" style={{ left: `${zone.x * 100}%`, top: `${(zone.y + zone.h) * 100}%` }}>Staff area{canEdit ? '. Drag to move.' : ''}</span>}
        {held > 0 && <div className="hold"><span>Phone in hand</span><i style={{ width: `${held * 100}%` }} /></div>}
        <span className={live ? 'badge live' : 'badge'}>{live ? '● Live' : demo ? 'Simulated view' : 'Off'}</span>
      </div>
      {live && !state!.mic && <p className="chip warn">Customer arrivals are not tracked while the counter microphone is off.</p>}
      {demo && (
        showStageHeader ? (
          <div className="stack" style={{ gap: 8, paddingTop: 10, borderTop: '1px dashed var(--g-border)' }}>
            <span className="mute" style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Floor Activity Stages
            </span>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button className="btn sm" onClick={() => api('/api/vision/events', { kind: 'entry', source: 'simulated' })}>Customer enters</button>
              <button className="btn sm" onClick={() => api('/api/vision/events', { kind: 'greeted', source: 'simulated' })} disabled={!state!.inside}>Staff greets</button>
              <button className="btn sm" onClick={() => api('/api/vision/events', { kind: 'handover', label: 'Single scoop', amount: 100 })}>Hand over item</button>
            </div>
          </div>
        ) : (
          <div className="row">
            <button className="btn sm" onClick={() => api('/api/vision/events', { kind: 'entry', source: 'simulated' })}>Customer enters</button>
            <button className="btn sm" onClick={() => api('/api/vision/events', { kind: 'greeted', source: 'simulated' })} disabled={!state!.inside}>Staff greets</button>
            <button className="btn sm" onClick={() => api('/api/vision/events', { kind: 'handover', label: 'Single scoop', amount: 100 })}>Hand over item</button>
          </div>
        )
      )}
      {enableRecording && (
        <div className="stack" style={{ gap: 8, paddingTop: 10, borderTop: '1px dashed var(--g-border)' }}>
          <div className="row between" style={{ gap: 10, flexWrap: 'wrap' }}>
            <select
              aria-label="Recording session"
              style={{ width: 'auto', padding: '6px 10px', fontSize: 13 }}
              value={recSession}
              disabled={recording}
              onChange={(e) => setRecSession(e.target.value as SessionKind)}
            >
              <option value="Service Script">Service Script</option>
              <option value="Opening Routine">Opening Routine</option>
              <option value="Closing Routine">Closing Routine</option>
            </select>
            {recording ? (
              <button type="button" className="btn sm" style={{ background: '#FDE7EA', borderColor: '#F0AAB3', color: '#8D2431' }} onClick={stopRecording}>
                Stop Recording
              </button>
            ) : (
              <button type="button" className="btn primary sm" onClick={startRecording}>
                Start Recording
              </button>
            )}
          </div>
          {recErr && <p className="error" style={{ margin: 0 }}>{recErr}</p>}
          {clips.length > 0 && (
            <div className="stack" style={{ gap: 8 }}>
              <span className="mute" style={{ fontSize: 12.5, fontWeight: 700 }}>Recorded Session Clips ({clips.length})</span>
              {clips.map((c) => (
                <div key={c.id} className="stack" style={{ gap: 6, padding: 10, borderRadius: 12, background: 'var(--g-cream)', border: '1px solid var(--g-border)' }}>
                  <div className="row between" style={{ fontSize: 12.5 }}>
                    <b>{c.session} · {c.durationS}s</b>
                    <span className="mute">{c.recordedAt}</span>
                  </div>
                  <video src={c.url} controls style={{ width: '100%', borderRadius: 10, maxHeight: 190, background: '#000' }} />
                  <div className="row end">
                    <a className="btn sm" href={c.url} download={c.filename}>Download clip</a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}
