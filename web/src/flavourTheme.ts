import type { Flavour } from './live'

export type FlavourTint = {
  bg: string
  selectedBg: string
  border: string
  accent: string
}

/** Per-flavour pastel gelato surface + noticeably deeper selected shade for all 28 flavours. */
export const FLAVOUR_TINTS: Record<string, FlavourTint> = {
  dark: { bg: '#EFE3DC', selectedBg: '#DEC2B4', border: '#8D5B4C', accent: '#65483D' },
  hazelnut: { bg: '#F7EBDC', selectedBg: '#EAD0B3', border: '#B47D4E', accent: '#7D512C' },
  kesarpista: { bg: '#EEF4E4', selectedBg: '#D3E4BD', border: '#7EA05D', accent: '#4C6B32' },
  mango: { bg: '#FDF0D5', selectedBg: '#F9D89C', border: '#D78C2B', accent: '#94580C' },
  coconut: { bg: '#F3F6EE', selectedBg: '#DAE4CD', border: '#7E986D', accent: '#4A603E' },
  strawberry: { bg: '#FCE6EC', selectedBg: '#F5C0CE', border: '#D46B84', accent: '#9B3A54' },
  vanilla: { bg: '#FDF6E3', selectedBg: '#F4E3B4', border: '#C7A24C', accent: '#7F6220' },
  butterscotch: { bg: '#FBEBD6', selectedBg: '#F4CE9F', border: '#C98334', accent: '#864E15' },
  coffee: { bg: '#EFE4DA', selectedBg: '#DBC2AF', border: '#8E6248', accent: '#5D3C29' },
  jamun: { bg: '#F1E5F5', selectedBg: '#DCC0E6', border: '#9A63AC', accent: '#663477' },
  peanut: { bg: '#F8E8D6', selectedBg: '#ECC9A3', border: '#B8783A', accent: '#7E4A1B' },
  almond: { bg: '#F6ECE2', selectedBg: '#E6CFB9', border: '#AF835E', accent: '#745034' },
  rose: { bg: '#FCE6EE', selectedBg: '#F4BED2', border: '#CF6C92', accent: '#95395E' },
  brownie: { bg: '#EDE0DA', selectedBg: '#D8BCB0', border: '#885847', accent: '#5D3629' },
  cookies: { bg: '#EFECE9', selectedBg: '#DAD2CA', border: '#8E8075', accent: '#594E45' },
  mint: { bg: '#E6F4EC', selectedBg: '#C1E4D0', border: '#5BA37C', accent: '#2D6D4B' },
  blackcurrant: { bg: '#F0E5F5', selectedBg: '#DAC0E7', border: '#955CA8', accent: '#632F75' },
  litchi: { bg: '#FDEBE9', selectedBg: '#F6C8C3', border: '#CF7A74', accent: '#95433E' },
  saltedcaramel: { bg: '#FAEAD4', selectedBg: '#F2CC99', border: '#C4802E', accent: '#834D11' },
  chikoo: { bg: '#F4EAE0', selectedBg: '#E2CCB7', border: '#A37A55', accent: '#6E4C30' },
  fig: { bg: '#F5E7EA', selectedBg: '#E4C2C9', border: '#A86B78', accent: '#743D49' },
  paan: { bg: '#E9F3E3', selectedBg: '#CBE2BE', border: '#6B9E56', accent: '#3F6A2F' },
  chai: { bg: '#F5EADB', selectedBg: '#E5CEB0', border: '#AC7D4B', accent: '#734D25' },
  unicorn: { bg: '#F1E8FB', selectedBg: '#D9C4F4', border: '#9A74CE', accent: '#644296' },
  bubblegum: { bg: '#FDE5F2', selectedBg: '#F7BDDC', border: '#D4669E', accent: '#983568' },
  guava: { bg: '#FCE6EB', selectedBg: '#F4BECA', border: '#D2667D', accent: '#96354B' },
  walnut: { bg: '#F1E7DF', selectedBg: '#DEC6B4', border: '#966D4E', accent: '#63432C' },
  oatmilk: { bg: '#FAF3DF', selectedBg: '#EFE0B3', border: '#C0A154', accent: '#7A6122' },
}

const DEFAULT_TINT: FlavourTint = {
  bg: '#FFF6EA',
  selectedBg: '#F3B7C3',
  border: '#C9788A',
  accent: '#65483D',
}

export function flavourTint(f: Pick<Flavour, 'id'>): FlavourTint {
  return FLAVOUR_TINTS[f.id] ?? DEFAULT_TINT
}

/** Resolve cropped uploaded reference flavour photo first, or owner custom photo if explicitly uploaded. */
export function flavourPhoto(f: Pick<Flavour, 'id' | 'image'>): string {
  return f.image || `/flavours/${f.id}.jpg`
}
