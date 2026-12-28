/** Decides when a phone is really being used: it must be in someone's hand in most looks over several seconds. A glance or a passing object is not enough. */
export type Box = { what: 'person' | 'phone'; x: number; y: number; w: number; h: number }
export const WINDOW_MS = 6000, SHARE = .6, LEAST = 6, REST_MS = 60_000
/** Held means the middle of the phone is inside the person, and it is phone-sized next to them. */
export function held(found: Box[]) {
  const people = found.filter((b) => b.what === 'person')
  return found.find((b) => b.what === 'phone' && people.some((p) => { const x = b.x + b.w / 2, y = b.y + b.h / 2, share = b.w * b.h / (p.w * p.h); return x > p.x && x < p.x + p.w && y > p.y && y < p.y + p.h && share > .002 && share < .15 }))
}
export class Held {
  private looks: { t: number; yes: boolean }[] = []
  private told = -REST_MS
  /** Returns true once for each stretch of phone use. */
  add(t: number, yes: boolean) {
    this.looks.push({ t, yes })
    while (this.looks.length && t - this.looks[0].t > WINDOW_MS) this.looks.shift()
    if (!this.using(t) || t - this.told < REST_MS) return false
    this.told = t; return true
  }
  using(t: number) { const n = this.looks.length, yes = this.looks.filter((l) => l.yes).length; return n >= LEAST && t - this.looks[0].t > WINDOW_MS * .7 && yes / n >= SHARE }
  forget() { this.looks = [] }
}
