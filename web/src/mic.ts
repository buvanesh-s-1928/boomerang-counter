/** Listens for one short phrase and stops by itself when the person stops talking. Returns 16 kHz mono WAV. */
export async function listen(onLevel: (v: number) => void, signal: AbortSignal): Promise<Blob> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true } })
  const ctx = new AudioContext({ sampleRate: 16000 }), src = ctx.createMediaStreamSource(stream), node = ctx.createScriptProcessor(1024, 1, 1)
  const parts: Float32Array[] = []
  let floor = .02, spoke = 0, quiet = 0, n = 0
  await new Promise<void>((done) => {
    signal.addEventListener('abort', () => done())
    node.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0).slice(), rms = Math.sqrt(d.reduce((a, x) => a + x * x, 0) / d.length)
      parts.push(d); n++; onLevel(Math.min(1, rms * 9))
      if (n < 5) floor = Math.max(.004, Math.min(floor, rms))
      if (rms > floor * 2.5 + .004) { spoke++; quiet = 0 } else quiet++
      if ((spoke > 3 && quiet > 14) || (spoke < 3 && n > 80) || n > 125) done()       // about 0.9 s of quiet, 5 s of nothing, or 8 s in all
    }
    src.connect(node); node.connect(ctx.destination)
  })
  stream.getTracks().forEach((t) => t.stop()); node.disconnect(); await ctx.close()
  const len = parts.reduce((a, p) => a + p.length, 0), v = new DataView(new ArrayBuffer(44 + len * 2))
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF'); v.setUint32(4, 36 + len * 2, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, len * 2, true)
  let at = 44
  for (const p of parts) for (const x of p) { v.setInt16(at, Math.max(-1, Math.min(1, x)) * 32767, true); at += 2 }
  return new Blob([v], { type: 'audio/wav' })
}
