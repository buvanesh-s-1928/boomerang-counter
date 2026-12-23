import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useEvents, useLive } from '../live'
import { Modal } from '../ui'
import { useCounterMic, type MicState, type MicStatus } from './counterMic'

type VoiceCtx = {
  state: MicState
  status: MicStatus
  level: number
  error: string
  enabled: boolean
  said: Set<string>
  start: () => Promise<void>
  stop: () => void
  requestStart: () => void
  toggleItem: (key: string) => void
}

const Ctx = createContext<VoiceCtx | null>(null)

export function VoiceProvider({ children }: { children: ReactNode }) {
  const { pub } = useLive()
  const isStaff = !!pub?.user && pub.user.role === 'staff'
  const enabled = isStaff && !!pub?.sop.listen
  const [said, setSaid] = useState<Set<string>>(new Set())
  const [notice, setNotice] = useState(false)
  const resetTimer = useRef<number>(0)

  const markHits = useCallback((hits: string[]) => {
    if (!hits.length) return
    setSaid((s) => {
      let changed = false
      for (const h of hits) if (!s.has(h)) changed = true
      return changed ? new Set([...s, ...hits]) : s
    })
  }, [])

  const mic = useCounterMic(enabled, markHits)

  useEvents((e) => {
    if (e.type === 'sop') markHits(e.data.hits)
    if (e.type === 'bill') {
      clearTimeout(resetTimer.current)
      resetTimer.current = window.setTimeout(() => setSaid(new Set()), 30000)
    }
  })

  // Cleanly stop audio resources if staff signs out or SOP listening is disabled
  useEffect(() => {
    if (!enabled && (mic.state === 'on' || mic.state === 'starting')) {
      mic.stop()
    }
  }, [enabled, mic.state, mic.stop])

  useEffect(() => () => clearTimeout(resetTimer.current), [])

  const requestStart = useCallback(() => {
    if (!enabled) return
    if (sessionStorage.getItem('noticed')) {
      void mic.start()
    } else {
      setNotice(true)
    }
  }, [enabled, mic])

  const toggleItem = useCallback((key: string) => {
    setSaid((cur) => {
      const next = new Set(cur)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  return (
    <Ctx.Provider
      value={{
        state: mic.state,
        status: mic.status,
        level: mic.level,
        error: mic.error,
        enabled,
        said,
        start: mic.start,
        stop: mic.stop,
        requestStart,
        toggleItem,
      }}
    >
      {children}
      <Modal open={notice} onClose={() => setNotice(false)}>
        <h3>Before the microphone starts</h3>
        <p>{pub?.sop.notice}</p>
        <div className="row end">
          <button type="button" className="g-btn" onClick={() => setNotice(false)}>Cancel</button>
          <button
            type="button"
            className="g-btn primary"
            onClick={() => {
              sessionStorage.setItem('noticed', '1')
              setNotice(false)
              void mic.start()
            }}
          >
            I understand
          </button>
        </div>
      </Modal>
    </Ctx.Provider>
  )
}

export function useVoice(): VoiceCtx {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useVoice must be used inside VoiceProvider')
  return ctx
}
