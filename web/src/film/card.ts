/** Whether this computer draws with a small chip, like the Raspberry Pi's. Measured on a Pi 5 at 1920x1080: 9 pictures a second as drawn for a laptop, 31 with the simpler surface, softer picture and resting shadows. */
let known: boolean | undefined
export function smallCard() {
  if (known !== undefined) return known
  const g = document.createElement('canvas').getContext('webgl2'), x = g?.getExtension('WEBGL_debug_renderer_info')
  known = !!g && /V3D|VideoCore|SwiftShader|llvmpipe/i.test(String(g.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : g.RENDERER))); g?.getExtension('WEBGL_lose_context')?.loseContext()
  return known
}
