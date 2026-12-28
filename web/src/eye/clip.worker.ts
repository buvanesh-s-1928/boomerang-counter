// CLIP looks at one picture and answers with 512 numbers. It works here, off the screen's own thread, so the film never stutters.
import * as ort from 'onnxruntime-web/wasm'

ort.env.wasm.wasmPaths = '/clip/'; ort.env.wasm.numThreads = 1   // several threads hang inside a bundled worker, and one is quick enough
const MEAN = [.48145466, .4578275, .40821073], DEV = [.26862954, .26130258, .27577711], S = 224
const model = ort.InferenceSession.create('/clip/vision.onnx', { executionProviders: ['wasm'] })
model.then(() => postMessage({ ready: true }), () => postMessage({ ready: false }))
onmessage = async (e: MessageEvent<{ id: number; px: Uint8ClampedArray }>) => {
  const { id, px } = e.data, x = new Float32Array(3 * S * S)
  for (let i = 0; i < S * S; i++) for (let c = 0; c < 3; c++) x[c * S * S + i] = (px[i * 4 + c] / 255 - MEAN[c]) / DEV[c]
  try {
    const v = (await (await model).run({ pixel_values: new ort.Tensor('float32', x, [1, 3, S, S]) })).image_embeds.data as Float32Array, n = Math.hypot(...v)
    postMessage({ id, v: v.map((k) => k / n) })
  } catch { postMessage({ id, v: null }) }
}
