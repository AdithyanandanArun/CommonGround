import type { Language } from '../../shared/api'
import { en, type StringKey, type Strings } from './en'
import { hi } from './hi'
import { ml } from './ml'
import { ta } from './ta'

const strings: Record<Language, Strings> = { en, hi, ml, ta }

export const languageNames: Record<Language, string> = {
  ml: 'മലയാളം',
  hi: 'हिन्दी',
  ta: 'தமிழ்',
  en: 'English',
}

export const speechLocales: Record<Language, string> = {
  ml: 'ml-IN',
  hi: 'hi-IN',
  ta: 'ta-IN',
  en: 'en-IN',
}

export type Translate = (key: StringKey) => string

export function translator(language: Language): Translate {
  return (key) => strings[language][key] ?? en[key]
}
