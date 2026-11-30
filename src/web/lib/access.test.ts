import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Session } from '../../shared/api'
import {
  AccessError, accessApi, claimStorage, clearAppData, isCompleteCode, mergeSessions, normalizeDestination,
  parseAccessStatus, parseAccessVerified, sanitizeCode, storedAccount,
} from './access'

const session = (token: string, extra: Partial<Session> = {}): Session => ({ token, groupId: `g-${token}`, memberId: `m-${token}`, name: 'Meera', language: 'en', groupName: 'Family', ...extra })

function fakeStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    get length() { return data.size },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
  }
}

describe('access status', () => {
  it('stays in local mode unless the server explicitly enables public sign-in', () => {
    for (const value of [undefined, null, '<html>', {}, { enabled: 'true' }, { enabled: false, signedIn: true, accountId: 'a' }]) {
      expect(parseAccessStatus(value)).toEqual({ enabled: false, smsEnabled: false, signedIn: false })
    }
  })

  it('needs an account id before treating the browser as signed in', () => {
    expect(parseAccessStatus({ enabled: true, smsEnabled: false, signedIn: true })).toEqual({ enabled: true, smsEnabled: false, signedIn: false })
    expect(parseAccessStatus({ enabled: true, smsEnabled: true, signedIn: true, accountId: 'acct-1' })).toEqual({ enabled: true, smsEnabled: true, signedIn: true, accountId: 'acct-1' })
    expect(parseAccessStatus({ enabled: true, smsEnabled: true, signedIn: false, accountId: 'acct-1' }).accountId).toBeUndefined()
  })
})

describe('sign-in input', () => {
  it('accepts exactly six digits and strips pasted separators', () => {
    expect(sanitizeCode('12 34-56')).toBe('123456')
    expect(sanitizeCode('1234567890')).toBe('123456')
    expect(isCompleteCode('123456')).toBe(true)
    expect(isCompleteCode('12345')).toBe(false)
    expect(isCompleteCode('12345a')).toBe(false)
  })

  it('normalizes email and requires a country code for SMS', () => {
    expect(normalizeDestination('email', '  Meera@Example.COM ')).toEqual({ ok: true, value: 'meera@example.com' })
    expect(normalizeDestination('email', 'meera@').ok).toBe(false)
    expect(normalizeDestination('sms', '+91 98765-43210')).toEqual({ ok: true, value: '+919876543210' })
    expect(normalizeDestination('sms', '9876543210').ok).toBe(false)
  })

  it('rejects verify replies that cannot be restored', () => {
    expect(parseAccessVerified({ accountId: 'a', sessions: [session('t1')] }).sessions).toHaveLength(1)
    expect(() => parseAccessVerified({ accountId: 'a', sessions: [{ token: 'x' }] })).toThrow(AccessError)
    expect(() => parseAccessVerified({ sessions: [] })).toThrow(AccessError)
  })
})

describe('account-tagged storage', () => {
  it('clears another account\'s sessions, recaps and choices but keeps device preferences', () => {
    const store = fakeStore({
      'common-ground.account': 'acct-a', 'common-ground.sessions': '[{"token":"a"}]', 'common-ground.active-token': 'a',
      'common-ground.visit:m1:g1': '{}', 'common-ground.save-voice': 'yes', 'common-ground.speech-rate': '1', 'common-ground.voice:en': 'Asha', other: 'x',
    })
    expect(claimStorage('acct-b', store)).toBe(true)
    expect([...store.data.keys()].sort()).toEqual(['common-ground.account', 'common-ground.speech-rate', 'common-ground.voice:en', 'other'])
    expect(storedAccount(store)).toBe('acct-b')
  })

  it('keeps the same account\'s data and treats untagged data as foreign', () => {
    const same = fakeStore({ 'common-ground.account': 'acct-a', 'common-ground.sessions': '[]' })
    expect(claimStorage('acct-a', same)).toBe(false)
    expect(same.data.has('common-ground.sessions')).toBe(true)
    const untagged = fakeStore({ 'common-ground.sessions': '[]' })
    expect(claimStorage('acct-a', untagged)).toBe(true)
    expect(untagged.data.has('common-ground.sessions')).toBe(false)
  })

  it('removes the account tag on sign-out', () => {
    const store = fakeStore({ 'common-ground.account': 'acct-a', 'common-ground.sessions': '[]' })
    clearAppData(store)
    expect(store.data.size).toBe(0)
  })

  it('prefers returned sessions over local copies with the same token', () => {
    const merged = mergeSessions([session('t1', { name: 'Old' }), session('t2')], [session('t1', { name: 'New' }), session('t3')])
    expect(merged.map((item) => `${item.token}:${item.name}`)).toEqual(['t2:Meera', 't1:New', 't3:Meera'])
  })
})

describe('access requests', () => {
  afterEach(() => vi.unstubAllGlobals())
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  it('uses only same-origin access endpoints with cookies and the agreed bodies', async () => {
    const fetchMock = vi.fn(async () => reply({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    await accessApi.sendCode('email', 'a@b.co')
    await accessApi.signOut()
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][]
    expect(calls.map(([url]) => url)).toEqual(['/api/access/code', '/api/access/sign-out'])
    expect(calls.every(([, init]) => init.credentials === 'same-origin')).toBe(true)
    expect(JSON.parse(String(calls[0]?.[1].body))).toEqual({ channel: 'email', destination: 'a@b.co' })
  })

  it('treats a missing endpoint as local mode and reports network failure as recoverable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply({ error: 'Not found' }, 404)))
    expect(await accessApi.status()).toEqual({ enabled: false, smsEnabled: false, signedIn: false })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(accessApi.status()).rejects.toMatchObject({ status: 0, message: expect.stringContaining('Could not reach') })
  })

  it('surfaces the server message for a rejected code', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply({ error: 'That code is wrong or expired.' }, 400)))
    await expect(accessApi.verify('email', 'a@b.co', '000000')).rejects.toMatchObject({ status: 400, message: 'That code is wrong or expired.' })
  })
})
