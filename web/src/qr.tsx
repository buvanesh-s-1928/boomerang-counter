import qrcode from 'qrcode-generator'
import { useMemo } from 'react'

export function upiLink(p: { upi_id: string; payee: string }, amount: number, note: string) {
  const q = (s: string) => encodeURIComponent(s)
  return `upi://pay?pa=${q(p.upi_id)}&pn=${q(p.payee)}&am=${amount.toFixed(2)}&cu=INR&tn=${q(note.slice(0, 40))}`
}

/** A QR code drawn as SVG on this computer. Nothing is sent anywhere to make it. */
export function Qr({ value, size = 220, label }: { value: string; size?: number; label: string }) {
  const svg = useMemo(() => {
    const q = qrcode(0, 'M'); q.addData(value); q.make()
    return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
  }, [value])
  return <div className="qr" role="img" aria-label={label} style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />
}
