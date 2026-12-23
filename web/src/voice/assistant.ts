import { useCallback, useEffect, useRef, useState } from 'react'
import { startEars, listen, type Ears } from './ears'
import { getLang } from './lang'
import { chime, level as mouthLevel, speak, stopSpeaking, unlock } from './mouth'

export type Phase = 'idle' | 'sleeping' | 'awake' | 'thinking' | 'speaking'
type Reply = { reply: string; done?: boolean }
type Opts = { handsFree: boolean; greeting: () => Promise<string>; respond: (text: string) => Promise<Reply>; idleMs?: number; onSleep?: () => void }
const BYE = /\b(goodbye|bye|never ?mind|stop listening|that'?s all for now)\b|अलविदा|बाय बाय|धन्यवाद बस/i
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A hands-free assistant: sleeps until it hears the wake phrase, listens like Siri, answers out loud, then goes back to sleep. */
export function useAssistant(o: Opts) {
  const [phase, setPhaseState] = useState<Phase>('idle')
  const [level, setLevel] = useState(0)
  const [heard, setHeard] = useState(''), [said, setSaid] = useState(''), [error, setError] = useState('')
  const phaseRef = useRef<Phase>('idle'), opts = useRef(o), ears = useRef<Ears | undefined>(undefined), idle = useRef(0), busy = useRef(false), micLevel = useRef(0)
  opts.current = o
  const setPhase = (p: Phase) => { phaseRef.current = p; setPhaseState(p) }

  useEffect(() => {
    let raf = 0, last = 0
    const tick = (t: number) => {
      if (t - last > 50) { last = t; setLevel(phaseRef.current === 'speaking' ? mouthLevel() : micLevel.current) }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  const arm = () => {
    clearTimeout(idle.current)
    idle.current = window.setTimeout(() => { if (phaseRef.current === 'awake') { setPhase('sleeping'); chime(false); opts.current.onSleep?.() } }, opts.current.idleMs ?? 20000)
  }

  const talkOut = async (text: string) => {
    setSaid(text); setPhase('speaking'); ears.current?.pause()
    try { await speak(text, (s) => { fetch('/api/kiosk/speaking', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seconds: s }) }).catch(() => {}) }) }
    catch { setError('The voice is still starting. You can read the answer on screen.') }
    await wait(350)
    ears.current?.resume()
  }

  const utter = async (text: string) => {
    setHeard(text); setPhase('thinking'); setError('')
    if (BYE.test(text)) { await talkOut(getLang() === 'hi' ? 'ठीक है। जब तैयार हों, हे बूमरैंग कहिए।' : 'Alright. Say Hey Boomerang whenever you are ready.'); setPhase('sleeping'); return }
    let r: Reply
    try { r = await opts.current.respond(text) } catch { r = { reply: 'Sorry, I could not do that. Please try once more.' } }
    await talkOut(r.reply)
    if (r.done) { setPhase('sleeping'); return }
    setPhase('awake'); arm()
  }

  const onSegment = async (audio: Float32Array, tainted: boolean) => {
    const p = phaseRef.current
    if (tainted || busy.current || (p !== 'sleeping' && p !== 'awake') || (p === 'sleeping' && !opts.current.handsFree)) return
    busy.current = true
    try {
      if (p === 'sleeping') {
        const r = await listen(audio, 'wake', 'en')   // the wake phrase is English whatever language the customer uses
        if (!r.wake) return
        chime(true); setPhase('awake'); arm()
        if (getLang() === 'en' && r.rest && r.rest.trim().split(/\s+/).length > 1) await utter(r.rest)
        else { await talkOut(await opts.current.greeting()); setPhase('awake'); arm() }
      } else {
        clearTimeout(idle.current); setPhase('thinking')
        const r = await listen(audio, 'talk', getLang())
        if (!r.text) { setPhase('awake'); arm(); return }   // a cough or background noise
        await utter(r.text)
      }
    } catch (e) {
      if ((e as Error).message === 'starting') setError('The voice is warming up. Try again in a moment.')
      else setError('I could not hear that. Please try again.')
      setPhase(p === 'sleeping' ? 'sleeping' : 'awake')
    } finally { busy.current = false }
  }

  const start = useCallback(async () => {
    setError('')
    try {
      await unlock()
      ears.current?.stop()
      ears.current = await startEars({ onSegment: (a, t) => { onSegment(a, t) }, onLevel: (l) => { micLevel.current = l }, onError: setError })
      setPhase('sleeping')
    } catch { setPhase('idle') }
  }, [])

  const talk = useCallback(async () => {
    if (phaseRef.current === 'idle') await start()
    stopSpeaking(); chime(true); setPhase('awake'); arm()
  }, [start])

  const ask = useCallback(async (text: string) => { if (phaseRef.current === 'idle') await start(); stopSpeaking(); await utter(text) }, [start])
  useEffect(() => () => { clearTimeout(idle.current); ears.current?.stop(); stopSpeaking() }, [])

  return { phase, level, heard, said, error, start, talk, ask, sleep: () => setPhase('sleeping') }
}
