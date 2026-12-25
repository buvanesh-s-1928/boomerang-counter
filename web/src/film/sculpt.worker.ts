import { pack, sculpt } from './scoop'
onmessage = (e: MessageEvent<{ seed: number; detail: number; skirt: number }>) => {
  const c = pack(sculpt(e.data.seed, e.data.detail, e.data.skirt));
  (postMessage as (m: unknown, t: Transferable[]) => void)(c, [c.position.buffer, c.normal.buffer, c.fold.buffer, c.index.buffer])
}
