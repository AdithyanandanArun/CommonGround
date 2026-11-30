import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import type { GroupState, Session } from '../shared/api'
import { createSecretBox, publicAuthFromEnv, type PublicAuthOptions } from './access'
import { createApp } from './app'
import { openDatabase } from './db'

const KEY = Buffer.alloc(32, 7)
const PROVIDER_ID_A = '11111111-1111-4111-8111-111111111111'
const PROVIDER_ID_B = '22222222-2222-4222-8222-222222222222'
const TEAM = 'team-secret-never-use'

type ProviderCall = { url: string; headers: Record<string, string>; body: any }

let dataDir: string
let db: ReturnType<typeof openDatabase>
let context: Awaited<ReturnType<typeof createApp>>
let provider: ProviderCall[]
// destination -> {code, id}; anything else is rejected the way the provider rejects a wrong code.
let accounts: Map<string, { code: string; id: string }>
let providerStatus: number | undefined
let outbound: string[]

const providerFetch: typeof fetch = async (url, init) => {
  const call: ProviderCall = {
    url: String(url),
    headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
    body: JSON.parse(String(init?.body)),
  }
  provider.push(call)
  if (providerStatus === 0) throw new Error('timeout')
  if (providerStatus) return new Response(JSON.stringify({ msg: 'PROVIDER SECRET DETAIL', error_code: 'x' }), { status: providerStatus })
  if (call.url.endsWith('/otp')) return new Response('{}')
  const destination = call.body.email ?? call.body.phone
  const known = accounts.get(destination)
  if (!known || known.code !== call.body.token) {
    return new Response(JSON.stringify({ msg: 'PROVIDER SECRET DETAIL otp_expired' }), { status: 403 })
  }
  return new Response(
    JSON.stringify({ access_token: 'SUPABASE-ACCESS', refresh_token: 'SUPABASE-REFRESH', user: { id: known.id, email: destination } }),
  )
}

const baseAuth = (): PublicAuthOptions => ({
  supabaseUrl: 'https://project.supabase.test',
  publishableKey: 'sb_publishable_test',
  smsEnabled: false,
  groupKeysEncryptionKey: KEY,
  fetchImpl: providerFetch,
})

async function build(auth: Partial<PublicAuthOptions> | null = {}, extra: Record<string, unknown> = {}) {
  db = openDatabase(join(dataDir, 'public.db'))
  context = await createApp({
    db,
    dataDir,
    callDelayMs: 1000,
    publicBaseUrl: 'https://example.test',
    fetchImpl: async (url) => {
      outbound.push(String(url))
      throw new Error('offline')
    },
    ...(auth ? { publicAuth: { ...baseAuth(), ...auth } } : {}),
    ...extra,
  })
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'common-ground-public-'))
  provider = []
  outbound = []
  providerStatus = undefined
  accounts = new Map([
    ['ammini@example.com', { code: '123456', id: PROVIDER_ID_A }],
    ['meera@example.com', { code: '654321', id: PROVIDER_ID_B }],
  ])
  await build()
})

afterEach(async () => {
  await context.app.close()
  db.close()
  await rm(dataDir, { recursive: true, force: true })
})

type Reply = { status: number; data: any; cookie?: string; headers: Record<string, any> }

async function send(method: string, url: string, body?: unknown, who: { token?: string; cookie?: string; headers?: Record<string, string> } = {}): Promise<Reply> {
  const response = await context.app.inject({
    method: method as 'GET',
    url: `/api${url}`,
    headers: {
      ...(who.token ? { authorization: `Bearer ${who.token}` } : {}),
      ...(who.cookie ? { cookie: who.cookie } : {}),
      ...who.headers,
    },
    payload: body as object | undefined,
  })
  const set = response.headers['set-cookie']
  return {
    status: response.statusCode,
    data: response.body ? response.json() : undefined,
    cookie: typeof set === 'string' ? set : undefined,
    headers: response.headers,
  }
}

