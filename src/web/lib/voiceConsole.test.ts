import { describe, expect, it } from 'vitest'
import type { DecisionView, GroupState, Language } from '../../shared/api'
import { ApiError, type Api } from './api'
import { planNarrative } from './planNarrative'
import { planSnapshot } from './plan'
import {
  isTargetCurrent,
  nextAcknowledgement,
  parseCommand,
  respond,
  submitAcknowledgement,
  type Target,
} from './voiceConsole'

const ME = 'arjun'

type Options = {
  number?: number
  eligible?: string[]
  unacknowledged?: string[]
  dependsOn?: string[]
  waitingOn?: string[]
  votes?: string[]
}

function item(id: string, status: DecisionView['status'], text: string, options: Options = {}): DecisionView {
  return {
    id,
    groupId: 'family',
    status,
    authorId: 'meera',
    language: 'en',
    translations: {},
    messageIds: [],
    dependsOn: options.dependsOn ?? [],
    waitingOn: options.waitingOn ?? [],
    unacknowledged: options.unacknowledged ?? [ME],
    versions: [
      {
        number: options.number ?? 1,
        text,
        createdAt: '2026-11-29T06:00:00Z',
        votes: (options.votes ?? []).map((memberId) => ({ memberId, choice: 'agree', at: '2026-11-29T06:01:00Z' })),
        acknowledgements: [],
        eligibleMemberIds: options.eligible ?? [ME, 'meera'],
        affectedMemberIds: [ME],
      },
    ],
  }
}

