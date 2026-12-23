import type { CSSProperties } from 'react'

/** A friendly scoop-on-a-cone drawn from the flavour's colour, so every item has a picture kids recognise without any image files. */
const GARNISH: Record<string, string> = {
  dark: '🍫', hazelnut: '🌰', kesarpista: '🌼', mango: '🥭', coconut: '🥥', strawberry: '🍓', vanilla: '🌸', butterscotch: '🍯', coffee: '☕', jamun: '🫐',
  peanut: '🥜', almond: '🌰', rose: '🌹', brownie: '🧁', cookies: '🍪', mint: '🌿', blackcurrant: '🍇', litchi: '🌺', saltedcaramel: '🧂', chikoo: '🤎',
  fig: '🍯', paan: '🍃', chai: '☕', unicorn: '🦄', bubblegum: '🫧', guava: '🍈', walnut: '🌰', oatmilk: '🌾',
}

/** The drawn scoop, or the owner's own photo when one was uploaded. */
export function ScoopArt({ color, size = 64, mood = 'smile', id, src }: { color: string; size?: number; mood?: 'smile' | 'wow' | 'wink'; id?: string; src?: string | null }) {
  if (src) return <img src={src} alt="" width={size * 1.2} height={size * 1.2} loading="lazy" style={{ objectFit: 'cover', borderRadius: 14, width: size * 1.2, height: size * 1.2 }} />
  const eye = mood === 'wink' ? <path d="M33 38q4 -4 8 0" stroke="#3a2a2a" strokeWidth="2.6" fill="none" strokeLinecap="round" /> : <circle cx="37" cy="38" r="3.2" fill="#3a2a2a" />
  return (
    <svg viewBox="0 0 100 120" width={size} height={size * 1.2} aria-hidden focusable="false">
      <path d="M26 66h48L50 114z" fill="#E7B06A" stroke="#C98B3E" strokeWidth="2" strokeLinejoin="round" />
      <path d="M33 74l34 14M39 68l26 10M45 66l12 10M59 74l-18 30M67 70l-22 38" stroke="#C98B3E" strokeWidth="1.4" opacity=".55" />
      <path d="M18 56c0-20 14-36 32-36s32 16 32 36c0 7-4 12-9 12H27c-5 0-9-5-9-12z" fill={color} stroke="rgba(0,0,0,.16)" strokeWidth="2" />
      <path d="M22 60q5 8 11 0t11 0 11 0 11 0 11 0" fill="none" stroke="rgba(255,255,255,.55)" strokeWidth="3" strokeLinecap="round" />
      <ellipse cx="34" cy="32" rx="9" ry="5" fill="#fff" opacity=".35" transform="rotate(-25 34 32)" />
      {id && GARNISH[id] && <text x="72" y="30" fontSize="26" textAnchor="middle" transform="rotate(14 72 30)">{GARNISH[id]}</text>}
      {eye}<circle cx="63" cy="38" r="3.2" fill="#3a2a2a" />
      {mood === 'wow' ? <ellipse cx="50" cy="50" rx="4" ry="5" fill="#3a2a2a" /> : <path d="M42 48q8 8 16 0" stroke="#3a2a2a" strokeWidth="2.6" fill="none" strokeLinecap="round" />}
      <circle cx="29" cy="47" r="4" fill="#ff8aa1" opacity=".55" /><circle cx="71" cy="47" r="4" fill="#ff8aa1" opacity=".55" />
    </svg>
  )
}

const ICONS: Record<string, string> = {
  sprinkles: '🌈', fudge: '🍫', caramel: '🍯', crushed: '🥜', chips: '🍪', gems: '🍬', cherry: '🍒', marshmallow: '☁️', honey: '🐝',
  brownie_bits: '🧁', oreo: '🍪', peanutcrunch: '🥜', rose_e: '🌹', kesar_e: '🌼', mint_e: '🌿', vanilla_e: '🌸', coffee_e: '☕', paan_e: '🍃',
  cup: '🥣', cone: '🍦', waffle: '🧇', choco: '🍫', kidscup: '🧸',
}
export const icon = (id: string, kind?: string) => ICONS[id] ?? (kind === 'essence' ? '💧' : '✨')

export function Icon({ id, kind, size = 22, style }: { id: string; kind?: string; size?: number; style?: CSSProperties }) {
  return <span role="img" aria-hidden style={{ fontSize: size, lineHeight: 1, ...style }}>{icon(id, kind)}</span>
}
