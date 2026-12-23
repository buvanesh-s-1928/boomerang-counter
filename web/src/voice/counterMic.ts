import { useCallback, useEffect, useRef, useState } from 'react'
import { startEars, toWav, type Ears } from './ears'
import { classifySop } from './sopMatch'

export type MicState = 'off' | 'starting' | 'on' | 'error'
export type MicStatus = 'ready' | 'starting' | 'listening' | 'speech' | 'recognised' | 'updated' | 'denied' | 'unavailable' | 'error'

type SpeechRecLike = {
  continuous: boolean
  interimResults: boolean
  lang: string
  maxAlternatives: number
  onresult: ((ev: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; [idx: number]: { transcript: string; confidence?: number } }> }) => void) | null
  onerror: ((ev: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

function getSpeechRecCtor(): (new () => SpeechRecLike) | null {
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRecLike; webkitSpeechRecognition?: new () => SpeechRecLike }
  return w.SpeechRecognition || w.webkitSpeechRecognition || null
}

/** Listens at the counter for the service script. Each phrase is checked in real time and discarded immediately. */
export function useCounterMic(enabled: boolean, onHits?: (hits: string[]) => void) {
  const [state, setState] = useState<MicState>('off')
  const [status, setStatus] = useState<MicStatus>('ready')
  const [level, setLevel] = useState(0)
  const [error, setError] = useState('')

  const ears = useRef<Ears | undefined>(undefined)
  const srRef = useRef<SpeechRecLike | undefined>(undefined)
  const startingRef = useRef(false)
  const wantActiveRef = useRef(false)
  const ping = useRef(0)
  const lv = useRef(0)
  const statusResetRef = useRef(0)
  const retryTimerRef = useRef(0)
  const retriesRef = useRef(0)
  const srRestartTimer = useRef(0)
  const recentKeys = useRef<Map<string, number>>(new Map())
  const onHitsRef = useRef(onHits)
  onHitsRef.current = onHits

  const flashStatus = useCallback((next: 'recognised' | 'updated', ms = 2200) => {
    clearTimeout(statusResetRef.current)
    setStatus(next)
    statusResetRef.current = window.setTimeout(() => {
      if (wantActiveRef.current) setStatus('listening')
    }, ms)
  }, [])

  const applyServerResult = useCallback((hits: string[] | undefined, heard?: boolean) => {
    if (hits && hits.length > 0) {
      const now = Date.now()
      for (const h of hits) recentKeys.current.set(h, now)
      onHitsRef.current?.(hits)
      flashStatus('updated', 2400)
    } else if (heard) {
      flashStatus('recognised', 1500)
    }
  }, [flashStatus])

  const sendTranscriptText = useCallback(async (text: string) => {
    const matched = classifySop(text)
    if (!matched.length) return
    const now = Date.now()
    const fresh = matched.filter((k) => now - (recentKeys.current.get(k) ?? 0) > 4000)
    if (!fresh.length) return
    for (const k of fresh) recentKeys.current.set(k, now)
    flashStatus('recognised', 900)
    try {
      const res = await fetch('/api/sop/listen', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      if (res.ok) {
        const data = (await res.json()) as { hits?: string[]; heard?: boolean }
        applyServerResult(data.hits, true)
      }
    } catch {
      // ignore network error; local VAD path continues
    }
  }, [applyServerResult, flashStatus])

  const stopSpeechBooster = useCallback(() => {
    clearTimeout(srRestartTimer.current)
    if (srRef.current) {
      srRef.current.onresult = null
      srRef.current.onerror = null
      srRef.current.onend = null
      try { srRef.current.abort() } catch { /* noop */ }
      srRef.current = undefined
    }
  }, [])

  const stop = useCallback(() => {
    wantActiveRef.current = false
    startingRef.current = false
    retriesRef.current = 0
    clearTimeout(retryTimerRef.current)
    clearTimeout(statusResetRef.current)
    clearInterval(ping.current)
    stopSpeechBooster()
    ears.current?.stop()
    ears.current = undefined
    lv.current = 0
    setLevel(0)
    setState('off')
    setStatus('ready')
    sessionStorage.removeItem('mic')
  }, [stopSpeechBooster])

  const startSpeechBooster = useCallback(() => {
    const Ctor = getSpeechRecCtor()
    if (!Ctor || srRef.current || !wantActiveRef.current) return
    let disabled = false
    const launch = () => {
      if (disabled || !wantActiveRef.current) return
      try {
        const sr = new Ctor()
        sr.continuous = true
        sr.interimResults = true
        sr.lang = 'en-IN'
        sr.maxAlternatives = 3
        sr.onresult = (ev) => {
          if (!wantActiveRef.current) return
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const res = ev.results[i]
            const alt = res?.[0]
            const text = alt?.transcript?.trim() || ''
            if (!text) continue
            if (!res.isFinal) {
              setStatus((cur) => (cur === 'updated' ? cur : 'speech'))
              const interimHits = classifySop(text)
              const conf = alt?.confidence
              if (interimHits.length > 0 && (conf === undefined || conf === 0 || conf >= 0.72)) {
                void sendTranscriptText(text)
              }
            } else {
              // Check top alternatives so accent variations aren't lost on alt[0]
              let picked = text
              for (let a = 0; a < Math.min(3, (res as unknown as { length?: number }).length || 1); a++) {
                const candidate = res[a]?.transcript?.trim() || ''
                if (classifySop(candidate).length > 0) {
                  picked = candidate
                  break
                }
              }
              if (classifySop(picked).length > 0) {
                void sendTranscriptText(picked)
              } else {
                flashStatus('recognised', 1200)
              }
            }
          }
        }
        sr.onerror = (ev) => {
          if (ev.error === 'network' || ev.error === 'not-allowed' || ev.error === 'service-not-allowed' || ev.error === 'audio-capture') {
            disabled = true
            stopSpeechBooster()
          }
        }
        sr.onend = () => {
          srRef.current = undefined
          if (!disabled && wantActiveRef.current) {
            clearTimeout(srRestartTimer.current)
            srRestartTimer.current = window.setTimeout(launch, 450)
          }
        }
        srRef.current = sr
        sr.start()
      } catch {
        disabled = true
        srRef.current = undefined
      }
    }
    launch()
  }, [flashStatus, sendTranscriptText, stopSpeechBooster])

  const start = useCallback(async () => {
    if (ears.current || startingRef.current || !enabled) return
    startingRef.current = true
    wantActiveRef.current = true
    setState('starting')
    setStatus('starting')
    setError('')
    try {
      const instance = await startEars({
        onSegment: (a, muted) => {
          if (muted || !wantActiveRef.current) return
          fetch('/api/sop/listen', {
            method: 'POST',
            headers: { 'Content-Type': 'audio/wav' },
            body: toWav(a),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((data: { hits?: string[]; heard?: boolean } | null) => {
              if (data) applyServerResult(data.hits, data.heard)
            })
            .catch(() => {})
        },
        onLevel: (l) => { lv.current = l },
        onSpeechState: (speaking) => {
          if (!wantActiveRef.current) return
          if (speaking) {
            clearTimeout(statusResetRef.current)
            setStatus((cur) => (cur === 'updated' ? cur : 'speech'))
          } else {
            setStatus((cur) => (cur === 'speech' ? 'listening' : cur))
          }
        },
        onEnded: () => {
          if (!wantActiveRef.current) return
          stopSpeechBooster()
          ears.current?.stop()
          ears.current = undefined
          if (retriesRef.current < 2) {
            retriesRef.current += 1
            setState('starting')
            setStatus('starting')
            clearTimeout(retryTimerRef.current)
            retryTimerRef.current = window.setTimeout(() => {
              if (wantActiveRef.current) void start()
            }, 1500)
          } else {
            wantActiveRef.current = false
            setState('error')
            setStatus('unavailable')
            setError('Microphone disconnected. Click Start mic to resume.')
            sessionStorage.removeItem('mic')
          }
        },
        onError: (msg, code) => {
          setError(msg)
          setStatus(code === 'denied' ? 'denied' : code === 'unavailable' ? 'unavailable' : 'error')
        },
      })
      if (!wantActiveRef.current) {
        instance.stop()
        return
      }
      ears.current = instance
      retriesRef.current = 0
      const beat = () => fetch('/api/sop/ping', { method: 'POST' }).catch(() => {})
      beat()
      clearInterval(ping.current)
      ping.current = window.setInterval(beat, 15000)
      sessionStorage.setItem('mic', '1')
      setState('on')
      setStatus('listening')
      startSpeechBooster()
    } catch {
      wantActiveRef.current = false
      setState('error')
    } finally {
      startingRef.current = false
    }
  }, [applyServerResult, enabled, startSpeechBooster, stopSpeechBooster])

  useEffect(() => {
    const t = setInterval(() => setLevel(lv.current), 100)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    if (sessionStorage.getItem('mic')) void start()
    return () => {
      wantActiveRef.current = false
      clearTimeout(retryTimerRef.current)
      clearTimeout(statusResetRef.current)
      clearInterval(ping.current)
      stopSpeechBooster()
      ears.current?.stop()
      ears.current = undefined
    }
  }, [start, stopSpeechBooster])

  return { state, status, level, error, start, stop }
}
