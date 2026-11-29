import type { DecisionView, GroupState, Language } from '../../shared/api'
import type { Api } from './api'
import type { PlanVisit, SpokenPart } from './plan'
import { isPlanConfirmed, planNarrative } from './planNarrative'
import { localizedDecision } from './text'

export type Command = 'plan' | 'changes' | 'attention' | 'confirm' | 'cancel'
export type TargetKey = { decisionId: string; version: number }
export type Target = TargetKey & { text: string; language: Language }
export type VoiceResponse = { reply: SpokenPart[]; pending?: Target; acknowledge?: Target }

const COMMANDS = new Map<string, Command>([
  ['what is the plan', 'plan'],
  ['whats the plan', 'plan'],
  ['what changed', 'changes'],
  ['what has changed', 'changes'],
  ['what needs my attention', 'attention'],
  ['confirm', 'confirm'],
  ['cancel', 'cancel'],
])

const NO_EARLIER_VISIT = 'There is no earlier visit to compare with. Here is the current plan.'
const HELP = 'I did not catch a command. You can say: what is the plan, what changed, what needs my attention, confirm, or cancel.'

function normalise(text: string): string {
  return text
    .normalize('NFKC')
    .toLocaleLowerCase('en-US')
    .replace(/['‘’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Exact match only, after case, punctuation, apostrophe and whitespace normalisation. */
export function parseCommand(text: string): Command | undefined {
  return COMMANDS.get(normalise(text))
}

const say = (text: string): SpokenPart => ({ text, language: 'en' })
const english = (state: GroupState): GroupState => ({ ...state, me: { ...state.me, language: 'en' } })

function ackable(state: GroupState, decision: DecisionView): boolean {
  const version = decision.versions.at(-1)
  return version !== undefined
    && isPlanConfirmed(state, decision)
    && version.eligibleMemberIds.includes(state.me.id)
    && decision.unacknowledged.includes(state.me.id)
}

function targetOf(decision: DecisionView): Target | undefined {
  const version = decision.versions.at(-1)
  if (!version) return undefined
  const localized = localizedDecision(decision, 'en')
  return { decisionId: decision.id, version: version.number, text: localized.text, language: localized.language }
}

/** The first confirmed decision, in state order, that I still need to acknowledge on its current version. */
export function nextAcknowledgement(state: GroupState): Target | undefined {
  const decision = state.decisions.find((item) => ackable(state, item))
  return decision ? targetOf(decision) : undefined
}

export function isTargetCurrent(state: GroupState, target: TargetKey): boolean {
  const decision = state.decisions.find((item) => item.id === target.decisionId)
  return decision !== undefined && ackable(state, decision) && decision.versions.at(-1)?.number === target.version
}

export function remainingAcknowledgements(state: GroupState, exceptId?: string): number {
  return state.decisions.filter((item) => item.id !== exceptId && ackable(state, item)).length
}

function needsVote(state: GroupState, decision: DecisionView): boolean {
  const version = decision.versions.at(-1)
  return version !== undefined
    && decision.status !== 'withdrawn'
    && decision.status !== 'agreed'
    && version.eligibleMemberIds.includes(state.me.id)
    && !version.votes.some((vote) => vote.memberId === state.me.id)
}

export function respond(input: {
  command: Command | undefined
  state: GroupState
  previousVisit?: PlanVisit
  pending?: Target
  expected?: TargetKey
}): VoiceResponse {
  const state = english(input.state)
  const { pending, expected } = input
  switch (input.command) {
    case 'plan':
      return { reply: planNarrative(state) }
    case 'changes':
      return { reply: input.previousVisit ? planNarrative(state, input.previousVisit) : [say(NO_EARLIER_VISIT), ...planNarrative(state)] }
    case 'attention': {
      const next = nextAcknowledgement(state)
      if (next) {
        return {
          reply: [
            say('Waiting for your acknowledgement: '),
            { text: `"${next.text}"`, language: next.language },
            say(`, version ${next.version}. ${next.language === 'en' ? '' : 'Read it on screen before you confirm. '}Nothing is confirmed yet. Say confirm or cancel.`),
          ],
          pending: next,
        }
      }
      const count = state.decisions.filter((item) => needsVote(state, item)).length
      const reply = [say('Nothing is waiting for your acknowledgement.')]
      if (count > 0) reply.push(say(`${count === 1 ? 'One decision needs' : `${count} decisions need`} your vote in Decisions.`))
      return { reply }
    }
    case 'confirm': {
      if (!pending) return { reply: [say('Nothing is waiting to be confirmed. Ask what needs my attention first.')] }
      if (!isTargetCurrent(state, pending)) {
        return { reply: [say('That decision has changed, so nothing was confirmed. Ask what needs my attention again.')] }
      }
      if (!expected || expected.decisionId !== pending.decisionId || expected.version !== pending.version) {
        return { reply: [say('That is not the decision on your screen, so nothing was confirmed. Ask what needs my attention again.')], pending }
      }
      return {
        reply: [say('Confirming '), { text: `"${pending.text}"`, language: pending.language }, say(`, version ${pending.version}.`)],
        acknowledge: pending,
      }
    }
    case 'cancel':
      return { reply: [say('Cancelled. Nothing was confirmed.')] }
    default:
      return { reply: [say(HELP)], pending }
  }
}

export type AcknowledgeOutcome = { acknowledged: boolean; error?: string }

const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

/**
 * Sends the acknowledgement through `run`, which may swallow errors into a banner and may report
 * false when a follow-up refresh fails. A successful acknowledge still counts as acknowledged.
 */
export async function submitAcknowledgement(
  api: Pick<Api, 'acknowledge'>,
  run: (action: () => Promise<unknown>) => Promise<boolean>,
  target: TargetKey,
): Promise<AcknowledgeOutcome> {
  const outcome: { acknowledged: boolean; error?: string } = { acknowledged: false }
  try {
    await run(async () => {
      try {
        await api.acknowledge(target.decisionId, target.version)
      } catch (reason) {
        outcome.error = messageOf(reason)
        throw reason
      }
      outcome.acknowledged = true
    })
  } catch (reason) {
    outcome.error ??= messageOf(reason)
  }
  return outcome.acknowledged ? { acknowledged: true } : { acknowledged: false, error: outcome.error ?? 'the request did not finish' }
}
