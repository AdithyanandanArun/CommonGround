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

/** Attribute first-person English speech without inventing a new commitment. */
export function attributedText(text: string, language: Language, name?: string): string {
  if (language !== 'en' || !name) return text
  return text.trim().replace(/^(?:(?:but|then|okay|ok|no problem)[,.]?\s+)+/i, '')
    .replace(/^I['’]ll\b/i, `${name} will`)
    .replace(/^I['’]m\b/i, `${name} is`)
    .replace(/^I['’]ve\b/i, `${name} has`)
    .replace(/^I['’]d\b/i, `${name} would`)
    .replace(/^I\b/i, name)
}

export function currentDecisionText(decision: DecisionView, language: Language, state: { messages: import('../../shared/api').MessageView[]; members: { id: string; name: string }[]; formerMembers?: {id:string;name:string}[] }) {
  const localized = localizedDecision(decision, language)
  const source = [...state.messages].reverse().find((message) => message.status === 'posted' && (
    ['proposal', 'commitment'].includes(message.kind) && (message.decisionId === decision.id || decision.messageIds.includes(message.id)) && message.text === decision.versions.at(-1)?.text
    || message.actions?.some((action) => action.decisionId === decision.id && ['proposal','commitment'].includes(action.kind) && action.text === decision.versions.at(-1)?.text)
  ))
  const authorId = source?.memberId ?? (decision.versions.at(-1)?.number === 1 ? decision.authorId : undefined)
  const name = [...state.members,...(state.formerMembers ?? [])].find((member) => member.id === authorId)?.name
  return { ...localized, text: attributedText(localized.text, localized.language, name), authorName: name }
}
