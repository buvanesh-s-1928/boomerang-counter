export type Lang = 'en' | 'hi' | 'ta' | 'te' | 'kn' | 'ml'
export const ALL_LANGS: Lang[] = ['en', 'hi', 'ta', 'te', 'kn', 'ml']
export const LANG_NAMES: Record<Lang, string> = { en: 'English', hi: 'हिन्दी', ta: 'தமிழ்', te: 'తెలుగు', kn: 'ಕನ್ನಡ', ml: 'മലയാളം' }
let current: Lang = ((l) => (ALL_LANGS.includes(l as Lang) ? (l as Lang) : 'en'))(localStorage.getItem('lang'))
export const getLang = () => current
export const setLang = (l: Lang) => { current = l; localStorage.setItem('lang', l) }
