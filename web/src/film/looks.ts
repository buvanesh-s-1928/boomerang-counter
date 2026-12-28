/** What each flavour is made of: its body, the colour deep in its folds, a ripple running through it, and the pieces in it. */
export type Bit = { kind: 'chip' | 'nut' | 'crumb' | 'shard'; color: string; n: number; size: number }
export type LookOf = { base: string; deep: string; ripple?: string; much?: number; bits?: Bit[]; set: string }
const b = (kind: Bit['kind'], color: string, n: number, size: number): Bit => ({ kind, color, n, size })

export const LOOKS: Record<string, LookOf> = {
  mango: { base: '#FFB02A', deep: '#F07A00', set: '#FFA31A' },
  strawberry: { base: '#F7A0B2', deep: '#DE4F70', ripple: '#D62F55', much: .3, bits: [b('crumb', '#C2183F', 26, .05)], set: '#F590A6' },
  kesarpista: { base: '#E6DC8C', deep: '#B9A63C', bits: [b('nut', '#8FA04A', 20, .085), b('shard', '#D9551E', 26, .035)], set: '#D7CC72' },
  vanilla: { base: '#FBEBC4', deep: '#E8C67F', bits: [b('crumb', '#4A3320', 70, .011)], set: '#F3DCA6' },
  dark: { base: '#5B3021', deep: '#2B120B', set: '#4A2419' },
  butterscotch: { base: '#F3BD6B', deep: '#CC7D22', ripple: '#B8621A', much: .22, bits: [b('crumb', '#C9761C', 34, .055)], set: '#EDB05A' },
  coconut: { base: '#FFFBF3', deep: '#E9DCC6', bits: [b('shard', '#FFFFFF', 34, .06)], set: '#EDE4D6' },
  rose: { base: '#F8B4C6', deep: '#E0688E', ripple: '#B81C4C', much: .26, bits: [b('shard', '#9E1743', 22, .06)], set: '#F2A3BA' },
  coffee: { base: '#C79A6C', deep: '#8A5A30', bits: [b('crumb', '#3A2115', 40, .025)], set: '#BC8C5D' },
  brownie: { base: '#7C4A33', deep: '#42211A', ripple: '#2E1510', much: .34, bits: [b('chip', '#2C1610', 16, .12)], set: '#6A3D2A' },
  cookies: { base: '#F4EDE2', deep: '#CFC2B0', bits: [b('chip', '#2B211E', 18, .1), b('crumb', '#352A26', 70, .035)], set: '#E3D9CB' },
  blackcurrant: { base: '#9C4C96', deep: '#5B1C5E', ripple: '#3F1046', much: .3, bits: [b('crumb', '#341038', 16, .06)], set: '#8E3F88' },
  saltedcaramel: { base: '#E9AE62', deep: '#B96B1F', ripple: '#A5530F', much: .36, set: '#E0A052' },
  mint: { base: '#BDE8CB', deep: '#7FC79A', bits: [b('chip', '#33201A', 24, .075)], set: '#A9DDBA' },
  litchi: { base: '#FDF3EF', deep: '#F0D3CD', set: '#F3DFD9' },
  hazelnut: { base: '#DDB98E', deep: '#A87B4C', bits: [b('nut', '#9A622F', 20, .085)], set: '#D2AB7D' },
  guava: { base: '#FA97A0', deep: '#E2566B', set: '#F6858F' },
  jamun: { base: '#8E3A8C', deep: '#4A1250', set: '#7B2B7A' },
  chikoo: { base: '#CE9F74', deep: '#966540', set: '#C39267' },
  paan: { base: '#B9D08A', deep: '#7FA045', bits: [b('shard', '#4F7A2C', 24, .06), b('crumb', '#C8324E', 14, .045)], set: '#A9C376' },
  chai: { base: '#DDB07F', deep: '#A97442', bits: [b('crumb', '#5A3719', 46, .016)], set: '#D3A370' },
  fig: { base: '#EBCFAE', deep: '#C1935F', ripple: '#C98A2B', much: .22, bits: [b('chip', '#6E3044', 15, .09)], set: '#E1C09A' },
  peanut: { base: '#E8BC80', deep: '#B47B35', ripple: '#A8652A', much: .28, bits: [b('nut', '#C98F48', 18, .075)], set: '#DEAF70' },
  almond: { base: '#F7E6CB', deep: '#DDBB8B', bits: [b('nut', '#B5763C', 20, .1)], set: '#EBD5B2' },
  walnut: { base: '#DDBB96', deep: '#A47C54', bits: [b('nut', '#8B5A34', 20, .11)], set: '#D1AC84' },
  bubblegum: { base: '#FF9CC8', deep: '#EC5AA0', bits: [b('crumb', '#4FB3F2', 16, .05), b('crumb', '#FFE14D', 16, .05), b('crumb', '#FFFFFF', 12, .05)], set: '#FF88BD' },
  unicorn: { base: '#FBC3DC', deep: '#D98BC8', ripple: '#8CC9F5', much: .5, bits: [b('crumb', '#FFE27A', 22, .03), b('crumb', '#FFFFFF', 22, .03)], set: '#F0B3D6' },
  oatmilk: { base: '#F6E6C8', deep: '#DDBE8C', bits: [b('crumb', '#A98556', 26, .02)], set: '#EBD5AE' },
}
/** A flavour the owner added only has a colour, so its folds and its set are worked out from that. */
export function lookOf(f: { id: string; color: string }): LookOf {
  if (LOOKS[f.id]) return LOOKS[f.id]
  const [r, g, bl] = [1, 3, 5].map((i) => parseInt(f.color.slice(i, i + 2), 16) / 255), hex = (v: number[]) => '#' + v.map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')
  return { base: f.color, deep: hex([r ** 1.8 * .85, g ** 1.8 * .8, bl ** 1.8 * .85]), set: hex([r * .94, g * .92, bl * .93]) }
}
/** Flavours that have pictures of their own. */
export const hasPhoto = (id: string) => id in LOOKS
/** Dark sets take milk-white type, light sets take jamun ink. */
export const inkOn = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2); return .21 * r + .72 * g + .07 * b < .2 ? '#FFFDF8' : '#2A1530' }
