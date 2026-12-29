/** Opens the camera picked in Settings. If it is busy or gone, the first one that works: on the Pi, the scale reader always holds one. */
export async function openCamera(want: MediaTrackConstraints, id = localStorage.getItem('camera') ?? '') {
  const open = (deviceId?: string) => navigator.mediaDevices.getUserMedia({ video: deviceId ? { ...want, deviceId: { exact: deviceId } } : want })
  try { return await open(id) } catch (e) {
    if (['NotAllowedError', 'NotFoundError'].includes((e as Error).name)) throw e
    for (const d of await navigator.mediaDevices.enumerateDevices()) if (d.kind === 'videoinput' && d.deviceId && d.deviceId !== id) try { return await open(d.deviceId) } catch { /* try the next one */ }
    throw e
  }
}
