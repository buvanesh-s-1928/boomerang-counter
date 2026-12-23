/** The shop's voice. Each sentence is made on this computer, then played; the next sentence is prepared while one plays. */
import { getLang } from './lang'

let ctx: AudioContext | undefined
let analyser: AnalyserNode | undefined
let current: AudioBufferSourceNode | undefined
let cancelled = 0

export function audio() {
  if (!ctx) {
    ctx = new AudioContext()
    analyser = ctx.createAnalyser(); analyser.fftSize = 256; analyser.connect(ctx.destination)
  }
  return { ctx, analyser: analyser! }
}
export const unlock = () => audio().ctx.resume()

export function level(): number {
  if (!analyser) return 0
  const d = new Uint8Array(analyser.fftSize); analyser.getByteTimeDomainData(d)
  let s = 0
  for (const x of d) s += ((x - 128) / 128) ** 2
  return Math.min(1, Math.sqrt(s / d.length) * 3.2)
}

const sentences = (t: string) => t.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) ?? []

let slow = false
/** Easy mode: speak more slowly. */
export const setSlow = (on: boolean) => { slow = on }

async function fetchWav(text: string, tries = 4): Promise<AudioBuffer> {
  for (let i = 0; ; i++) {
    const r = await fetch('/api/speech/say', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang: getLang(), slow }) })
    if (r.ok) return audio().ctx.decodeAudioData(await r.arrayBuffer())
    if (r.status !== 503 || i >= tries) throw new Error('voice')
    await new Promise((res) => setTimeout(res, 1500))   // the voice is still warming up
  }
}

export function chime(up: boolean) {
  const { ctx } = audio(), t = ctx.currentTime
  ;(up ? [660, 990] : [660, 440]).forEach((f, i) => {
    const o = ctx.createOscillator(), g = ctx.createGain()
    o.type = 'sine'; o.frequency.value = f
    g.gain.setValueAtTime(0, t + i * 0.1); g.gain.linearRampToValueAtTime(0.12, t + i * 0.1 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.1 + 0.22)
    o.connect(g).connect(ctx.destination); o.start(t + i * 0.1); o.stop(t + i * 0.1 + 0.25)
  })
}

export function stopSpeaking() { cancelled++; try { current?.stop() } catch { /* already finished */ } }

/** Speaks the text. Resolves when finished or cancelled. Calls onDuration so the counter microphone can stay quiet meanwhile. */
export async function speak(text: string, onDuration?: (seconds: number) => void): Promise<void> {
  const mine = ++cancelled
  const parts = sentences(text)
  if (!parts.length) return
  const { ctx, analyser } = audio()
  await ctx.resume()
  let next: Promise<AudioBuffer> | undefined = fetchWav(parts[0])
  for (let i = 0; i < parts.length; i++) {
    const buf = await next!
    if (mine !== cancelled) return
    next = i + 1 < parts.length ? fetchWav(parts[i + 1]) : undefined
    next?.catch(() => {})
    onDuration?.(buf.duration)
    await new Promise<void>((done) => {
      const src = ctx.createBufferSource()
      src.buffer = buf; src.connect(analyser); current = src
      src.onended = () => done(); src.start()
    })
    if (mine !== cancelled) return
  }
}