async function signIn(email: string) {
  const code = accounts.get(email)!.code
  expect((await send('POST', '/access/code', { channel: 'email', destination: email })).status).toBe(200)
  const result = await send('POST', '/access/verify', { channel: 'email', destination: email, code })
  expect(result.status).toBe(200)
  const cookie = result.cookie!.split(';')[0]!
  return { cookie, accountId: result.data.accountId as string, sessions: result.data.sessions as Session[], reply: result }
}

const mine = (cookie: string, token?: string) => ({ cookie, token })
const group = (name: string, cookie: string) =>
  send('POST', '/groups', { groupName: name, name: 'Owner', language: 'en' }, mine(cookie))

describe('public sign-in', () => {
  it('stays off and unchanged unless PUBLIC_SIGNUP is configured', async () => {
    await context.app.close()
    db.close()
    await build(null)
    expect((await send('GET', '/access')).data).toEqual({ enabled: false, smsEnabled: false, signedIn: false })
    expect((await send('POST', '/access/code', { channel: 'email', destination: 'a@example.com' })).status).toBe(404)
    const session = (await send('POST', '/groups', { groupName: 'Home', name: 'Ammini', language: 'en' })).data as Session
    expect((await send('GET', '/state', undefined, { token: session.token })).status).toBe(200)
    expect(provider).toHaveLength(0)
  })

  it('reads settings from the environment and refuses unsafe public configuration', () => {
    const env = {
      PUBLIC_SIGNUP: 'true',
      SUPABASE_URL: 'https://x.supabase.co/',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x',
      GROUP_KEYS_ENCRYPTION_KEY: KEY.toString('base64'),
    }
    expect(publicAuthFromEnv({})).toBeUndefined()
    expect(publicAuthFromEnv({ ...env, PUBLIC_SIGNUP: 'false' })).toBeUndefined()
    expect(publicAuthFromEnv(env)).toMatchObject({ supabaseUrl: 'https://x.supabase.co', smsEnabled: false })
    expect(publicAuthFromEnv({ ...env, SUPABASE_SMS_ENABLED: 'true' })?.smsEnabled).toBe(true)
    expect(() => publicAuthFromEnv({ ...env, SUPABASE_URL: '' })).toThrow()
    expect(() => publicAuthFromEnv({ ...env, SUPABASE_PUBLISHABLE_KEY: '' })).toThrow()
    expect(() => publicAuthFromEnv({ ...env, GROUP_KEYS_ENCRYPTION_KEY: undefined })).toThrow(/GROUP_KEYS_ENCRYPTION_KEY/)
    expect(() => publicAuthFromEnv({ ...env, GROUP_KEYS_ENCRYPTION_KEY: Buffer.alloc(16).toString('base64') })).toThrow()
    expect(() => publicAuthFromEnv({ ...env, SUPABASE_URL: 'http://127.0.0.1:54321' })).toThrow(/https/)
    expect(() => publicAuthFromEnv({ ...env, SUPABASE_URL: 'http://example.com', PUBLIC_ALLOW_LOOPBACK_HTTP: 'true' })).toThrow()
    expect(publicAuthFromEnv({ ...env, SUPABASE_URL: 'http://127.0.0.1:54321', PUBLIC_ALLOW_LOOPBACK_HTTP: 'true' })?.allowLoopbackHttp).toBe(true)
  })

  it('exchanges the code on the server and returns only an opaque session cookie', async () => {
    expect((await send('GET', '/access')).data).toEqual({ enabled: true, smsEnabled: false, signedIn: false })
    const { reply, cookie, accountId, sessions } = await signIn('ammini@example.com')

    expect(provider[0]).toMatchObject({
      url: 'https://project.supabase.test/auth/v1/otp',
      body: { email: 'ammini@example.com', create_user: true },
    })
    expect(provider[1]).toMatchObject({
      url: 'https://project.supabase.test/auth/v1/verify',
      body: { type: 'email', email: 'ammini@example.com', token: '123456' },
    })
    for (const call of provider) {
      expect(call.headers.apikey).toBe('sb_publishable_test')
      expect(call.headers.authorization).toBeUndefined()
    }
    const text = JSON.stringify(reply.data) + JSON.stringify(reply.headers)
    expect(text).not.toMatch(/SUPABASE-ACCESS|SUPABASE-REFRESH|sb_publishable|PROVIDER/)
    expect(text).not.toContain(PROVIDER_ID_A)
    expect(accountId).toMatch(/^[0-9a-f-]{36}$/)
    expect(sessions).toEqual([])
    expect(reply.cookie).toMatch(/^__Host-cg_session=[A-Za-z0-9_-]{40,}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/)
    expect((await send('GET', '/access', undefined, { cookie })).data).toEqual({ enabled: true, smsEnabled: false, signedIn: true, accountId })
    // Only a hash of the session is stored.
    const stored = db.prepare('select token_hash from access_sessions').all() as { token_hash: string }[]
    expect(stored).toHaveLength(1)
    expect(cookie).not.toContain(stored[0]!.token_hash)
    expect(db.prepare('select subject from accounts').all()).toEqual([{ subject: PROVIDER_ID_A }])
  })

  it('checks destinations and codes before calling the provider and never shows provider errors', async () => {
    const bad = (body: object) => send('POST', '/access/verify', body)
    expect((await send('POST', '/access/code', { channel: 'email', destination: 'not-an-email' })).status).toBe(400)
    expect((await send('POST', '/access/code', { channel: 'fax', destination: 'a@example.com' })).status).toBe(400)
    expect((await send('POST', '/access/code', { channel: 'sms', destination: '+919876543210' })).status).toBe(400)
    for (const code of ['12345', '1234567', '12345a', ' 123456', '١٢٣٤٥٦', 123456])
      expect((await bad({ channel: 'email', destination: 'ammini@example.com', code })).status).toBe(400)
    expect(provider).toHaveLength(0)

    const wrong = await bad({ channel: 'email', destination: 'ammini@example.com', code: '000000' })
    expect(wrong.status).toBe(401)
    expect(JSON.stringify(wrong.data)).not.toMatch(/PROVIDER|otp_expired/)
    expect(wrong.cookie).toBeUndefined()

    providerStatus = 500
    const down = await send('POST', '/access/code', { channel: 'email', destination: 'meera@example.com' })
    expect(down.status).toBe(502)
    expect(JSON.stringify(down.data)).not.toMatch(/PROVIDER/)
    providerStatus = 0
    expect((await bad({ channel: 'email', destination: 'meera@example.com', code: '654321' })).status).toBe(502)
  })

  it('limits codes and wrong guesses per destination', async () => {
    const email = 'limit@example.com'
    for (let index = 0; index < 3; index += 1) {
      expect((await send('POST', '/access/code', { channel: 'email', destination: email })).status).toBe(200)
    }
    expect((await send('POST', '/access/code', { channel: 'email', destination: email })).status).toBe(429)
    expect((await send('POST', '/access/code', { channel: 'email', destination: 'LIMIT@example.com ' })).status).toBe(429)
    const calls = provider.length
    for (let index = 0; index < 5; index += 1) {
      expect((await send('POST', '/access/verify', { channel: 'email', destination: email, code: '000000' })).status).toBe(401)
    }
    expect((await send('POST', '/access/verify', { channel: 'email', destination: email, code: '000000' })).status).toBe(429)
    expect(provider.length).toBe(calls + 5)
  })

  it('offers phone codes only when SMS is enabled', async () => {
    await context.app.close()
    db.close()
    await build({ smsEnabled: true })
    expect((await send('GET', '/access')).data.smsEnabled).toBe(true)
    accounts.set('+919876543210', { code: '111222', id: PROVIDER_ID_A })
    expect((await send('POST', '/access/code', { channel: 'sms', destination: '+91 98765 43210' })).status).toBe(200)
    expect(provider[0]!.body).toEqual({ phone: '+919876543210', create_user: true, channel: 'sms' })
    const verified = await send('POST', '/access/verify', { channel: 'sms', destination: '+919876543210', code: '111222' })
    expect(verified.status).toBe(200)
    expect(provider[1]!.body).toEqual({ type: 'sms', phone: '+919876543210', token: '111222' })
    expect((await send('POST', '/access/code', { channel: 'sms', destination: '12345' })).status).toBe(400)
  })

  it('refuses sign-in requests that come from another site', async () => {
    const body = { channel: 'email', destination: 'ammini@example.com' }
    expect((await send('POST', '/access/code', body, { headers: { origin: 'https://evil.test' } })).status).toBe(403)
    expect((await send('POST', '/access/code', body, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect((await send('POST', '/access/code', body, { headers: { origin: 'https://example.test' } })).status).toBe(200)
    expect((await send('POST', '/access/code', { ...body, destination: 'b@example.com' }, { headers: { origin: 'http://localhost' } })).status).toBe(200)
  })

  it('uses a Secure cookie everywhere except a configured loopback test', async () => {
    const insecure = (await signIn('ammini@example.com')).reply.cookie!
    expect(insecure).toContain('Secure')
    await context.app.close()
    db.close()
    await build({ allowLoopbackHttp: true })
    const local = (await signIn('meera@example.com')).reply.cookie!
    expect(local).toMatch(/^cg_session=.+; HttpOnly; SameSite=Lax/)
    expect(local).not.toContain('Secure')
    const remote = await context.app.inject({
      method: 'POST',
      url: '/api/access/verify',
      headers: { host: 'common-ground.example' },
      payload: { channel: 'email', destination: 'meera@example.com', code: '654321' },
    })
    expect(String(remote.headers['set-cookie'])).toMatch(/^__Host-cg_session=.*; Secure$/)
  })
})

describe('account-bound membership', () => {
  it('shows only a person’s own memberships after sign-in and keeps other tokens private', async () => {
    const a = await signIn('ammini@example.com')
    const home = (await group('Home', a.cookie)).data as Session
    expect(home.profileId).toBe(a.accountId)
    const b = await signIn('meera@example.com')
    const other = (await group('Other', b.cookie)).data as Session

    const again = await signIn('ammini@example.com')
    expect(again.accountId).toBe(a.accountId)
    expect(again.sessions.map((entry) => entry.groupName)).toEqual(['Home'])
    expect(again.sessions[0]!.memberId).toBe(home.memberId)
    expect(JSON.stringify(again.sessions)).not.toContain(other.token)
    // Signing in again ends the previous cookie held by the same browser.
    const reused = await context.app.inject({
      method: 'POST', url: '/api/access/verify', headers: { cookie: again.cookie },
      payload: { channel: 'email', destination: 'ammini@example.com', code: '123456' },
    })
    expect(reused.statusCode).toBe(200)
    expect((await send('GET', '/access', undefined, { cookie: again.cookie })).data.signedIn).toBe(false)
  })

  it('binds every membership operation, including audio and sockets, to the matching account', async () => {
    const a = await signIn('ammini@example.com')
    const b = await signIn('meera@example.com')
    const home = (await group('Home', a.cookie)).data as Session
    const asA = mine(a.cookie, home.token)

    expect((await send('GET', '/state', undefined, asA)).status).toBe(200)
    expect((await send('GET', '/state', undefined, { token: home.token })).status).toBe(401)
    expect((await send('GET', '/state', undefined, mine(b.cookie, home.token))).status).toBe(401)
    expect((await send('GET', '/state', undefined, { cookie: a.cookie })).status).toBe(401)
    expect((await send('GET', `/socket?token=${home.token}`, undefined, { cookie: b.cookie })).status).not.toBe(200)
    for (const [method, url, body] of [
      ['POST', '/messages', { text: 'hi', language: 'en' }],
      ['GET', '/profiles'],
      ['GET', '/my-groups'],
      ['POST', '/speech', { text: 'hi', language: 'en' }],
      ['PUT', '/settings', { openrouter_model: 'x' }],
      ['POST', '/members', { name: 'Z', language: 'en', callOptIn: false }],
      ['POST', '/join-with-profile', { inviteCode: 'whatever' }],
      ['POST', '/groups', { groupName: 'X', name: 'Z', language: 'en' }],
    ] as const) {
      expect((await send(method, url, body, mine(b.cookie, home.token))).status, `${method} ${url}`).toBe(401)
    }

    // Joining by invite: the verified account is the person, once.
    const invite = (await send('GET', '/state', undefined, asA)).data.group.inviteCode as string
    expect((await send('POST', '/join', { inviteCode: invite, name: 'Meera', language: 'en' })).status).toBe(401)
    const joined = await send('POST', '/join', { inviteCode: invite, name: 'Meera', language: 'en' }, { cookie: b.cookie })
    expect(joined.status).toBe(200)
    expect(joined.data.profileId).toBe(b.accountId)
    const second = await send('POST', '/join', { inviteCode: invite, name: 'Meera again', language: 'en' }, { cookie: b.cookie })
    expect(second.data.memberId).toBe(joined.data.memberId)
    const state = (await send('GET', '/state', undefined, mine(b.cookie, joined.data.token))).data as GroupState
    expect(state.members).toHaveLength(2)
    expect((await send('GET', '/state', undefined, mine(a.cookie, joined.data.token))).status).toBe(401)
  })

  it('rejects membership tokens that predate public mode or belong to nobody signed in', async () => {
    const legacy = context.service.createGroup({ groupName: 'Old', name: 'Old', language: 'en', callOptIn: false })
    const a = await signIn('ammini@example.com')
    expect((await send('GET', '/state', undefined, { token: legacy.token })).status).toBe(401)
    expect((await send('GET', '/state', undefined, mine(a.cookie, legacy.token))).status).toBe(401)
    expect((await send('POST', '/messages', { text: 'hi', language: 'en' }, mine(a.cookie, legacy.token))).status).toBe(401)
    const invite = context.service.store.group(legacy.groupId)!.inviteCode
    // The old group's invite still works for a signed-in person, who becomes a member of their own account.
    expect((await send('POST', '/join', { inviteCode: invite, name: 'Ammini', language: 'en' }, { cookie: a.cookie })).status).toBe(200)
  })

  it('ends the session, its cookie replay and its open sockets on sign-out', async () => {
    const a = await signIn('ammini@example.com')
    const home = (await group('Home', a.cookie)).data as Session
    await context.app.listen({ port: 0, host: '127.0.0.1' })
    const port = (context.app.server.address() as { port: number }).port
    const connect = (cookie: string) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/api/socket?token=${home.token}`, { headers: { cookie } })
      socket.on('error', () => undefined)
      return socket
    }
    const ws = connect(a.cookie)
    const first = await new Promise<string>((resolve) => ws.once('message', (data) => resolve(String(data))))
    expect(JSON.parse(first).type).toBe('state')
    const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)))
    const stranger = connect((await signIn('meera@example.com')).cookie)
    expect(await new Promise<number>((resolve) => stranger.once('close', (code) => resolve(code)))).toBe(4401)

    const out = await send('POST', '/access/sign-out', {}, mine(a.cookie, home.token))
    expect(out.data).toEqual({ ok: true })
    expect(out.cookie).toMatch(/Max-Age=0/)
    expect(await closed).toBe(4401)
    expect((await send('GET', '/state', undefined, mine(a.cookie, home.token))).status).toBe(401)
    expect((await send('GET', '/access', undefined, { cookie: a.cookie })).data.signedIn).toBe(false)
    const denied = connect(a.cookie)
    expect(await new Promise<number>((resolve) => denied.once('close', (code) => resolve(code)))).toBe(4401)
    // Signing out twice, or without a session, is harmless.
    expect((await send('POST', '/access/sign-out', {})).data).toEqual({ ok: true })
  })

  it('expires sessions', async () => {
    let clock = Date.parse('2026-12-01T00:00:00Z')
    await context.app.close()
    db.close()
    await build({ sessionTtlMs: 60_000 }, { now: () => new Date(clock) })
    const a = await signIn('ammini@example.com')
    expect((await send('GET', '/access', undefined, { cookie: a.cookie })).data.signedIn).toBe(true)
    clock += 61_000
    expect((await send('GET', '/access', undefined, { cookie: a.cookie })).data.signedIn).toBe(false)
  })
})

describe('public demo isolation', () => {
  it('needs sign-in and belongs only to the account that created it', async () => {
    expect((await send('POST', '/demo', {})).status).toBe(401)
    const a = await signIn('ammini@example.com')
    const b = await signIn('meera@example.com')
    const made = await send('POST', '/demo', {}, { cookie: a.cookie })
    expect(made.status).toBe(200)
    const personas = made.data.sessions as Session[]
    expect(personas.length).toBeGreaterThan(2)
    const persona = personas[0]!
    expect((await send('GET', '/state', undefined, mine(a.cookie, persona.token))).status).toBe(200)
    expect((await send('GET', '/state', undefined, mine(b.cookie, persona.token))).status).toBe(401)
    expect((await send('GET', '/state', undefined, { token: persona.token })).status).toBe(401)
    // Demo people never show up as the account's own memberships.
    expect((await signIn('ammini@example.com')).sessions).toEqual([])
  })

  it('cannot be reached through its invite or used to reach other groups', async () => {
    const a = await signIn('ammini@example.com')
    const b = await signIn('meera@example.com')
    const persona = (await send('POST', '/demo', {}, { cookie: a.cookie })).data.sessions[0] as Session
    const asPersona = mine(a.cookie, persona.token)
    const invite = (await send('GET', '/state', undefined, asPersona)).data.group.inviteCode as string
    expect((await send('GET', `/invites/${invite}`)).status).toBe(404)
    expect((await send('POST', '/join', { inviteCode: invite, name: 'Meera', language: 'en' }, { cookie: b.cookie })).status).toBe(404)
    expect((await send('POST', '/join', { inviteCode: invite, name: 'Ammini', language: 'en' }, { cookie: a.cookie })).status).toBe(404)

    const real = (await group('Real', b.cookie)).data as Session
    const realInvite = (await send('GET', '/state', undefined, mine(b.cookie, real.token))).data.group.inviteCode as string
    expect((await send('POST', '/join-with-profile', { inviteCode: realInvite }, asPersona)).status).toBe(403)
    expect((await send('POST', '/groups', { groupName: 'Out' }, asPersona)).status).toBe(403)
    expect((await send('GET', '/profiles', undefined, asPersona)).status).toBe(403)
    expect((await send('GET', '/my-groups', undefined, asPersona)).status).toBe(403)
    expect((await send('GET', '/state', undefined, mine(b.cookie, real.token))).data.members).toHaveLength(1)
  })

  it('keeps a handful per account and clears the oldest', async () => {
    const a = await signIn('ammini@example.com')
    const first = (await send('POST', '/demo', {}, { cookie: a.cookie })).data.sessions[0] as Session
    for (let index = 0; index < 5; index += 1) expect((await send('POST', '/demo', {}, { cookie: a.cookie })).status).toBe(200)
    expect((await send('GET', '/state', undefined, mine(a.cookie, first.token))).status).toBe(401)
    expect((db.prepare('select count(*) as n from groups where is_demo = 1').get() as { n: number }).n).toBe(5)
  })
})

describe('bring-your-own keys in public mode', () => {
  const sarvamCalls: { url: string; key: string }[] = []
  const sarvamFetch: typeof fetch = async (url, init) => {
    sarvamCalls.push({ url: String(url), key: String((init?.headers as Record<string, string>)['api-subscription-key']) })
    const wav = Buffer.alloc(100)
    wav.write('RIFF', 0, 'latin1')
    wav.write('WAVE', 8, 'latin1')
    return new Response(JSON.stringify({ audios: [wav.toString('base64')] }))
  }

  async function publicWithTeamKeys() {
    await context.app.close()
    db.close()
    sarvamCalls.length = 0
    await build({}, {
      sarvamApiKey: TEAM,
      anthropicApiKey: TEAM,
      sarvamFetch,
      vobizInbound: { number: '+918000000000', authToken: TEAM },
    })
  }

  async function admin() {
    const a = await signIn('ammini@example.com')
    const home = (await group('Home', a.cookie)).data as Session
    return { who: mine(a.cookie, home.token), home, a }
  }

  it('never uses the deployment’s team keys, shared dial-in line or outgoing calls, even in the demo', async () => {
    await publicWithTeamKeys()
    const a = await signIn('ammini@example.com')
    const persona = (await send('POST', '/demo', {}, { cookie: a.cookie })).data.sessions[0] as Session
    const state = (await send('GET', '/state', undefined, mine(a.cookie, persona.token))).data as GroupState
    expect(JSON.stringify(state)).not.toContain(TEAM)
    expect(state.dialInNumber).toBeUndefined()
    expect(Object.fromEntries(state.integrations.map((item) => [item.id, item.ready]))).toEqual({
      sarvam: false, wispr: false, llm: false, openrouter: false, vobiz: false,
    })
    const speech = await send('POST', '/speech', { text: 'Hello', language: 'en' }, mine(a.cookie, persona.token))
    expect(speech.status).toBe(400)
    expect((await send('POST', '/messages', { text: 'I cannot come on Friday', language: 'en' }, mine(a.cookie, persona.token))).status).toBe(200)
    expect(sarvamCalls).toHaveLength(0)
    expect(outbound.filter((url) => url.includes('anthropic'))).toHaveLength(0)
    // The shared dial-in line is not offered.
    expect((await send('POST', '/vobiz/inbound/answer', {})).status).toBe(404)
    const pin = await send('POST', '/decisions/x/dial-in-pin', {}, mine(a.cookie, persona.token))
    expect(pin.status).toBe(409)
  })

  it('does not place real calls from saved phone provider settings', async () => {
    const { who } = await admin()
    const refused = await send('PUT', '/settings', { vobiz_auth_id: 'id', vobiz_auth_token: 'token', vobiz_from_number: '+918000000001' }, who)
    expect(refused.status).toBe(400)
    expect((await send('PUT', '/settings', { vobiz_auth_id: '' }, who)).status).toBe(200)
    const state = (await send('GET', '/state', undefined, who)).data as GroupState
    expect(state.integrations.find((item) => item.id === 'vobiz')).toMatchObject({ ready: false })
  })

  it('uses a group’s own key, sealed at rest and never returned', async () => {
    await publicWithTeamKeys()
    const { who, home } = await admin()
    const OWN = 'own-sarvam-secret-key'
    expect((await send('PUT', '/settings', { sarvam_api_key: OWN, openrouter_model: 'some/model' }, who)).status).toBe(200)

    const stored = db.prepare('select key, value from settings where group_id = ?').all(home.groupId) as { key: string; value: string }[]
    const sealed = stored.find((row) => row.key === 'sarvam_api_key')!.value
    expect(sealed).toMatch(/^enc:v1:/)
    expect(sealed).not.toContain(OWN)
    expect(stored.find((row) => row.key === 'openrouter_model')!.value).toBe('some/model')

    const state = (await send('GET', '/state', undefined, who)).data as GroupState
    expect(state.integrations.find((item) => item.id === 'sarvam')?.ready).toBe(true)
    expect(JSON.stringify(state)).not.toMatch(new RegExp(`${OWN}|${TEAM}|enc:v1`))
    const speech = await send('POST', '/speech', { text: 'Hello', language: 'en' }, who)
    expect(speech.status).toBe(200)
    expect(sarvamCalls.map((call) => call.key)).toEqual([OWN])

    // Clearing removes it, and the team key still is not a fallback.
    expect((await send('PUT', '/settings', { sarvam_api_key: '' }, who)).status).toBe(200)
    expect((await send('POST', '/speech', { text: 'Hi', language: 'en' }, who)).status).toBe(400)
    expect(sarvamCalls).toHaveLength(1)
  })

  it('opens a sealed key only for its own group and setting, and treats other values as unset', async () => {
    const { who, home } = await admin()
    const box = createSecretBox(KEY)
    const sealed = box.seal(home.groupId, 'sarvam_api_key', 'secret')
    expect(box.open(home.groupId, 'sarvam_api_key', sealed)).toBe('secret')
    expect(box.open('another-group', 'sarvam_api_key', sealed)).toBeUndefined()
    expect(box.open(home.groupId, 'anthropic_api_key', sealed)).toBeUndefined()
    expect(box.open(home.groupId, 'sarvam_api_key', sealed.slice(0, -2) + 'AA')).toBeUndefined()
    expect(createSecretBox(Buffer.alloc(32, 9)).open(home.groupId, 'sarvam_api_key', sealed)).toBeUndefined()
    expect(sealed).not.toBe(box.seal(home.groupId, 'sarvam_api_key', 'secret'))

    // A sealed value moved to another group's row is not honoured.
    const other = (await group('Other', (await signIn('meera@example.com')).cookie)).data as Session
    db.prepare('insert into settings values (?, ?, ?)').run(other.groupId, 'sarvam_api_key', sealed)
    expect(context.service.settingsOf(other.groupId).sarvam_api_key).toBeUndefined()
    db.prepare('insert into settings values (?, ?, ?)').run(home.groupId, 'sarvam_api_key', sealed)
    expect(context.service.settingsOf(home.groupId).sarvam_api_key).toBe('secret')
    expect(JSON.stringify((await send('GET', '/state', undefined, who)).data)).not.toContain('secret')
  })

  it('still reads older plaintext keys without exposing them, and seals them on the next save', async () => {
    const { who, home } = await admin()
    db.prepare('insert into settings values (?, ?, ?)').run(home.groupId, 'openrouter_api_key', 'legacy-plain-key')
    expect(context.service.settingsOf(home.groupId).openrouter_api_key).toBe('legacy-plain-key')
    const state = (await send('GET', '/state', undefined, who)).data as GroupState
    expect(state.integrations.find((item) => item.id === 'openrouter')?.ready).toBe(true)
    expect(JSON.stringify(state)).not.toContain('legacy-plain-key')
    expect((await send('PUT', '/settings', { openrouter_api_key: 'new-key' }, who)).status).toBe(200)
    const row = db.prepare("select value from settings where key = 'openrouter_api_key'").get() as { value: string }
    expect(row.value).toMatch(/^enc:v1:/)
  })

  it('local mode keeps team keys and plaintext settings unchanged', async () => {
    await context.app.close()
    db.close()
    sarvamCalls.length = 0
    await build(null, { sarvamApiKey: TEAM, sarvamFetch })
    const session = (await send('POST', '/groups', { groupName: 'Home', name: 'Ammini', language: 'en' })).data as Session
    const who = { token: session.token }
    expect((await send('POST', '/speech', { text: 'Hello', language: 'en' }, who)).status).toBe(200)
    expect(sarvamCalls[0]!.key).toBe(TEAM)
    expect((await send('PUT', '/settings', { openrouter_api_key: 'plain' }, who)).status).toBe(200)
    expect((db.prepare("select value from settings where key = 'openrouter_api_key'").get() as { value: string }).value).toBe('plain')
  })
})
