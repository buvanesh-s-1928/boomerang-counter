import { FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision'

/** Finds people and phones in a picture. It has a thread to itself, so the till never waits for it. */
let eye: ObjectDetector | undefined
onmessage = async (e: MessageEvent<{ start?: true; frame?: ImageBitmap }>) => {
  if (e.data.start) {
    try {
      const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
      eye = await ObjectDetector.createFromOptions(files, { baseOptions: { modelAssetPath: '/mediapipe/detector.tflite', delegate: 'CPU' }, runningMode: 'IMAGE', scoreThreshold: .28, maxResults: 12, categoryAllowlist: ['person', 'cell phone'] })
      postMessage({ ready: true })
    } catch (err) { postMessage({ failed: String(err) }) }
    return
  }
  const f = e.data.frame; if (!f || !eye) return
  const t = performance.now(), W = f.width, H = f.height
  const found = eye.detect(f).detections.flatMap((d) => { const b = d.boundingBox, c = d.categories[0], person = c.categoryName === 'person'
    return !b || (person && c.score < .42) ? [] : [{ what: person ? 'person' : 'phone', x: b.originX / W, y: b.originY / H, w: b.width / W, h: b.height / H }] })
  f.close(); postMessage({ found, ms: performance.now() - t })
}
