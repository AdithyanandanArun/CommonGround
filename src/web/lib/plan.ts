import type { GroupState, Language } from '../../shared/api'
import { translator } from '../i18n'
import { decisionTopic, decisionVoteSignature, isPlanConfirmed, hasPlanUpdates, planNarrative } from './planNarrative'
import { localizedDecision } from './text'

export type PlanVisit = { decisions: Record<string, { version: number; status: string; confirmed?: boolean; votes?: string }>; messageIds?: string[] }
export type SpokenPart = { text: string; language: Language }

export function planSnapshot(state: GroupState): PlanVisit {
  return { messageIds: state.messages.filter((message) => message.status === 'posted').map((message) => message.id), decisions: Object.fromEntries(state.decisions.map((decision) => [decision.id, { version: decision.versions.at(-1)?.number ?? 0, status: decision.status, confirmed: isPlanConfirmed(state, decision), votes: decisionVoteSignature(decision) }])) }
}

export function buildPlan(state: GroupState, previous?: PlanVisit) {
  const language = state.me.language
  const t = translator(language)
  const sections: { title: string; items: { id: string; text: string }[] }[] = []
  const updated = (id: string, version: number, status: string) => {
    const old = previous?.decisions[id]
    return !old || old.version !== version || old.status !== status
  }
  const definitions = [
    { title: t('decidedSinceVisit'), include: (decision: GroupState['decisions'][number]) => Boolean(previous) && isPlanConfirmed(state, decision) && updated(decision.id, decision.versions.at(-1)?.number ?? 0, decision.status) },
    { title: t('confirmedPlan'), include: (decision: GroupState['decisions'][number]) => isPlanConfirmed(state, decision) },
    { title: t('needsNewPlan'), include: (decision: GroupState['decisions'][number]) => decision.status === 'reopened' },
    { title: t('notDecidedYet'), include: (decision: GroupState['decisions'][number]) => decision.status === 'open' || decision.status === 'agreed' && !isPlanConfirmed(state, decision) },
    { title: t('withdrawnSinceVisit'), include: (decision: GroupState['decisions'][number]) => Boolean(previous) && decision.status === 'withdrawn' && updated(decision.id, decision.versions.at(-1)?.number ?? 0, decision.status) },
  ]
  const included = new Set<string>()
  for (const definition of definitions) {
    const decisions = state.decisions.filter((decision) => !included.has(decision.id) && definition.include(decision))
    if (!decisions.length) continue
    const items = decisions.map((decision) => {
      included.add(decision.id)
      const localized = localizedDecision(decision, language)
      const proposal = [...state.messages].reverse().find((message) => message.status === 'posted' && (message.decisionId === decision.id || decision.messageIds.includes(message.id)) && (message.kind === 'proposal' || message.kind === 'commitment') && message.text === decision.versions.at(-1)?.text)
      const authorId = proposal?.memberId ?? (decision.versions.at(-1)?.number === 1 ? decision.authorId : undefined)
      const author = [...state.members,...(state.formerMembers ?? [])].find((member) => member.id === authorId)?.name
      // Attribute first-person commitments; do not invent a reason, date, or assignee.
      const text = decision.status === 'reopened' || decision.status === 'agreed' && !isPlanConfirmed(state, decision) ? `${decisionTopic(decision, t)}: ${t('needsNewPlan')}` : `${author ? `${author}: ` : ''}${localized.text}`
      return { id: decision.id, text }
    })
    sections.push({ title: definition.title, items })
  }
  return { parts: planNarrative(state, previous), fullParts: planNarrative(state), hasUpdates: hasPlanUpdates(state, previous), sections, hasPrevious: Boolean(previous) }
}
