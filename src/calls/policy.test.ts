import { describe, expect, it } from 'vitest'
import { acknowledge, agree, propose } from '../engine/engine'
import type { Decision, Member } from '../engine/types'
import { dueCalls, isQuietHours, MAX_ATTEMPTS, nextAllowedTime, planCalls, RETRY_DELAY_MS, RING_TIMEOUT_MS, timedOut } from './policy'
import type { CallRecord } from './policy'

const now = new Date('2026-11-29T09:00:00.000Z')
const optedIn: Member = { id: 'm1', name: 'Mina', language: 'hi', phone: '+919876543210', callOpptIn: true }
const decision: Decision = ['m2', 'm3'].reduce((value, id) => agree(value, id, now.toISOString()), propose({
  id: 'd1', groupId: 'g', proposerId: 'm2', text: 'Plan', affectedMemberIds: ['m1'], createdAt: now.toISOString(),
}, ['m1', 'm2', 'm3']))

function call(overrides: Partial<CallRecord> = {}): CallRecord {
  return {
    id: 'c1', memberId: 'm1', decisionId: 'd1', version: 1, status: 'queued', attempt: 1,
    provider: 'simulated', notBefore: now.toISOString(), updatedAt: now.toISOString(), ...overrides,
  }
}

describe('quiet hours', () => {
  it('uses India local time with 21:00 inclusive and 08:00 exclusive', () => {
    expect(isQuietHours(new Date('2026-11-29T15:29:00Z'))).toBe(false)
    expect(isQuietHours(new Date('2026-11-29T15:30:00Z'))).toBe(true)
    expect(isQuietHours(new Date('2026-11-30T02:29:00Z'))).toBe(true)
    expect(isQuietHours(new Date('2026-11-30T02:30:00Z'))).toBe(false)
  })

  it('moves quiet times to exactly 08:00 India time and leaves allowed time unchanged', () => {
    expect(nextAllowedTime(new Date('2026-11-29T15:30:00Z')).toISOString()).toBe('2026-11-30T02:30:00.000Z')
    const allowed = new Date('2026-11-29T09:01:02.003Z')
    expect(nextAllowedTime(allowed)).not.toBe(allowed)
    expect(nextAllowedTime(allowed).toISOString()).toBe(allowed.toISOString())
  })
})

