import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GroupState, Session } from '../shared/api'
import { encodeWav } from '../web/voice/wav'
import { createApp } from './app'
import { openDatabase } from './db'
import { createSecretBox, groupKeysKeyFromEnv } from './group-keys'

// Every Sarvam request is mocked. Keys are fake; nothing here reaches the real provider.
const TEAM = 'team-sarvam-key-0001'
const KEY_A = 'group-a-sarvam-key-1111'
const KEY_B = 'group-b-sarvam-key-2222'
const ENCRYPTION_KEY = randomBytes(32)
const OTHER_ENCRYPTION_KEY = randomBytes(32)
const wav = () => Buffer.from(encodeWav(new Float32Array(1600), 16000)).toString('base64')

type Call = { path: string; key: string | undefined }
let calls: Call[]
let revoked: Set<string>
let dataDir: string
let clock: number
let db: ReturnType<typeof openDatabase>
let context: Awaited<ReturnType<typeof createApp>>

// Records which key each request used, and answers 401 for keys that are unknown or revoked.
function sarvamMock(): typeof fetch {
  return async (url, init) => {
    const path = new URL(String(url)).pathname
    const key = (init?.headers as Record<string, string> | undefined)?.['api-subscription-key']
    calls.push({ path, key })
    if (!key || key === undefined || ![TEAM, KEY_A, KEY_B].includes(key) || revoked.has(key)) {
      return new Response('denied by provider', { status: 401 })
    }
    if (path.endsWith('/speech-to-text')) return Response.json({ transcript: 'I agree.', language_code: 'en-IN' })
    if (path.endsWith('/text-to-speech')) return Response.json({ audios: [wav()] })
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"kind":"chat"}' } }] })
  }
}

const usedKeys = (suffix?: string) => calls.filter((call) => !suffix || call.path.endsWith(suffix)).map((call) => call.key)

const build = async (options: { groupKeysEncryptionKey?: Buffer; sarvamApiKey?: string } = {}) => {
  db = openDatabase(join(dataDir, 'voice.db'))
  context = await createApp({ db, dataDir, callDelayMs: 1000, now: () => new Date(clock), sarvamFetch: sarvamMock(), ...options })
}

const restart = async (options: { groupKeysEncryptionKey?: Buffer; sarvamApiKey?: string } = {}) => {
  await context.app.close()
  db.close()
  await build(options)
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'common-ground-voice-'))
  clock = Date.parse('2026-11-30T06:00:00Z')
  calls = []
  revoked = new Set()
  await build({ groupKeysEncryptionKey: ENCRYPTION_KEY, sarvamApiKey: TEAM })
})

afterEach(async () => {
  await context.app.close()
  db.close()
  await rm(dataDir, { recursive: true, force: true })
})

async function send(method: string, url: string, body?: unknown, token?: string) {
  const response = await context.app.inject({
    method: method as 'GET',
    url: `/api${url}`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    payload: body as object | undefined,
  })
  return { status: response.statusCode, data: response.json() }
}

const stateOf = async (session: Session) => (await send('GET', '/state', undefined, session.token)).data as GroupState

async function groupWithGuest() {
  const owner = (await send('POST', '/groups', { groupName: 'Voice', name: 'Owner', language: 'en' })).data as Session
  const guest = (await send('POST', '/join', { inviteCode: (await stateOf(owner)).group.inviteCode, name: 'Guest', language: 'en' })).data as Session
  return { owner, guest }
}

const setKey = (session: Session, sarvamApiKey: unknown) => send('PUT', '/voice-settings', { sarvamApiKey }, session.token)
const speech = (session: Session, text = 'The appointment is confirmed.') =>
  send('POST', '/speech', { text, language: 'en', rate: 0.9 }, session.token)
const voiceDraft = (session: Session) => send('POST', '/messages', { text: '', language: 'en', audioBase64: wav() }, session.token)
const groupRow = (groupId: string) =>
  db.prepare('select sealed from group_voice_keys where group_id = ?').get(groupId) as { sealed: string } | undefined

