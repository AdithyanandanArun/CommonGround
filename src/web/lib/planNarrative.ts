import type { DecisionView, GroupState, Language, MessageView } from '../../shared/api'
import { phrasebook } from '../../demo/family'
import { translator, type Translate } from '../i18n'
import { localizedDecision } from './text'
import type { PlanVisit, SpokenPart } from './plan'

type Fact = { parts: SpokenPart[]; ids: string[] }
const normalize = (text: string) => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const same = (a: string, b: string) => normalize(a) === normalize(b)
const phrase = (text: string) => phrasebook.findIndex((entry) => Object.values(entry).some((value) => value && same(value, text)))
const current = (decision: DecisionView) => decision.versions.at(-1)
const linked = (state: GroupState, decision: DecisionView) => state.messages.filter((message) => message.status === 'posted' && (message.decisionId === decision.id || decision.messageIds.includes(message.id)))
const recent = (messages: MessageView[]) => messages.map((message, index) => ({ message, index })).sort((a, b) => b.message.createdAt.localeCompare(a.message.createdAt) || b.index - a.index)[0]?.message
const author = (state: GroupState, id?: string) => [...state.members,...(state.formerMembers ?? [])].find((member) => member.id === id)?.name
function currentProposal(state: GroupState, decision: DecisionView) {
  return recent(linked(state, decision).flatMap((message) => message.actions?.length ? message.actions.filter((action) => action.decisionId === decision.id).map((action) => ({...message,...action})) : [message]).filter((message) => (message.kind === 'proposal' || message.kind === 'commitment') && same(message.text, current(decision)?.text ?? '')))
}
function changeSource(state: GroupState, decision: DecisionView) {
  const reason = current(decision)?.reason
  if (!reason || reason === 'objection' || reason === 'withdrawn') return undefined
  return recent(linked(state, decision).flatMap((message) => message.actions?.length ? message.actions.filter((action) => action.decisionId === decision.id).map((action) => ({...message,...action})) : [message]).filter((message) => (message.kind === 'change' || message.kind === 'object') && same(message.text, reason)))
}
function substitute(text: string, values: Record<string, string>) {
  return text.replace(/\{(\w+)\}/g, (_match, key: string) => values[key] ?? '')
}
export function decisionVoteSignature(decision: DecisionView): string {
  return (decision.versions.at(-1)?.votes ?? []).map((vote) => `${vote.memberId}:${vote.choice}`).sort().join('|')
}

export function isPlanConfirmed(state: GroupState, decision: DecisionView, seen = new Set<string>()): boolean {
  if (decision.status !== 'agreed' || decision.waitingOn.length > 0 || seen.has(decision.id)) return false
  const path = new Set(seen).add(decision.id)
  return decision.dependsOn.every((id) => {
    const dependency = state.decisions.find((candidate) => candidate.id === id)
    return Boolean(dependency && isPlanConfirmed(state, dependency, path))
  })
}

export function decisionTopic(decision: DecisionView, t: Translate): string {
  const index = phrase(current(decision)?.text ?? '')
  return t(index === 0 ? 'topicAppointment' : index === 1 || index === 9 ? 'topicTransport' : index === 2 ? 'topicPickup' : index === 3 ? 'topicCompanion' : 'topicArrangement')
}

function decisionChanged(state: GroupState, decision: DecisionView, previous: PlanVisit): boolean {
  const old = previous.decisions[decision.id]
  return !old || old.version !== current(decision)?.number || old.status !== decision.status || old.confirmed !== undefined && old.confirmed !== isPlanConfirmed(state, decision) || old.votes !== undefined && old.votes !== decisionVoteSignature(decision)
}
function newConstraints(state: GroupState, previous?: PlanVisit): MessageView[] {
  const messages = state.messages.flatMap((message) => message.actions?.length ? message.actions.map((action) => ({...message,...action,translations:action.translations ?? {}})) : [message])
  const known = new Set(messages.filter((message) => message.kind === 'constraint' && previous?.messageIds?.includes(message.id)).map((message) => normalize(message.text)))
  return messages.filter((message) => message.status === 'posted' && message.kind === 'constraint'
    && (!previous || previous.messageIds && !previous.messageIds.includes(message.id) && !known.has(normalize(message.text))))
}

