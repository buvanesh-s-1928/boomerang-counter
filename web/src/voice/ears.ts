import type { Lang } from './lang'
import type { MicVAD } from '@ricky0123/vad-web'

/** 16 kHz mono samples to a WAV file the server understands. */
export function toWav(samples: Float32Array): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf)
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true)
  return new Blob([buf], { type: 'audio/wav' })
}

export type Ears = { pause: () => void; resume: () => void; stop: () => void }
type Opts = {
  onSegment: (audio: Float32Array, startedWhileMuted: boolean) => void
  onLevel?: (level: number) => void
  onSpeechState?: (speaking: boolean) => void
  onEnded?: () => void
  onError: (message: string, code?: 'denied' | 'unavailable' | 'error') => void
}

/** Always-on listening. Cuts the microphone into spoken phrases on this computer; nothing is sent until a phrase ends. */
export async function startEars(o: Opts): Promise<Ears> {
  const { MicVAD } = await import('@ricky0123/vad-web')
  let muted = false
  let tainted = false
  let smooth = 0
  let stopped = false
  let vad: MicVAD | undefined
  let activeStream: MediaStream | undefined

  try {
    vad = await MicVAD.new({
      model: 'v5',
      baseAssetPath: '/vad/',
      onnxWASMBasePath: '/ort/vad/',
      ortConfig: (ort) => { ort.env.wasm.numThreads = 1 },
      getStream: async () => {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        })
        activeStream = s
        for (const track of s.getAudioTracks()) {
          track.onended = () => {
            if (!stopped) o.onEnded?.()
          }
        }
        return s
      },
      positiveSpeechThreshold: 0.42,
      negativeSpeechThreshold: 0.28,
      redemptionMs: 380,
      preSpeechPadMs: 380,
      minSpeechMs: 180,
      onSpeechStart: () => {
        tainted = muted
        if (!muted) o.onSpeechState?.(true)
      },
      onVADMisfire: () => {
        tainted = false
        o.onSpeechState?.(false)
      },
      onSpeechEnd: (audio) => {
        const t = tainted
        tainted = false
        o.onSpeechState?.(false)
        o.onSegment(audio, t || muted)
      },
      onFrameProcessed: (p) => {
        smooth = smooth * 0.55 + (muted ? 0 : p.isSpeech) * 0.45
        o.onLevel?.(smooth)
      },
    })
    await vad.start()
  } catch (e) {
    const name = (e as Error)?.name || ''
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      o.onError('Microphone permission denied. Allow access in your browser and try again.', 'denied')
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      o.onError('Microphone unavailable. Connect a microphone and try again.', 'unavailable')
    } else {
      o.onError('Microphone unavailable. Close other apps using it and try again.', 'error')
    }
    throw e
  }

  return {
    pause: () => { muted = true },
    resume: () => { muted = false },
    stop: () => {
      stopped = true
      activeStream?.getTracks().forEach((t) => { t.onended = null; t.stop() })
      vad?.destroy()
    },
  }
}

export async function listen(audio: Float32Array, mode: 'wake' | 'talk', lang: Lang = 'en'): Promise<{ text: string; wake?: boolean; rest?: string }> {
  const r = await fetch(`/api/speech/listen?mode=${mode}&lang=${lang}`, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: toWav(audio) })
  if (!r.ok) throw new Error(r.status === 503 ? 'starting' : 'failed')
  return r.json()
}