describe('encryption key configuration', () => {
  it('stays disabled without GROUP_KEYS_ENCRYPTION_KEY and leaves the team key working', async () => {
    await restart({ sarvamApiKey: TEAM })
    const { owner, guest } = await groupWithGuest()
    expect((await setKey(owner, KEY_A)).status).toBe(503)
    expect((await stateOf(owner)).voiceSetup).toEqual({ canConfigure: false, groupKeyConfigured: false })
    expect((await stateOf(guest)).integrations.find((item) => item.id === 'sarvam')?.ready).toBe(true)
    expect((await speech(owner)).status).toBe(200)
    expect(usedKeys('/text-to-speech')).toEqual([TEAM])
  })

  it('parses only a 32-byte base64 key and never echoes the value in its error', () => {
    expect(groupKeysKeyFromEnv(undefined)).toBeUndefined()
    expect(groupKeysKeyFromEnv('  ')).toBeUndefined()
    expect(groupKeysKeyFromEnv(ENCRYPTION_KEY.toString('base64'))?.length).toBe(32)
    for (const bad of ['short', randomBytes(16).toString('base64'), `${ENCRYPTION_KEY.toString('base64')}!`]) {
      let message = ''
      try { groupKeysKeyFromEnv(bad) } catch (error) { message = (error as Error).message }
      expect(message).toMatch(/32 random bytes/)
      expect(message).not.toContain(bad)
    }
  })

  it('seals values so they open only for the same group and setting', () => {
    const box = createSecretBox(ENCRYPTION_KEY)
    const sealed = box.seal('group-1', 'sarvam_api_key', KEY_A)
    expect(sealed).not.toContain(KEY_A)
    expect(box.open('group-1', 'sarvam_api_key', sealed)).toBe(KEY_A)
    expect(box.open('group-2', 'sarvam_api_key', sealed)).toBeUndefined()
    expect(box.open('group-1', 'anthropic_api_key', sealed)).toBeUndefined()
    expect(createSecretBox(OTHER_ENCRYPTION_KEY).open('group-1', 'sarvam_api_key', sealed)).toBeUndefined()
    expect(box.open('group-1', 'sarvam_api_key', sealed.slice(0, -4) + 'AAAA')).toBeUndefined()
  })
})

describe('who may set a group key', () => {
  it('lets only the group admin set it; other members and anonymous callers are refused', async () => {
    const { owner, guest } = await groupWithGuest()
    expect((await send('PUT', '/voice-settings', { sarvamApiKey: KEY_A })).status).toBe(401)
    const refused = await setKey(guest, KEY_A)
    expect(refused.status).toBe(403)
    expect(JSON.stringify(refused.data)).not.toContain(KEY_A)
    expect((await stateOf(guest)).voiceSetup).toEqual({ canConfigure: false, groupKeyConfigured: false })
    expect((await stateOf(owner)).voiceSetup).toEqual({ canConfigure: true, groupKeyConfigured: false })
    expect(groupRow((await stateOf(owner)).group.id)).toBeUndefined()
  })

  it('refuses demo groups, whose admin identities are public', async () => {
    const { data } = await send('POST', '/demo', {})
    for (const session of data.sessions as Session[]) {
      expect((await setKey(session, KEY_A)).status).toBe(403)
      const state = await stateOf(session)
      expect(state.voiceSetup).toEqual({ canConfigure: false, groupKeyConfigured: false })
    }
    expect(groupRow((await stateOf(data.sessions[0] as Session)).group.id)).toBeUndefined()
  })

  it('rejects malformed keys without saving anything or echoing them', async () => {
    const { owner } = await groupWithGuest()
    for (const bad of [undefined, 42, 'short', 'has spaces inside', 'x'.repeat(600), { nested: KEY_A }]) {
      const result = await setKey(owner, bad)
      expect(result.status).toBe(400)
      expect(JSON.stringify(result.data)).not.toContain(KEY_A)
    }
    expect((await send('PUT', '/voice-settings', { notTheField: KEY_A }, owner.token)).status).toBe(400)
    expect((await stateOf(owner)).voiceSetup?.groupKeyConfigured).toBe(false)
  })

  it('rate-limits attempts per client', async () => {
    const statuses: number[] = []
    for (let attempt = 0; attempt < 11; attempt++) statuses.push((await send('PUT', '/voice-settings', { sarvamApiKey: KEY_A })).status)
    expect(statuses.slice(0, 10).every((status) => status === 401)).toBe(true)
    expect(statuses[10]).toBe(429)
  })
})