describe('planCalls', () => {
  it('creates one initial attempt for each opted in, affected and unheard member only when agreed', () => {
    const plan = planCalls({ decisions: [decision], members: [optedIn], calls: [], now, provider: 'simulated', initialDelayMs: 5000 })
    expect(plan.create).toEqual([{ memberId: 'm1', decisionId: 'd1', version: 1, attempt: 1, provider: 'simulated', notBefore: '2026-11-29T09:00:05.000Z' }])
    expect(planCalls({ decisions: [{ ...decision, status: 'open' }], members: [optedIn], calls: [], now, provider: 'simulated', initialDelayMs: 0 }).create).toEqual([])
    expect(planCalls({ decisions: [decision], members: [{ ...optedIn, callOpptIn: false }], calls: [], now, provider: 'simulated', initialDelayMs: 0 }).create).toEqual([])
    expect(planCalls({ decisions: [decision], members: [{ ...optedIn, phone: undefined }], calls: [], now, provider: 'simulated', initialDelayMs: 0 }).create).toEqual([])
  })

  it('uses membersToCall dependency rules to avoid unsettled decisions', () => {
    const dependent = { ...decision, dependsOn: ['dep'] }
    expect(planCalls({ decisions: [dependent, { ...decision, id: 'dep', status: 'open' }], members: [optedIn], calls: [], now, provider: 'simulated', initialDelayMs: 0 }).create).toEqual([])
  })

  it('retries failures after delay, or immediately when the delay has passed', () => {
    const failed = call({ status: 'no_answer', updatedAt: now.toISOString() })
    expect(planCalls({ decisions: [decision], members: [optedIn], calls: [failed], now, provider: 'simulated', initialDelayMs: 0 }).create[0]).toMatchObject({ attempt: 2, notBefore: new Date(now.getTime() + RETRY_DELAY_MS).toISOString() })
    const oldFailure = call({ status: 'failed', updatedAt: new Date(now.getTime() - RETRY_DELAY_MS * 2).toISOString() })
    expect(planCalls({ decisions: [decision], members: [optedIn], calls: [oldFailure], now, provider: 'simulated', initialDelayMs: 0 }).create[0]?.notBefore).toBe(now.toISOString())
  })

  it('stops active and completed call sequences and exhausts the third failed attempt', () => {
    for (const status of ['queued', 'ringing', 'answered', 'acknowledged', 'objected', 'cancelled'] as const) {
      const result = planCalls({ decisions: [decision], members: [optedIn], calls: [call({ status })], now, provider: 'simulated', initialDelayMs: 0 })
      expect(result.create).toEqual([])
      expect(result.exhausted).toEqual([])
    }
    const exhausted = planCalls({ decisions: [decision], members: [optedIn], calls: [call({ status: 'failed', attempt: MAX_ATTEMPTS })], now, provider: 'simulated', initialDelayMs: 0 })
    expect(exhausted.exhausted).toEqual([{ memberId: 'm1', decisionId: 'd1', version: 1 }])
    expect(exhausted.create).toEqual([])
  })

  it('cancels queued or ringing calls no longer wanted, preserving answered calls', () => {
    const changed = { ...decision, versions: [...decision.versions, { ...decision.versions[0]!, number: 2 }] }
    const result = planCalls({
      decisions: [changed], members: [optedIn],
      calls: [call({ id: 'old', status: 'queued' }), call({ id: 'ring', status: 'ringing' }), call({ id: 'answer', status: 'answered' })],
      now, provider: 'simulated', initialDelayMs: 0,
    })
    expect(result.cancel).toEqual(['old', 'ring'])
    expect(result.create[0]).toMatchObject({ version: 2, attempt: 1 })
  })

  it('cancels pending calls when agreement, eligibility, or dependencies no longer allow calling', () => {
    const acknowledged = acknowledge(decision, 1, { memberId: 'm1', source: 'app', at: now.toISOString() })
    const cases = [
      { decisions: [{ ...decision, status: 'open' as const }], members: [optedIn] },
      { decisions: [decision], members: [{ ...optedIn, callOpptIn: false }] },
      { decisions: [decision], members: [{ ...optedIn, phone: undefined }] },
      { decisions: [acknowledged], members: [optedIn] },
      { decisions: [{ ...decision, dependsOn: ['dep'] }, { ...decision, id: 'dep', status: 'open' as const }], members: [optedIn] },
    ]
    for (const scenario of cases) {
      expect(planCalls({ ...scenario, calls: [call()], now, provider: 'simulated', initialDelayMs: 0 }).cancel).toEqual(['c1'])
    }
  })

  it('does not recreate a cancelled sequence at its same version', () => {
    expect(planCalls({ decisions: [decision], members: [optedIn], calls: [call({ status: 'cancelled' })], now, provider: 'simulated', initialDelayMs: 0 }).create).toEqual([])
  })

  it('pushes Vobiz scheduling past quiet hours while simulated calls ignore them', () => {
    const quietNow = new Date('2026-11-29T15:30:00.000Z')
    const args = { decisions: [decision], members: [optedIn], calls: [], now: quietNow, initialDelayMs: 0 }
    expect(planCalls({ ...args, provider: 'simulated' }).create[0]?.notBefore).toBe(quietNow.toISOString())
    expect(planCalls({ ...args, provider: 'vobiz' }).create[0]?.notBefore).toBe('2026-11-30T02:30:00.000Z')
  })
})

describe('dueCalls and timedOut', () => {
  it('returns due calls oldest first, at most one per member, skipping active members', () => {
    const result = dueCalls([
      call({ id: 'later', notBefore: '2026-11-29T09:00:02Z' }),
      call({ id: 'first', notBefore: '2026-11-29T09:00:01Z' }),
      call({ id: 'active', memberId: 'm2', status: 'ringing' }),
      call({ id: 'blocked', memberId: 'm2' }),
      call({ id: 'future', memberId: 'm3', notBefore: '2026-11-29T09:01:00Z' }),
    ], new Date(now.getTime() + 3000))
    expect(result.map((item) => item.id)).toEqual(['first'])
  })

  it('times out ringing after 45 seconds and answered after three times that', () => {
    const at = now.getTime()
    const calls = [
      call({ id: 'ring-old', status: 'ringing', updatedAt: new Date(at - RING_TIMEOUT_MS - 1).toISOString() }),
      call({ id: 'ring-new', status: 'ringing', updatedAt: new Date(at - RING_TIMEOUT_MS).toISOString() }),
      call({ id: 'answered-old', status: 'answered', updatedAt: new Date(at - RING_TIMEOUT_MS * 3 - 1).toISOString() }),
      call({ id: 'answered-new', status: 'answered', updatedAt: new Date(at - RING_TIMEOUT_MS * 3).toISOString() }),
    ]
    expect(timedOut(calls, now).map((item) => item.id)).toEqual(['ring-old', 'answered-old'])
  })
})
