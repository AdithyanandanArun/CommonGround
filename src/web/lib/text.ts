import type { DecisionView, Language } from '../../shared/api'

export type Localized = { text: string; language: Language; translated: boolean }

export function localizedDecision(decision: DecisionView, language: Language): Localized {
  const original = decision.versions.at(-1)?.text ?? ''
  if (decision.language === language) return { text: original, language, translated: true }
  const translation = decision.translations[language]
  return translation
    ? { text: translation, language, translated: true }
    : { text: original, language: decision.language, translated: false }
}