describe('using a group key', () => {
  it('sends a group admin key for speech and transcription, and never the team key for that group', async () => {
    const { owner, guest } = await groupWithGuest()
    const saved = await setKey(owner, KEY_A)
    expect(saved.status).toBe(200)
    expect(JSON.stringify(saved.data)).not.toContain(KEY_A)
    expect(saved.data).toEqual({ ok: true, voiceSetup: { canConfigure: true, groupKeyConfigured: true } })
    expect((await stateOf(guest)).voiceSetup).toEqual({ canConfigure: false, groupKeyConfigured: true })

    expect((await voiceDraft(guest)).status).toBe(200)
    expect((await speech(guest)).status).toBe(200)
    expect(usedKeys('/speech-to-text')).toEqual([KEY_A])
    expect(usedKeys('/text-to-speech')).toEqual([KEY_A])
    expect(usedKeys('/v1/chat/completions')).not.toContain(KEY_A)
  })

  it('does not send text intelligence requests using a speech key', async () => {
    const { owner } = await groupWithGuest()
    await setKey(owner, KEY_A)
    expect((await send('POST', '/messages', { text: 'Let us meet at six', language: 'en' }, owner.token)).status).toBe(200)
    expect(usedKeys('/v1/chat/completions')).toEqual([TEAM])
    expect(calls.map((call) => call.key)).not.toContain(KEY_A)
  })

  it('keeps the team key for a group without its own key, and never shares another group key with it', async () => {
    const first = await groupWithGuest()
    const second = await groupWithGuest()
    await setKey(first.owner, KEY_A)
    await setKey(second.owner, KEY_B)
    const third = await groupWithGuest()
    expect((await voiceDraft(third.owner)).status).toBe(200)
    expect((await speech(third.guest)).status).toBe(200)
    expect(usedKeys('/speech-to-text')).toEqual([TEAM])
    expect(usedKeys('/text-to-speech')).toEqual([TEAM])
    expect(calls.map((call) => call.key)).not.toContain(KEY_A)
    expect(calls.map((call) => call.key)).not.toContain(KEY_B)
    expect((await stateOf(third.owner)).integrations.find((item) => item.id === 'sarvam')?.ready).toBe(true)
  })

  it('isolates two groups that each set their own key', async () => {
    const first = await groupWithGuest()
    const second = await groupWithGuest()
    await setKey(first.owner, KEY_A)
    await setKey(second.owner, KEY_B)
    expect((await speech(first.owner)).status).toBe(200)
    expect((await speech(second.owner, 'A different line.')).status).toBe(200)
    expect(usedKeys('/text-to-speech')).toEqual([KEY_A, KEY_B])
    expect(calls.map((call) => call.key)).not.toContain(TEAM)
  })

  it('removes the group key when an empty key is saved, and reverts to the team key', async () => {
    const { owner } = await groupWithGuest()
    const groupId = (await stateOf(owner)).group.id
    await setKey(owner, KEY_A)
    expect(groupRow(groupId)).toBeDefined()
    const removed = await setKey(owner, '')
    expect(removed.data.voiceSetup).toEqual({ canConfigure: true, groupKeyConfigured: false })
    expect(groupRow(groupId)).toBeUndefined()
    expect((await speech(owner)).status).toBe(200)
    expect(usedKeys('/text-to-speech')).toEqual([TEAM])
  })

  it('stores only a sealed value, never the plaintext key', async () => {
    const { owner } = await groupWithGuest()
    await setKey(owner, KEY_A)
    const row = groupRow((await stateOf(owner)).group.id)
    expect(row?.sealed.startsWith('enc:v1:')).toBe(true)
    expect(row?.sealed).not.toContain(KEY_A)
    expect(JSON.stringify(db.prepare('select * from settings').all())).not.toContain(KEY_A)
  })
})

