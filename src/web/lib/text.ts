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

export function needsAnswer(decision: DecisionView, memberId: string): boolean {
  const version = decision.versions.at(-1)
  if (!version || !version.eligibleMemberIds.includes(memberId)) return false
  if (decision.status === 'agreed') return decision.unacknowledged.includes(memberId)
  if (decision.status === 'withdrawn') return false
  return !version.votes.some((vote) => vote.memberId === memberId)
}
