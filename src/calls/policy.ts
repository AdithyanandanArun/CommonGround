import { membersToCall } from '../engine/engine'
import type { Decision, Member } from '../engine/types'
import type { CallStatus } from '../shared/api'

export const MAX_ATTEMPTS = 3
export const RETRY_DELAY_MS = 120000
export const RING_TIMEOUT_MS = 45000

export type CallRecord = {
  id: string
  memberId: string
  decisionId: string
  version: number
  status: CallStatus
  attempt: number
  provider: 'simulated' | 'vobiz'
  notBefore: string
  updatedAt: string
}

export type NewCall = {
  memberId: string
  decisionId: string
  version: number
  attempt: number
  provider: 'simulated' | 'vobiz'
  notBefore: string
}

export type CallPlan = {
  create: NewCall[]
  cancel: string[]
  exhausted: { memberId: string; decisionId: string; version: number }[]
}

const timezone = 'Asia/Kolkata'

function localHour(now: Date): number {
  const hour = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(now)
    .find((part) => part.type === 'hour')?.value
  return Number(hour)
}

export function isQuietHours(now: Date): boolean {
  const hour = localHour(now)
  return hour >= 21 || hour < 8
}

export function nextAllowedTime(now: Date): Date {
  if (!isQuietHours(now)) return new Date(now)
  const cursor = new Date(now)
  cursor.setSeconds(0, 0)
  if (cursor.getTime() <= now.getTime()) cursor.setMinutes(cursor.getMinutes() + 1)
  for (let i = 0; i < 13 * 60; i += 1) {
    if (!isQuietHours(cursor)) {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(cursor)
      if (parts.find((part) => part.type === 'hour')?.value === '08' && parts.find((part) => part.type === 'minute')?.value === '00') {
        return cursor
      }
    }
    cursor.setMinutes(cursor.getMinutes() + 1)
  }
  return cursor
}

function sequenceKey(memberId: string, decisionId: string, version: number): string {
  return `${memberId}\u0000${decisionId}\u0000${version}`
}

function toDate(value: string): Date {
  return new Date(value)
}

export function planCalls(input: {
  decisions: Decision[]
  members: Member[]
  calls: CallRecord[]
  now: Date
  provider: 'simulated' | 'vobiz'
  initialDelayMs: number
}): CallPlan {
  const { decisions, members, calls, now, provider } = input
  const desired = new Map<string, { memberId: string; decisionId: string; version: number }>()
  for (const decision of decisions) {
    const version = decision.versions.at(-1)?.number
    if (version === undefined) continue
    for (const member of membersToCall(decision, members, decisions)) {
      desired.set(sequenceKey(member.id, decision.id, version), { memberId: member.id, decisionId: decision.id, version })
    }
  }

  const cancel = calls.filter((call) => {
    if (call.status !== 'queued' && call.status !== 'ringing') return false
    return !desired.has(sequenceKey(call.memberId, call.decisionId, call.version))
  }).map((call) => call.id)

  const create: NewCall[] = []
  const exhausted: CallPlan['exhausted'] = []
  for (const [key, target] of desired) {
    const history = calls.filter((call) => sequenceKey(call.memberId, call.decisionId, call.version) === key)
    const ordered = [...history].sort((a, b) => a.attempt - b.attempt || toDate(a.updatedAt).getTime() - toDate(b.updatedAt).getTime())
    const last = ordered.at(-1)
    if (!last) {
      let notBefore = new Date(now.getTime() + input.initialDelayMs)
      if (provider === 'vobiz' && isQuietHours(notBefore)) notBefore = nextAllowedTime(notBefore)
      create.push({ ...target, attempt: 1, provider, notBefore: notBefore.toISOString() })
      continue
    }
    if (last.status === 'cancelled' || last.status === 'queued' || last.status === 'ringing' || last.status === 'answered' || last.status === 'acknowledged' || last.status === 'objected') continue
    if (last.status === 'no_answer' || last.status === 'failed') {
      if (last.attempt >= MAX_ATTEMPTS) {
        exhausted.push(target)
        continue
      }
      const retryAt = new Date(toDate(last.updatedAt).getTime() + RETRY_DELAY_MS)
      let notBefore = retryAt > now ? retryAt : new Date(now)
      if (provider === 'vobiz' && isQuietHours(notBefore)) notBefore = nextAllowedTime(notBefore)
      create.push({ ...target, attempt: last.attempt + 1, provider, notBefore: notBefore.toISOString() })
    }
  }
  return { create, cancel, exhausted }
}

export function dueCalls(calls: CallRecord[], now: Date): CallRecord[] {
  const active = new Set(calls.filter((call) => call.status === 'ringing' || call.status === 'answered').map((call) => call.memberId))
  const due = calls.filter((call) => call.status === 'queued' && toDate(call.notBefore).getTime() <= now.getTime())
    .sort((a, b) => toDate(a.notBefore).getTime() - toDate(b.notBefore).getTime() || toDate(a.updatedAt).getTime() - toDate(b.updatedAt).getTime())
  const members = new Set(active)
  return due.filter((call) => {
    if (members.has(call.memberId)) return false
    members.add(call.memberId)
    return true
  })
}

export function timedOut(calls: CallRecord[], now: Date): CallRecord[] {
  return calls.filter((call) => {
    const timeout = call.status === 'answered' ? RING_TIMEOUT_MS * 3 : RING_TIMEOUT_MS
    return (call.status === 'ringing' || call.status === 'answered') && now.getTime() - toDate(call.updatedAt).getTime() > timeout
  })
}
