import { describe, expect, it } from 'vitest'
import type { DecisionView, GroupState } from '../../shared/api'
import { canRequestDialInPin, dialInNumber, formatPinExpiry, pinIsCurrent } from './dialIn'

const makeDecision = (overrides: Partial<DecisionView> = {}): DecisionView => ({
  id: 'decision-1',
  groupId: 'group-1',
  status: 'agreed',
  dependsOn: [],
  authorId: 'member-1',
  language: 'en',
  translations: {},
  messageIds: [],
  waitingOn: [],
  unacknowledged: ['member-1'],
  versions: [
    {
      number: 1,
      text: 'Book the taxi for Monday.',
      eligibleMemberIds: ['member-1', 'member-2'],
      affectedMemberIds: ['member-1'],
      votes: [],
      acknowledgements: [],
      createdAt: '2026-11-29T17:30:00.000Z',
    },
  ],
  ...overrides,
})

describe('dial-in helpers', () => {
  it('reads the optional group dial-in number only when it is a non-empty string', () => {
    expect(dialInNumber({ dialInNumber: '  +15550001111  ' } as unknown as GroupState)).toBe('+15550001111')
    expect(dialInNumber({ dialInNumber: '   ' } as unknown as GroupState)).toBeUndefined()
    expect(dialInNumber({ dialInNumber: 42 } as unknown as GroupState)).toBeUndefined()
    expect(dialInNumber({} as GroupState)).toBeUndefined()
  })

  it('only offers a PIN to an eligible member on an agreed decision with settled dependencies', () => {
    expect(canRequestDialInPin(makeDecision(), 'member-1')).toBe(true)
    expect(canRequestDialInPin(makeDecision({ waitingOn: ['decision-2'] }), 'member-1')).toBe(false)
    expect(canRequestDialInPin(makeDecision(), 'member-3')).toBe(false)
    expect(canRequestDialInPin(makeDecision({ status: 'open' }), 'member-1')).toBe(false)
    expect(canRequestDialInPin(makeDecision({ status: 'reopened' }), 'member-1')).toBe(false)
    expect(canRequestDialInPin(makeDecision({ versions: [] }), 'member-1')).toBe(false)
  })

  it('treats an issued PIN as stale after a version or status change', () => {
    const issued = { pin: '123456', expiresAt: '2026-11-29T17:45:00.000Z', version: 1 }
    expect(pinIsCurrent(issued, makeDecision())).toBe(true)
    expect(pinIsCurrent(issued, makeDecision({ status: 'reopened' }))).toBe(false)
    expect(pinIsCurrent(issued, makeDecision({ waitingOn: ['decision-2'] }))).toBe(false)
    expect(pinIsCurrent(null, makeDecision())).toBe(false)
    expect(
      pinIsCurrent(
        issued,
        makeDecision({
          versions: [{ ...makeDecision().versions[0]!, number: 2 }],
        }),
      ),
    ).toBe(false)
  })

  it('formats a valid expiry and falls back to the raw value when parsing fails', () => {
    expect(formatPinExpiry('2026-11-29T17:45:00.000Z')).toContain('2026')
    expect(formatPinExpiry('not-a-date')).toBe('not-a-date')
  })
})
