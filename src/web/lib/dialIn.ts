import type { DecisionView, GroupState } from '../../shared/api'

type DialInState = GroupState & { dialInNumber?: unknown }

export type DialInPin = { pin: string; expiresAt: string }
export type IssuedDialInPin = DialInPin & { version: number }

export function dialInNumber(state: GroupState): string | undefined {
  const value = (state as DialInState).dialInNumber
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export function canRequestDialInPin(decision: DecisionView, memberId: string): boolean {
  const version = decision.versions.at(-1)
  if (decision.status !== 'agreed' || !version) return false
  if (decision.waitingOn.length > 0) return false
  return version.eligibleMemberIds.includes(memberId)
}

export function pinIsCurrent(issued: IssuedDialInPin | null, decision: DecisionView): boolean {
  const version = decision.versions.at(-1)
  return Boolean(
    issued &&
      version &&
      decision.status === 'agreed' &&
      issued.version === version.number &&
      decision.waitingOn.length === 0,
  )
}

export function formatPinExpiry(expiresAt: string, locale = 'en-IN'): string {
  const date = new Date(expiresAt)
  if (Number.isNaN(date.getTime())) return expiresAt
  return date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
}
