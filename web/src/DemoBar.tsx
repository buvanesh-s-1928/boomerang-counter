import { useEffect, useRef, useState } from 'react'
import { send, useEvents, useLive } from './live'

export function DemoBar() {
  const { state, go } = useLive()
  const [hidden, setHidden] = useState(false)
  const [armed, setArmed] = useState(false)
  const [note, setNote] = useState('')
  const follow = useRef(false) // only the tab that started the demo changes screens
  const demo = state!.demo!
  const next = demo.done >= 6 ? 1 : demo.done + 1

  useEvents((e) => {
    if (e.type === 'demo' && e.data.goto && follow.current) go('/' + e.data.goto)
    if (e.type === 'demo') setNote('')
  })

  const run = async (path: string) => {
    follow.current = true
    try {
      const r = await send(path)
      if (r.started === false) setNote('Still running this step')
    } catch { setNote('The server did not respond') }
  }
  const step = () => run(`/api/demo/step/${next}`)
  const reset = () => {
    if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 3000); return }
    setArmed(false); run('/api/demo/reset')
  }

  const keys = useRef({ step, reset })
  keys.current = { step, reset }
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || t.closest('input,textarea,select,dialog')) return
      const k = e.key.toLowerCase()
      if (k === 'n') keys.current.step()
      if (k === 'r') keys.current.reset()
      if (k === 'h') setHidden((v) => !v)
    }
    addEventListener('keydown', down)
    return () => removeEventListener('keydown', down)
  }, [])

  if (hidden) return null
  return (
    <aside className="demobar" aria-label="Demo controls">
      <ol>{demo.titles.map((t, i) => (
        <li key={t} className={demo.running === i + 1 ? 'now' : i < demo.done ? 'done' : ''} aria-current={demo.running === i + 1 ? 'step' : undefined}>{t}</li>
      ))}</ol>
      <span className="note" aria-live="polite">{note}</span>
      <button className="go" onClick={step} disabled={demo.busy} title="Press N">{demo.busy ? 'Running' : demo.done >= 6 ? 'Start again' : 'Next step'}</button>
      <button onClick={() => run('/api/demo/run')} disabled={demo.busy}>Run all</button>
      <button onClick={reset} title="Press R twice">{armed ? 'Sure?' : 'Reset'}</button>
      <button onClick={() => setHidden(true)} title="Press H to bring it back">Hide</button>
    </aside>
  )
}
