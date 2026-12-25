// Fetches the two ready-made models once, so the app never needs the internet for them.   npm run models
//   CLIP ViT-B/32 by OpenAI (MIT), 89 MB, tells flavours apart.   EfficientDet-Lite2 by Google (Apache 2.0) watches the counter:  npm run models camera
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

async function get(url, to, sha) {
  if (!existsSync(to)) {
    const r = await fetch(url)
    if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`)
    writeFileSync(to, Buffer.from(await r.arrayBuffer()))
  }
  if (sha && createHash('sha256').update(readFileSync(to)).digest('hex') !== sha) throw new Error(`${to} did not arrive whole. Delete it and run this again.`)
}
mkdirSync('public/clip', { recursive: true })
for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) copyFileSync(`node_modules/onnxruntime-web/dist/${f}`, `public/clip/${f}`)
await get('https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/onnx/vision_model_quantized.onnx', 'public/clip/vision.onnx', '583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299')
if (process.argv.includes('camera')) {
  const out = 'public/mediapipe'; mkdirSync(`${out}/wasm`, { recursive: true })
  for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) copyFileSync(`node_modules/@mediapipe/tasks-vision/wasm/${f}`, `${out}/wasm/${f}`)
  await get('https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite2/float16/1/efficientdet_lite2.tflite', `${out}/detector.tflite`)
}
console.log('Models are ready.')
