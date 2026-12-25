import { useEffect, useRef, useState } from 'react'

/** Keeps a screen in step with the counter. Reconnects by itself, quickly at first. */
export function useSocket<T>(screen: 'staff' | 'customer', on = true) {
  const [state, setState] = useState<T | null>(null)
  const [online, setOnline] = useState(true)
  const tries = useRef(0)
  useEffect(() => {
    if (!on) return
    let ws: WebSocket, timer = 0, over = false
    const open = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/${screen}`)
      ws.onmessage = (e) => { tries.current = 0; setOnline(true); setState(JSON.parse(e.data)) }
      ws.onclose = () => {
        if (over) return
        if (++tries.current > 1) setOnline(false)
        timer = window.setTimeout(open, Math.min(4000, 250 * 2 ** tries.current))
      }
    }
    open()
    return () => { over = true; clearTimeout(timer); ws.close() }
  }, [screen, on])
  return { state, online }
}
