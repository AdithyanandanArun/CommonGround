import type { Session } from '../../shared/api'
import { getActiveToken, getSessions, saveSessions } from './sessions'

/** Public sign-in contract. Only same-origin /api/access endpoints are used. */
export type AccessChannel = 'email' | 'sms'
export type AccessStatus = { enabled: boolean; smsEnabled: boolean; signedIn: boolean; accountId?: string }
export type AccessVerified = { accountId: string; sessions: Session[] }

export const CODE_LENGTH = 6
export const LOCAL_ACCESS: AccessStatus = { enabled: false, smsEnabled: false, signedIn: false }

export class AccessError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

const NETWORK_MESSAGE = 'Could not reach the server. Check your connection and try again.'

async function accessRequest(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(`/api/access${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new AccessError(0, NETWORK_MESSAGE)
  }
  const data: unknown = await response.json().catch(() => undefined)
  if (!response.ok) {
    const message = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string' && data.error ? data.error : ''
    throw new AccessError(response.status, message || fallbackMessage(response.status))
  }
  return data
}

function fallbackMessage(status: number): string {
  if (status === 429) return 'Too many tries. Wait a minute, then try again.'
  if (status >= 500) return 'The sign-in service is not available right now. Try again soon.'
  return 'That did not work. Check what you entered and try again.'
}

/** Anything that is not an explicit `enabled: true` leaves the app in its local, unauthenticated mode. */
export function parseAccessStatus(data: unknown): AccessStatus {
  if (!data || typeof data !== 'object') return LOCAL_ACCESS
  const value = data as Record<string, unknown>
  if (value.enabled !== true) return LOCAL_ACCESS
  const accountId = typeof value.accountId === 'string' && value.accountId ? value.accountId : undefined
  return { enabled: true, smsEnabled: value.smsEnabled === true, signedIn: value.signedIn === true && Boolean(accountId), ...(accountId && value.signedIn === true ? { accountId } : {}) }
}

function isSession(value: unknown): value is Session {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return ['token', 'groupId', 'memberId', 'name', 'groupName'].every((key) => typeof item[key] === 'string' && item[key])
}

export function parseAccessVerified(data: unknown): AccessVerified {
  const value = data && typeof data === 'object' ? data as Record<string, unknown> : {}
  if (typeof value.accountId !== 'string' || !value.accountId || !Array.isArray(value.sessions) || !value.sessions.every(isSession)) {
    throw new AccessError(502, 'The sign-in reply was not understood. Request a new code and try again.')
  }
  return { accountId: value.accountId, sessions: value.sessions }
}

export const accessApi = {
  status: async () => {
    try {
      return parseAccessStatus(await accessRequest('GET', ''))
    } catch (reason) {
      // A server without the access endpoints is the local build.
      if (reason instanceof AccessError && reason.status === 404) return LOCAL_ACCESS
      throw reason
    }
  },
  sendCode: async (channel: AccessChannel, destination: string) => { await accessRequest('POST', '/code', { channel, destination }) },
  verify: async (channel: AccessChannel, destination: string, code: string) => parseAccessVerified(await accessRequest('POST', '/verify', { channel, destination, code })),
  signOut: async () => { await accessRequest('POST', '/sign-out', {}) },
}

export function accessErrorMessage(reason: unknown): string {
  if (reason instanceof AccessError) return reason.message
  return NETWORK_MESSAGE
}

export type Destination = { ok: true; value: string } | { ok: false; message: string }

export function normalizeDestination(channel: AccessChannel, raw: string): Destination {
  if (channel === 'email') {
    const value = raw.trim().toLowerCase()
    return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? { ok: true, value } : { ok: false, message: 'Enter a full email address, like name@example.com.' }
  }
  const value = raw.replace(/[\s().-]/g, '')
  return /^\+[1-9]\d{7,14}$/.test(value) ? { ok: true, value } : { ok: false, message: 'Enter the number with its country code, like +919876543210.' }
}

export const sanitizeCode = (raw: string) => raw.replace(/\D/g, '').slice(0, CODE_LENGTH)
export const isCompleteCode = (code: string) => new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code)

/* ---------- Account-tagged browser storage ---------- */

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>
const accountKey = 'common-ground.account'
const prefix = 'common-ground.'
// Device preferences are not account data.
const devicePreference = (key: string) => key === `${prefix}speech-rate` || key.startsWith(`${prefix}voice:`)

export function storedAccount(store: Store = localStorage): string | null {
  try { return store.getItem(accountKey) } catch { return null }
}

/** Removes every account-owned key: sessions, active token, visit recaps, saved choices and the account tag. */
export function clearAppData(store: Store = localStorage): void {
  try {
    const keys: string[] = []
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index)
      if (key?.startsWith(prefix) && !devicePreference(key)) keys.push(key)
    }
    for (const key of keys) store.removeItem(key)
  } catch { /* Storage is unavailable, so nothing was kept. */ }
}

/**
 * Marks browser data as owned by this account. Data left by a different account (or by no account) is cleared first,
 * so another person's groups never appear on a shared browser.
 */
export function claimStorage(accountId: string, store: Store = localStorage): boolean {
  const cleared = storedAccount(store) !== accountId
  if (cleared) clearAppData(store)
  try { store.setItem(accountKey, accountId) } catch { /* The next load treats the data as unowned and clears it. */ }
  return cleared
}

export function mergeSessions(kept: Session[], returned: Session[]): Session[] {
  return [...kept.filter((item) => !returned.some((session) => session.token === item.token)), ...returned]
}

/** Restores the sessions the server returned for the verified account. Same-account local sessions are kept. */
export function restoreAccount({ accountId, sessions }: AccessVerified): Session[] {
  claimStorage(accountId)
  const merged = mergeSessions(getSessions(), sessions)
  const previous = getActiveToken()
  saveSessions(merged, merged.some((item) => item.token === previous) ? previous : merged[0]?.token ?? null)
  return merged
}