export function hasPlanUpdates(state: GroupState, previous?: PlanVisit): boolean {
  return previous ? state.decisions.some((decision) => decisionChanged(state, decision, previous)) || newConstraints(state, previous).length > 0
    : state.decisions.some((decision) => decision.status !== 'withdrawn') || newConstraints(state).length > 0
}

export function planNarrative(state: GroupState, previous?: PlanVisit): SpokenPart[] {
  const language = state.me.language
  const t = translator(language)
  const say = (text: string): SpokenPart => ({ text, language })
  if (previous && !hasPlanUpdates(state, previous)) return [{ text: t('recapNoUpdates'), language }]
  const facts: Fact[] = []
  const add = (text: string, ids: string[] = []) => facts.push({ parts: [say(text)], ids })
  const quote = (lead: string, text: string, sourceLanguage: Language, ids: string[]) => {
    if (text.length > 240) { add(`${lead} ${t('recapSeeDetails')}`, ids); return }
    facts.push({ parts: [say(lead), { text: `“${text.replace(/[.!।]+$/, '')}”.`, language: sourceLanguage }], ids })
  }
  const active = state.decisions.filter((decision) => decision.status !== 'withdrawn' && current(decision))
  const agreed = active.filter((decision) => isPlanConfirmed(state, decision))
  const unsettled = active.filter((decision) => !isPlanConfirmed(state, decision))
  const changed = (decision: DecisionView) => !previous || decisionChanged(state, decision, previous)
  const confirmed = (decision: DecisionView) => {
    const proposal = currentProposal(state, decision)
    // Revised decisions may have a different speaker from their original author.
    const name = author(state, proposal?.memberId ?? (current(decision)?.number === 1 ? decision.authorId : undefined))
    const index = phrase(current(decision)?.text ?? '')
    const key = index === 0 ? 'recapAppointment' : index === 1 && name ? 'recapCar' : index === 2 ? 'recapPickup' : index === 3 && name ? 'recapCompanion' : index === 9 ? 'recapTaxi' : undefined
    const prefix = previous && changed(decision) ? `${t('recapNewAgreement')} ` : ''
    if (key) add(prefix + substitute(t(key), { name: name ?? t('recapGroup') }), [decision.id])
    else {
      const localized = localizedDecision(decision, language)
      quote(prefix + substitute(t('recapConfirmedQuote'), { name: name ?? t('recapGroup') }), localized.text, localized.language, [decision.id])
    }
  }

  // Establish the current purpose first, using an agreed root decision when available.
  const context = agreed.find((decision) => !decision.dependsOn.length && changed(decision))
  if (context) {
    confirmed(context)
    if (!previous) facts[0]?.parts.unshift(say(`${t('planFor')} ${state.group.name}.`))
  }
  else if (!previous) add(`${t('planFor')} ${state.group.name}.`)

  // Explain only changes still responsible for a current unresolved arrangement.
  const roots = unsettled.filter((decision) => !decision.dependsOn.some((id) => unsettled.some((other) => other.id === id)))
  const changes = roots.map((decision) => ({ decision, source: !previous || changed(decision) ? changeSource(state, decision) : undefined }))
    .filter((item): item is { decision: DecisionView; source: MessageView } => Boolean(item.source))
    .sort((a, b) => b.source.createdAt.localeCompare(a.source.createdAt))
  for (const { decision, source } of changes.slice(0, 2)) {
    const name = author(state, source.memberId) ?? t('recapMember')
    const text = source.translations[language] ?? source.text
    const sourceLanguage = source.translations[language] ? language : source.language
    if (phrase(source.text) === 4) add(substitute(t('recapCarUnavailable'), { name }), [decision.id])
    else quote(substitute(t('recapChangedQuote'), { name }), text, sourceLanguage, [decision.id])
  }

  // Mention active replacements, not the old proposal or the now-superseded cause.
  const replacementProposals = unsettled.filter((decision) => changed(decision) && (decision.status === 'open' || currentProposal(state, decision)) && !changes.some((entry) => entry.decision.id === decision.id))
  for (const decision of replacementProposals.slice(0, 2)) {
    const proposal = currentProposal(state, decision)
    const name = author(state, proposal?.memberId ?? (current(decision)?.number === 1 ? decision.authorId : undefined)) ?? t('recapMember')
    const index = phrase(current(decision)?.text ?? '')
    if (index === 9) add(substitute(t('recapTaxiPending'), { name }), [decision.id])
    else if (decision.status === 'open' && index === 3) add(substitute(t('recapCompanionPending'), { name }), [decision.id])
    else if (decision.status === 'open' || !changes.some((entry) => entry.decision.id === decision.id)) {
      const localized = localizedDecision(decision, language)
      // A dependency reopening retains old wording. Only read a proposal when it
      // actually created this version, never a copied commitment from history.
      if (decision.status === 'reopened' && !same(proposal?.text ?? '', current(decision)?.reason ?? '')) continue
      quote(substitute(t('recapSuggestedQuote'), { name }), localized.text, localized.language, [decision.id])
    }
  }

  const priorities = agreed.filter((decision) => decision !== context && changed(decision)).sort((a, b) => Number(changed(b)) - Number(changed(a)))
  for (const decision of priorities) confirmed(decision)

  // Summarise the unresolved impact without reciting invalid car/pickup details.
  const reopened = unsettled.filter((decision) => changed(decision) && (decision.status === 'reopened' || decision.status === 'agreed' && !isPlanConfirmed(state, decision)))
  if (reopened.length) {
    const topics = [...new Set(reopened.map((decision) => decisionTopic(decision, t)))]
    add(substitute(t('recapNeedsDecision'), { topics: topics.join(t('recapListJoin')) }), reopened.map((decision) => decision.id))
  }
  let constraintFact: Fact | undefined
  const constraints = newConstraints(state, previous)
  const constraint = recent(constraints)
  if (constraint) {
    const name = author(state, constraint.memberId) ?? t('recapMember')
    if (phrase(constraint.text) === 8) add(substitute(t('recapWheelchair'), { name }))
    else quote(substitute(t('recapConstraintQuote'), { name }), constraint.translations[language] ?? constraint.text, constraint.translations[language] ? language : constraint.language, [])
    constraintFact = facts.at(-1)
  }
  const withdrawn = state.decisions.filter((decision) => decision.status === 'withdrawn' && Boolean(previous) && changed(decision))
  if (withdrawn.length) add(t('recapWithdrawn'), withdrawn.map((decision) => decision.id))
  if (!active.length && !withdrawn.length && !constraint) add(t('noDecisions'))

  // Retain the purpose, latest cause, and unresolved impact even in a long thread.
  const essential = new Set([facts[0], ...facts.filter((fact) => fact.ids.some((id) => reopened.some((decision) => decision.id === id)))])
  if (constraintFact) essential.add(constraintFact)
  for (const fact of facts) { if (essential.size >= 6) break; essential.add(fact) }
  const chosen = facts.filter((fact) => essential.has(fact))
  const parts: SpokenPart[] = []
  const seen = new Set<string>()
  for (const fact of chosen) {
    const fingerprint = fact.parts.map((part) => `${part.language}:${part.text}`).join('|')
    if (seen.has(fingerprint)) continue
    seen.add(fingerprint)
    parts.push(...fact.parts)
  }
  if (chosen.length < facts.length) parts.push(say(t('recapMoreDetails')))
  return parts
}
