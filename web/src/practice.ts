import { useSyncExternalStore } from 'react'
import { api } from './api'

/** A scale made of software, for showing the counter without the real one. Everything it weighs is marked as a test. */
let grams = 0, on = false, pouring = false, timer: ReturnType<typeof setInterval> | undefined, still = 0
const heard = new Set<() => void>(), tell = () => heard.forEach((f) => f())
const beat = () => {
  if (pouring) { grams = Math.min(1500, grams + 14 + Math.round(Math.random() * 8)); still = 0 } else still++
  api('scale', { grams, steady: still > 1, test: true }).catch(() => {}); if (pouring) tell()
}
export const practice = {
  start() { if (on) return; on = true; grams = 0; timer = setInterval(beat, 220); beat(); tell() },
  stop() { on = pouring = false; clearInterval(timer); tell() },
  pour(yes: boolean) { pouring = yes; tell() },
  lift() { grams = 0; pouring = false; still = 0; tell() },
}
const snap = () => `${on}/${pouring}/${grams > 0}`
export function usePractice() {
  const [a, b, c] = useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f) }, snap).split('/')
  return { on: a === 'true', pouring: b === 'true', full: c === 'true' }
}
