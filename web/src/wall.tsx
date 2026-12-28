import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

gsap.registerPlugin(useGSAP)

/** Counts to its new value instead of jumping. */
export function Roll({ value, prefix = '' }: { value: number; prefix?: string }) {
  const el = useRef<HTMLSpanElement>(null), at = useRef({ v: value })
  useGSAP(() => { gsap.to(at.current, { v: value, duration: .5, ease: 'power2.out', overwrite: true, onUpdate: () => { if (el.current) el.current.textContent = prefix + Math.round(at.current.v).toLocaleString('en-IN') } }) }, [value])
  return <span ref={el}>{prefix + value.toLocaleString('en-IN')}</span>
}

/** The coloured wall. A new colour opens out from behind the ice cream, over the old one. */
export function Backdrop({ set }: { set: string }) {
  const [was, setWas] = useState(set), now = useRef(set)
  useEffect(() => { if (now.current === set) return; const old = now.current; now.current = set; setWas(old); const t = setTimeout(() => setWas(set), 1200); return () => clearTimeout(t) }, [set])
  return <><div className="set" style={{ '--set': was } as React.CSSProperties} /><div className="set open" key={set} style={{ '--set': set } as React.CSSProperties} /></>
}

/** A name as big as the wall it is painted on. It stands behind the ice cream and fits the box it is in. */
export function Wall({ words, high, share = .97, tall = .74 }: { words: string[]; high?: boolean; share?: number; tall?: number }) {
  const el = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const box = el.current; if (!box) return
    const fit = () => {
      const inner = box.clientWidth - parseFloat(getComputedStyle(box).paddingLeft) - parseFloat(getComputedStyle(box).paddingRight)
      box.style.fontSize = '100px'
      const w = Math.max(...[...box.children].map((c) => (c.firstElementChild as HTMLElement).offsetWidth), 1)
      box.style.fontSize = `${Math.min(inner * share / w * 100, box.clientHeight * tall / (words.length * .8))}px`
    }
    fit(); document.fonts.ready.then(fit); const o = new ResizeObserver(fit); o.observe(box); return () => o.disconnect()
  }, [words.join(), share, tall])
  useGSAP(() => { gsap.fromTo('span', { yPercent: 108 }, { yPercent: 0, duration: 1.05, ease: 'expo.out', stagger: .08, delay: .12 }) }, { scope: el, dependencies: [words.join()] })
  return <div className="wall" data-high={high || undefined} ref={el} aria-hidden>{words.map((w) => <div key={w}><span>{w}</span></div>)}</div>
}
/** "Alphonso Mango" stands on two lines, "Tender Coconut" too; one word stands alone. */
export const lines = (name: string) => { const w = name.split(' '); return w.length < 3 ? w : [w.slice(0, -1).join(' '), w.at(-1)!] }
