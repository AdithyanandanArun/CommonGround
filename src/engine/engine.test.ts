import { describe, expect, it } from 'vitest'
import { countvotes, hasMajority } from './consensus'
import { addDependency, findAffected } from './dependencies'
import {
  acknowledge,
  agree,
  currentVersion,
  membersToCall,
  object,
  propose,
  reopen,
  revise,
  withdraw,
} from './engine'
import type { Decision, Member } from './types'

const now = '2026-11-29T09:00:00Z'
const later = '2026-11-29T18:00:00Z'
const everyone = ['daughter', 'son', 'uncle', 'grandmother']
const grandmother: Member = {
  id: 'grandmother',
  name: 'Grandmother',
  language: 'ml',
  phone: '+910000000000',
  callOpptIn: true,
}

function makeOpen(id: string): Decision {
  return propose(
    {
      id,
      groupId: 'family',
      proposerId: 'daughter',
      text: id,
      affectedMemberIds: ['grandmother'],
      createdAt: now,
    },
    everyone,
  )
}

function majority(decision: Decision, at = now): Decision {
  return ['daughter', 'son', 'uncle'].reduce((next, id) => agree(next, id, at), decision)
}

function heard(decision: Decision, version = 1): Decision {
  return acknowledge(decision, version, { memberId: 'grandmother', source: 'call', at: now })
}

function plan(): Decision[] {
  const decisions = ['appointment', 'transport', 'pickup', 'uncle'].map((id) =>
    heard(majority(makeOpen(id))),
  )
  return addDependency(decisions, 'pickup', 'transport')
}

describe('consensus', () => {
  it('needs more than half of every eligible member', () => {
    const two = agree(makeOpen('a'), 'son', now)
    expect(two.status).toBe('open')
    expect(agree(two, 'uncle', now).status).toBe('agreed')
  })

  it('never counts silence as agreement', () => {
    const version = currentVersion(makeOpen('a'))
    expect(countvotes(version)).toEqual({ agree: 1, object: 0, silent: 3 })
    expect(hasMajority(version)).toBe(false)
  })

  it('replaces an earlier vote', () => {
    const [changed] = object([makeOpen('a')], 'a', 'daughter', now)
    expect(countvotes(currentVersion(changed!))).toEqual({ agree: 0, object: 1, silent: 3 })
  })

  it('rejects votes from outsiders', () => {
    expect(() => agree(makeOpen('a'), 'stranger', now)).toThrow()
  })

  it('lets an affected member block agreement', () => {
    const [blocked] = object([makeOpen('a')], 'a', 'grandmother', now)
    expect(majority(blocked!).status).toBe('open')
  })

  it('reopens an agreed decision when an affected member objects', () => {
    const [after] = object([majority(makeOpen('a'))], 'a', 'grandmother', now)
    expect(after!.status).toBe('reopened')
    expect(after!.versions).toHaveLength(2)
  })

  it('keeps an agreed decision when the majority survives an objection', () => {
    const [after] = object([agree(majority(makeOpen('a')), 'grandmother', now)], 'a', 'son', now)
    expect(after!.status).toBe('agreed')
  })
})

describe('reopening', () => {
  it('reopens only transport and pickup when the son withdraws', () => {
    const before = plan()
    const after = reopen(before, 'transport', 'Find another car', 'Son cannot drive', later)
    expect(after.map((decision) => decision.status)).toEqual([
      'agreed',
      'reopened',
      'reopened',
      'agreed',
    ])
    expect(after[0]).toBe(before[0])
    expect(after[3]).toBe(before[3])
  })

  it('keeps history and requires fresh acknowledgement', () => {
    const after = reopen(plan(), 'transport', 'New car', 'Change', later)
    const transport = majority(after[1]!, later)
    expect(transport.versions[0]!.acknowledgements).toHaveLength(1)
    expect(membersToCall(transport, [grandmother], after)).toEqual([grandmother])
    expect(heard(transport, 1)).toBe(transport)
    expect(membersToCall(heard(transport, 2), [grandmother], after)).toEqual([])
  })

  it('revises a reopened decision without inheriting old votes', () => {
    const reopened = reopen(plan(), 'transport', 'Car', 'Change', later)
    const proposal = {
      id: 'transport',
      groupId: 'family',
      proposerId: 'daughter',
      text: 'Taxi',
      affectedMemberIds: ['grandmother'],
      createdAt: later,
    }
    const after = revise(reopened, proposal, everyone, 'Taxi instead')
    const version = currentVersion(after[1]!)
    expect(version.text).toBe('Taxi')
    expect(version.votes.map((vote) => vote.memberId)).toEqual(['daughter'])
    expect(after[1]!.status).toBe('reopened')
    expect(after[0]).toBe(reopened[0])
  })

  it('finds indirect dependants and rejects cycles', () => {
    let decisions = [makeOpen('a'), makeOpen('b'), makeOpen('c')]
    decisions = addDependency(addDependency(decisions, 'b', 'a'), 'c', 'b')
    expect(findAffected(decisions, 'a')).toEqual(['a', 'b', 'c'])
    expect(() => addDependency(decisions, 'a', 'c')).toThrow('cycle')
    expect(() => addDependency(decisions, 'a', 'a')).toThrow('cycle')
  })

  it('withdraws one decision and reopens its dependants', () => {
    const after = withdraw(plan(), 'transport', 'Not needed', later)
    expect(after.map((decision) => decision.status)).toEqual([
      'agreed',
      'withdrawn',
      'reopened',
      'agreed',
    ])
  })
})

describe('acknowledgement and calls', () => {
  it('does not add a vote and ignores duplicates', () => {
    const before = majority(makeOpen('a'))
    const once = heard(before)
    expect(currentVersion(once).votes).toEqual(currentVersion(before).votes)
    expect(heard(once)).toBe(once)
  })

  it('calls only opted-in members who have not heard an agreed decision', () => {
    const agreed = majority(makeOpen('a'))
    expect(membersToCall(makeOpen('a'), [grandmother], [])).toEqual([])
    expect(membersToCall(agreed, [grandmother], [agreed])).toEqual([grandmother])
    expect(membersToCall(agreed, [{ ...grandmother, callOpptIn: false }], [agreed])).toEqual([])
    expect(membersToCall(heard(agreed), [grandmother], [])).toEqual([])
  })

  it('waits for dependencies before calling', () => {
    const decisions = reopen(plan(), 'transport', 'New car', 'Change', later)
    const pickup = majority(decisions[2]!, later)
    expect(membersToCall(pickup, [grandmother], decisions)).toEqual([])
  })
})