function group(decisions: DecisionView[], language: Language = 'en'): GroupState {
  return {
    group: { id: 'family', name: 'Hospital visit', inviteCode: 'invite', isDemo: true },
    me: { id: ME, name: 'Arjun', language, isAdmin: true, online: true, callOpptIn: false },
    members: [
      { id: ME, name: 'Arjun', language, isAdmin: true, online: true, callOpptIn: false, hasPhone: false },
      { id: 'meera', name: 'Meera', language: 'en', isAdmin: false, online: true, callOpptIn: false, hasPhone: false },
    ],
    messages: [],
    decisions,
    calls: [],
    notifications: [],
    integrations: [],
  }
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

// Ready to acknowledge, with several ineligible or blocked decisions ahead of it in state order.
const blocked = [
  item('open-taxi', 'open', 'Open taxi.'),
  item('reopened-car', 'reopened', "I'll bring the car.", { number: 2 }),
  item('pickup-after-open', 'agreed', '9 AM.', { dependsOn: ['open-taxi'] }),
  item('waiting-on-open', 'agreed', 'Waiting on others.', { waitingOn: ['open-taxi'] }),
  item('not-eligible', 'agreed', 'Meera drives.', { eligible: ['meera'] }),
  item('already-heard', 'agreed', 'Heard already.', { unacknowledged: [] }),
  item('withdrawn', 'withdrawn', 'Gone.'),
]
const appointment = item('appointment', 'agreed', 'Book the taxi for Monday.', { number: 2 })
const later = item('later', 'agreed', 'Pick up at nine.')
const readyState = () => group([...blocked, appointment, later])
const targetFor = (state: GroupState): Target => {
  const next = nextAcknowledgement(state)
  if (!next) throw new Error('expected a target')
  return next
}

describe('parseCommand', () => {
  it('accepts the exact phrases with case, punctuation, apostrophes and spacing normalised', () => {
    expect(parseCommand('What is the plan?')).toBe('plan')
    expect(parseCommand("What's the plan")).toBe('plan')
    expect(parseCommand('whats the plan')).toBe('plan')
    expect(parseCommand('  WHAT   CHANGED.  ')).toBe('changes')
    expect(parseCommand('What has changed')).toBe('changes')
    expect(parseCommand('What needs my attention!')).toBe('attention')
    expect(parseCommand('Confirm.')).toBe('confirm')
    expect(parseCommand('cancel')).toBe('cancel')
  })

  it('rejects near-misses and loose phrasing', () => {
    for (const text of ['confirm please', 'what needs my attention confirm', 'I confirm', "don't confirm", 'yes', 'agree', 'what is the plan now', 'what changed since monday', '', '   ']) {
      expect(parseCommand(text), text).toBeUndefined()
    }
  })
})

describe('nextAcknowledgement and isTargetCurrent', () => {
  it('picks the first decision that is confirmed, eligible, unacknowledged and current', () => {
    expect(nextAcknowledgement(readyState())).toEqual({ decisionId: 'appointment', version: 2, text: 'Book the taxi for Monday.', language: 'en' })
  })

  it('returns nothing when every candidate is blocked', () => {
    expect(nextAcknowledgement(group(blocked))).toBeUndefined()
  })

  it('reports a target as stale once it is reopened, versioned, or acknowledged', () => {
    const target = targetFor(readyState())
    expect(isTargetCurrent(readyState(), target)).toBe(true)
    expect(isTargetCurrent(group([...blocked, item('appointment', 'reopened', 'Book the taxi for Monday.', { number: 2 }), later]), target)).toBe(false)
    expect(isTargetCurrent(group([...blocked, item('appointment', 'agreed', 'Book the taxi for Monday.', { number: 3 }), later]), target)).toBe(false)
    expect(isTargetCurrent(group([...blocked, item('appointment', 'agreed', 'Book the taxi for Monday.', { number: 2, unacknowledged: [] }), later]), target)).toBe(false)
  })
})

describe('respond', () => {
  it('attention names the decision, its version, and says nothing is confirmed yet', () => {
    const response = respond({ command: 'attention', state: readyState() })
    expect(response.pending).toEqual({ decisionId: 'appointment', version: 2, text: 'Book the taxi for Monday.', language: 'en' })
    expect(response.acknowledge).toBeUndefined()
    const spoken = response.reply.map((part) => part.text).join(' ')
    expect(spoken).toContain('"Book the taxi for Monday."')
    expect(spoken).toContain('version 2')
    expect(spoken).toContain('Nothing is confirmed yet')
    expect(spoken).toContain('confirm or cancel')
  })

  it('attention with nothing waiting says so and counts decisions that need a vote', () => {
    const state = group([...blocked.slice(0, 2), item('needs-vote', 'open', 'Dinner.', { votes: [] })])
    const response = respond({ command: 'attention', state })
    expect(response.pending).toBeUndefined()
    const spoken = response.reply.map((part) => part.text)
    expect(spoken[0]).toBe('Nothing is waiting for your acknowledgement.')
    expect(spoken[1]).toBe('3 decisions need your vote in Decisions.')
  })

  it('attention with nothing waiting and nothing to vote on says nothing about votes', () => {
    const response = respond({ command: 'attention', state: group([item('done', 'agreed', 'Done.', { unacknowledged: [] })]) })
    expect(response.reply.map((part) => part.text)).toEqual(['Nothing is waiting for your acknowledgement.'])
  })

  it('asks the member to read a target that has no English text before confirming', () => {
    const state = group([{ ...item('taxi', 'agreed', 'തിങ്കളാഴ്ച ടാക്സി'), language: 'ml' }])
    const response = respond({ command: 'attention', state })
    expect(response.pending).toMatchObject({ decisionId: 'taxi', language: 'ml' })
    expect(response.reply.at(-1)?.text).toContain('Read it on screen before you confirm.')
  })

  it('confirm after attention acknowledges exactly that decision and version', () => {
    const state = readyState()
    const first = respond({ command: 'attention', state })
    const confirmed = respond({ command: 'confirm', state, pending: first.pending, expected: first.pending })
    expect(confirmed.acknowledge).toEqual({ decisionId: 'appointment', version: 2, text: 'Book the taxi for Monday.', language: 'en' })
    expect(confirmed.pending).toBeUndefined()
  })

  it('confirm without a pending target acknowledges nothing', () => {
    const response = respond({ command: 'confirm', state: readyState(), expected: { decisionId: 'appointment', version: 2 } })
    expect(response.acknowledge).toBeUndefined()
    expect(response.reply[0]?.text).toContain('Nothing is waiting')
  })

  it('confirm with an expected target that does not match the pending target acknowledges nothing and keeps pending', () => {
    const state = readyState()
    const pending = targetFor(state)
    const response = respond({ command: 'confirm', state, pending, expected: { decisionId: 'appointment', version: 1 } })
    expect(response.acknowledge).toBeUndefined()
    expect(response.pending).toEqual(pending)
  })

  it('confirm with no expected target acknowledges nothing', () => {
    const state = readyState()
    expect(respond({ command: 'confirm', state, pending: targetFor(state) }).acknowledge).toBeUndefined()
  })

  it('confirm after a version change, reopen, or acknowledgement elsewhere acknowledges nothing and clears pending', () => {
    const state = readyState()
    const pending = targetFor(state)
    const expected = { decisionId: pending.decisionId, version: pending.version }
    const changed = group([...blocked, item('appointment', 'agreed', 'Taxi at nine.', { number: 3 }), later])
    const reopened = group([...blocked, item('appointment', 'reopened', 'Book the taxi for Monday.', { number: 2 }), later])
    const heardElsewhere = group([...blocked, item('appointment', 'agreed', 'Book the taxi for Monday.', { number: 2, unacknowledged: [] }), later])
    for (const next of [changed, reopened, heardElsewhere]) {
      const response = respond({ command: 'confirm', state: next, pending, expected })
      expect(response.acknowledge).toBeUndefined()
      expect(response.pending).toBeUndefined()
    }
  })

  it('read commands and unknown text never acknowledge and clear or keep pending as documented', () => {
    const state = deepFreeze(readyState())
    const pending = targetFor(state)
    const before = structuredClone(state)
    const expected = { decisionId: pending.decisionId, version: pending.version }
    for (const command of ['plan', 'changes', 'attention', 'cancel'] as const) {
      const response = respond({ command, state, pending, expected })
      expect(response.acknowledge, command).toBeUndefined()
      if (command !== 'attention') expect(response.pending, command).toBeUndefined()
    }
    const unknown = respond({ command: undefined, state, pending, expected })
    expect(unknown.acknowledge).toBeUndefined()
    expect(unknown.pending).toEqual(pending)
    expect(unknown.reply[0]?.text).toContain('what is the plan')
    expect(state).toEqual(before)
  })

  it('a read command clears an older pending target', () => {
    const state = readyState()
    const pending = targetFor(state)
    expect(respond({ command: 'plan', state, pending }).pending).toBeUndefined()
    expect(respond({ command: 'changes', state, pending }).pending).toBeUndefined()
    expect(respond({ command: 'cancel', state, pending }).pending).toBeUndefined()
  })

  it('plan speaks the English narrative of the current plan', () => {
    const state = readyState()
    expect(respond({ command: 'plan', state }).reply).toEqual(planNarrative({ ...state, me: { ...state.me, language: 'en' } }))
  })

  it('changes compares with the earlier visit when there is one', () => {
    const before = group([item('appointment', 'open', 'Book the taxi.')])
    const after = group([item('appointment', 'agreed', 'Book the taxi.')])
    const previous = planSnapshot(before)
    expect(respond({ command: 'changes', state: after, previousVisit: previous }).reply).toEqual(planNarrative({ ...after, me: { ...after.me, language: 'en' } }, previous))
  })

  it('changes without an earlier visit says so and then gives the current plan', () => {
    const state = readyState()
    const reply = respond({ command: 'changes', state }).reply
    expect(reply[0]?.text).toBe('There is no earlier visit to compare with. Here is the current plan.')
    expect(reply.slice(1)).toEqual(planNarrative({ ...state, me: { ...state.me, language: 'en' } }))
  })

  it('speaks English even when the member language is not English', () => {
    const reply = respond({ command: 'plan', state: group(blocked.concat(appointment), 'hi') }).reply
    expect(reply.length).toBeGreaterThan(0)
    expect(reply.every((part) => part.language === 'en')).toBe(true)
  })
})

describe('submitAcknowledgement', () => {
  const target = { decisionId: 'appointment', version: 2 }
  const swallow = async (action: () => Promise<unknown>) => {
    try {
      await action()
      return true
    } catch {
      return false
    }
  }

  it('acknowledges once with the decision id and version', async () => {
    const calls: [string, number][] = []
    const api = { acknowledge: async (id: string, version: number) => { calls.push([id, version]); return { ok: true as const } } } as unknown as Pick<Api, 'acknowledge'>
    const outcome = await submitAcknowledgement(api, swallow, target)
    expect(calls).toEqual([['appointment', 2]])
    expect(outcome).toEqual({ acknowledged: true })
  })

  it('surfaces a 409 conflict error and does not count it as acknowledged', async () => {
    const api = { acknowledge: async () => { throw new ApiError(409, 'That decision changed. Check it again.') } } as unknown as Pick<Api, 'acknowledge'>
    const outcome = await submitAcknowledgement(api, swallow, target)
    expect(outcome).toEqual({ acknowledged: false, error: 'That decision changed. Check it again.' })
  })

  it('treats a refresh failure after a successful acknowledge as acknowledged', async () => {
    const api = { acknowledge: async () => ({ ok: true as const }) } as unknown as Pick<Api, 'acknowledge'>
    const refreshFails = async (action: () => Promise<unknown>) => {
      await action()
      return false
    }
    expect(await submitAcknowledgement(api, refreshFails, target)).toEqual({ acknowledged: true })
  })
})