describe('failing or unusable group keys', () => {
  it('fails the call and never falls back to the team key when the group key is rejected', async () => {
    const { owner } = await groupWithGuest()
    await setKey(owner, KEY_A)
    revoked.add(KEY_A)
    const failed = await speech(owner)
    expect(failed.status).toBe(400)
    expect(JSON.stringify(failed.data)).not.toContain(KEY_A)
    const draft = await voiceDraft(owner)
    expect(draft.status).toBe(400)
    expect(draft.data.error).toMatch(/check or replace it in voice settings/)
    expect(usedKeys('/text-to-speech')).toEqual([KEY_A])
    expect(usedKeys('/speech-to-text')).toEqual([KEY_A])
    expect(calls.map((call) => call.key)).not.toContain(TEAM)
    expect((await stateOf(owner)).integrations.find((item) => item.id === 'sarvam')?.ready).toBe(true)
  })

  it('does not let a sealed key copied into another group open there, and that group does not fall back', async () => {
    const source = await groupWithGuest()
    const target = await groupWithGuest()
    await setKey(source.owner, KEY_A)
    const targetId = (await stateOf(target.owner)).group.id
    db.prepare('insert into group_voice_keys (group_id, sealed, updated_at) select ?, sealed, updated_at from group_voice_keys where group_id = ?')
      .run(targetId, (await stateOf(source.owner)).group.id)
    expect((await speech(target.owner, 'Copied row check.')).status).toBe(400)
    expect((await voiceDraft(target.owner)).status).toBe(400)
    expect(calls.map((call) => call.key)).not.toContain(KEY_A)
    expect(calls.map((call) => call.key)).not.toContain(TEAM)
  })

  it('fails closed when the server encryption key changes, instead of using the team key', async () => {
    const { owner } = await groupWithGuest()
    await setKey(owner, KEY_A)
    await restart({ groupKeysEncryptionKey: OTHER_ENCRYPTION_KEY, sarvamApiKey: TEAM })
    expect((await speech(owner)).status).toBe(400)
    expect(calls.map((call) => call.key)).not.toContain(KEY_A)
    expect(calls.map((call) => call.key)).not.toContain(TEAM)
  })
})

describe('speech cache scoping and reset', () => {
  it('reuses audio only within the same group and key, and regenerates after a key change or removal', async () => {
    const { owner, guest } = await groupWithGuest()
    await setKey(owner, KEY_A)
    expect((await speech(owner)).status).toBe(200)
    expect((await speech(guest)).status).toBe(200)
    expect(usedKeys('/text-to-speech')).toEqual([KEY_A])

    await setKey(owner, KEY_B)
    expect((await speech(owner)).status).toBe(200)
    expect(usedKeys('/text-to-speech')).toEqual([KEY_A, KEY_B])

    await setKey(owner, '')
    expect((await speech(owner)).status).toBe(200)
    expect(usedKeys('/text-to-speech')).toEqual([KEY_A, KEY_B, TEAM])
  })

  it('does not serve a group-key audio result to another group using the team key', async () => {
    const first = await groupWithGuest()
    const second = await groupWithGuest()
    await setKey(first.owner, KEY_A)
    expect((await speech(first.owner)).status).toBe(200)
    expect((await speech(second.owner)).status).toBe(200)
    expect(usedKeys('/text-to-speech')).toEqual([KEY_A, TEAM])
  })
})
