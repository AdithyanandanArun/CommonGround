import { createHmac } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DraftResult, GroupState, Session } from '../shared/api'
import { createApp } from './app'
import { openDatabase } from './db'

let dataDir: string
let clock: number
let context: Awaited<ReturnType<typeof createApp>>
let db: ReturnType<typeof openDatabase>
let requests: { url: string; body: any }[]
let fetchImpl: typeof fetch

const build = async () => {
  db = openDatabase(join(dataDir, 'test.db'))
  context = await createApp({
    db,
    dataDir,
    callDelayMs: 1000,
    now: () => new Date(clock),
    publicBaseUrl: 'https://example.test',
    fetchImpl: (url, init) => fetchImpl(url, init),
  })
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'common-ground-'))
  clock = Date.parse('2026-11-29T06:00:00Z')
  requests = []
  fetchImpl = async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(String(init?.body)) })
    throw new Error('offline')
  }
  await build()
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

async function demo() {
  const { data } = await send('POST', '/demo', {})
  const [daughter, son, uncle, grandmother] = data.sessions as Session[]
  return { daughter: daughter!, son: son!, uncle: uncle!, grandmother: grandmother! }
}

const stateOf = async (session: Session) =>
  (await send('GET', '/state', undefined, session.token)).data as GroupState

async function say(session: Session, text: string, changes: object = {}) {
  const { data } = await send(
    'POST',
    '/messages',
    { text, language: session.language },
    session.token,
  )
  const { message, suggestion } = data as DraftResult
  const { source: _source, ...body } = suggestion
  const result = await send(
    'POST',
    `/messages/${message.id}/confirm`,
    { ...body, ...changes },
    session.token,
  )
  return { ...result, suggestion }
}

async function cancelCar(session: Session) {
  const transport = (await stateOf(session)).decisions[1]!
  return say(session, 'The car is not available', {
    kind: 'change',
    targetDecisionId: transport.id,
  })
}

const advance = async (ms: number) => {
  clock += ms
  await context.service.tick()
}

describe('demo family', () => {
  it('starts with three agreed decisions and one a vote short', async () => {
    const { daughter } = await demo()
    const state = await stateOf(daughter)
    expect(state.decisions.map((decision) => decision.status)).toEqual([
      'agreed',
      'agreed',
      'agreed',
      'open',
    ])
    expect(state.decisions.every((decision) => decision.translations.ta !== undefined)).toBe(true)
  })

  it('reopens only transport and pickup when the son cancels', async () => {
    const { son, daughter } = await demo()
    const result = await cancelCar(son)
    expect(result.suggestion.source).toBe('manual')
    expect(result.status).toBe(200)
    const state = await stateOf(daughter)
    expect(state.decisions.map((decision) => decision.status)).toEqual([
      'agreed',
      'reopened',
      'reopened',
      'open',
    ])
    expect(state.decisions[0]!.versions).toHaveLength(1)
    expect(state.decisions[1]!.versions).toHaveLength(2)
  })

  it('replaces the reopened plan and calls again only after it is agreed', async () => {
    const { son, daughter, uncle, grandmother } = await demo()
    await cancelCar(son)
    const reopened = (await stateOf(daughter)).decisions[1]!
    const proposal = await say(daughter, 'A taxi instead', {
      kind: 'proposal',
      targetDecisionId: reopened.id,
      affectedMemberIds: [grandmother.memberId],
    })
    expect(proposal.status).toBe(200)
    let state = await stateOf(daughter)
    const transport = state.decisions[1]!
    expect(transport.versions.at(-1)!.text).toBe('A taxi instead')

    for (const session of [son, uncle]) {
      await send('POST', `/decisions/${transport.id}/vote`, { choice: 'agree' }, session.token)
    }
    state = await stateOf(daughter)
    expect(state.decisions[1]!.status).toBe('agreed')
    expect(state.decisions[2]!.status).toBe('reopened')
    const active = state.calls.filter(
      (call) => call.memberId === grandmother.memberId && call.status === 'queued',
    )
    expect(active.map((call) => call.decisionId)).not.toContain(state.decisions[2]!.id)
    expect(active.map((call) => call.decisionId)).toContain(transport.id)
  })
})

describe('calls', () => {
  it('acknowledges only after identity is confirmed', async () => {
    const { daughter, grandmother } = await demo()
    await advance(2000)
    let state = await stateOf(daughter)
    const call = state.calls.find((entry) => entry.status === 'ringing')!
    expect(state.calls.filter((entry) => entry.status === 'ringing')).toHaveLength(1)
    await send('POST', `/calls/${call.id}/answer`, {}, daughter.token)
    state = await stateOf(daughter)
    const prompt = state.calls.find((entry) => entry.id === call.id)!.prompt
    const decision = state.decisions.find((entry) => entry.id === call.decisionId)!
    expect(prompt).not.toContain(decision.translations.ml ?? decision.versions[0]!.text)

    await send('POST', `/calls/${call.id}/digit`, { digit: '1' }, daughter.token)
    await send('POST', `/calls/${call.id}/digit`, { digit: '1' }, daughter.token)
    state = await stateOf(daughter)
    const after = state.decisions.find((entry) => entry.id === call.decisionId)!
    expect(after.versions[0]!.acknowledgements).toMatchObject([
      { memberId: grandmother.memberId, source: 'call' },
    ])
    expect(after.versions[0]!.votes).toHaveLength(3)
    const again = await send('POST', `/calls/${call.id}/digit`, { digit: '2' }, daughter.token)
    expect(again.status).toBe(409)
  })

  it('reopens the decision when the affected member objects by phone', async () => {
    const { daughter } = await demo()
    await advance(2000)
    const call = (await stateOf(daughter)).calls.find((entry) => entry.status === 'ringing')!
    await send('POST', `/calls/${call.id}/answer`, {}, daughter.token)
    await send('POST', `/calls/${call.id}/digit`, { digit: '1' }, daughter.token)
    await send('POST', `/calls/${call.id}/digit`, { digit: '2' }, daughter.token)
    const state = await stateOf(daughter)
    expect(state.decisions.find((entry) => entry.id === call.decisionId)!.status).toBe('reopened')
    expect(state.calls.find((entry) => entry.id === call.id)!.status).toBe('objected')
  })

  it('retries unanswered calls and then falls back to a notification', async () => {
    const { daughter, grandmother } = await demo()
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await advance(5 * 60 * 1000)
      const ringing = (await stateOf(daughter)).calls.find((entry) => entry.status === 'ringing')!
      expect(ringing.attempt).toBeGreaterThanOrEqual(1)
      await send('POST', `/calls/${ringing.id}/decline`, {}, daughter.token)
    }
    for (let round = 0; round < 9; round += 1) {
      await advance(5 * 60 * 1000)
      const ringing = (await stateOf(daughter)).calls.find((entry) => entry.status === 'ringing')
      if (ringing) await send('POST', `/calls/${ringing.id}/decline`, {}, daughter.token)
    }
    const state = await stateOf(grandmother)
    expect(Math.max(...state.calls.map((entry) => entry.attempt))).toBe(3)
    expect(state.notifications.some((entry) => entry.kind === 'call_failed')).toBe(true)
  })

  it('cancels a ringing call when its decision reopens', async () => {
    const { daughter, son } = await demo()
    await advance(2000)
    const call = (await stateOf(daughter)).calls.find((entry) => entry.status === 'ringing')!
    await say(son, 'Plans changed', { kind: 'change', targetDecisionId: call.decisionId })
    const after = (await stateOf(daughter)).calls.find((entry) => entry.id === call.id)!
    expect(after.status).toBe('cancelled')
  })
})

describe('call safety', () => {
  it('ignores an answer for a decision that changed during the call', async () => {
    const { daughter, son } = await demo()
    await advance(2000)
    const call = (await stateOf(daughter)).calls.find((entry) => entry.status === 'ringing')!
    await send('POST', `/calls/${call.id}/answer`, {}, daughter.token)
    await send('POST', `/calls/${call.id}/digit`, { digit: '1' }, daughter.token)
    await say(son, 'Plans changed', { kind: 'change', targetDecisionId: call.decisionId })
    await send('POST', `/calls/${call.id}/digit`, { digit: '1' }, daughter.token)
    const state = await stateOf(daughter)
    const decision = state.decisions.find((entry) => entry.id === call.decisionId)!
    expect(state.calls.find((entry) => entry.id === call.id)!.status).toBe('cancelled')
    expect(decision.versions.flatMap((version) => version.acknowledgements)).toEqual([])
  })

  it('lets only the recipient or the admin use the simulated phone in a real group', async () => {
    const admin = (
      await send('POST', '/groups', {
        groupName: 'Trip',
        name: 'Asha',
        language: 'ta',
        phone: '+910000000001',
        callOptIn: true,
      })
    ).data as Session
    const { inviteCode } = (await stateOf(admin)).group
    const guest = (await send('POST', '/join', { inviteCode, name: 'Ben', language: 'en' }))
      .data as Session
    await say(guest, "Let's meet on Friday.", {
      kind: 'proposal',
      affectedMemberIds: [admin.memberId],
    })
    const [decision] = (await stateOf(admin)).decisions
    await send('POST', `/decisions/${decision!.id}/vote`, { choice: 'agree' }, admin.token)
    await advance(2000)
    const call = (await stateOf(admin)).calls.find((entry) => entry.status === 'ringing')!
    expect((await send('POST', `/calls/${call.id}/answer`, {}, guest.token)).status).toBe(403)
    expect((await send('POST', `/calls/${call.id}/answer`, {}, admin.token)).status).toBe(200)
  })
})

describe('access', () => {
  it('rejects missing and unknown tokens', async () => {
    expect((await send('GET', '/state')).status).toBe(401)
    expect((await send('GET', '/state', undefined, 'nope')).status).toBe(401)
  })

  it('keeps groups apart', async () => {
    const first = await demo()
    const second = await demo()
    const decision = (await stateOf(first.daughter)).decisions[3]!
    const vote = await send(
      'POST',
      `/decisions/${decision.id}/vote`,
      { choice: 'agree' },
      second.son.token,
    )
    expect(vote.status).toBe(404)
  })

  it('hides phone numbers and keys from other members', async () => {
    const { daughter, son } = await demo()
    await send('PUT', '/settings', { openrouter_api_key: 'secret-value' }, daughter.token)
    const denied = await send('PUT', '/settings', { openrouter_api_key: 'x' }, son.token)
    expect(denied.status).toBe(403)
    const state = JSON.stringify(await stateOf(daughter)) + JSON.stringify(await stateOf(son))
    expect(state).not.toContain('secret-value')
    expect(state).not.toContain('+910000000000')
    expect((await stateOf(son)).integrations.find((entry) => entry.id === 'openrouter')!.ready).toBe(true)
  })

  it('keeps drafts private until confirmed', async () => {
    const { son, daughter } = await demo()
    const before = (await stateOf(daughter)).messages.length
    await send('POST', '/messages', { text: 'Not sent yet', language: 'en' }, son.token)
    expect((await stateOf(daughter)).messages).toHaveLength(before)
  })

  it('rejects votes on an outdated version', async () => {
    const { uncle, son } = await demo()
    const transport = (await stateOf(uncle)).decisions[1]!
    await cancelCar(son)
    const vote = await send(
      'POST',
      `/decisions/${transport.id}/vote`,
      { choice: 'agree', version: 1 },
      uncle.token,
    )
    expect(vote.status).toBe(409)
  })
})

describe('groups and recordings', () => {
  it('creates a group, joins by invite and reaches a majority', async () => {
    const admin = (
      await send('POST', '/groups', { groupName: 'Trip', name: 'Asha', language: 'ta' })
    ).data as Session
    const { inviteCode } = (await stateOf(admin)).group
    const guest = (await send('POST', '/join', { inviteCode, name: 'Ben', language: 'en' }))
      .data as Session
    await say(guest, "Let's meet on Friday.", { kind: 'proposal', affectedMemberIds: [] })
    let [decision] = (await stateOf(admin)).decisions
    expect(decision!.status).toBe('open')
    await send('POST', `/decisions/${decision!.id}/vote`, { choice: 'agree' }, admin.token)
    ;[decision] = (await stateOf(admin)).decisions
    expect(decision!.status).toBe('agreed')
  })

  it('stores the original recording and serves it only inside the group', async () => {
    const { son, daughter } = await demo()
    const outsider = await demo()
    const audio = Buffer.alloc(100)
    audio.write('RIFF', 0, 'latin1')
    audio.write('WAVE', 8, 'latin1')
    const { data } = await send(
      'POST',
      '/messages',
      { text: 'Hello', language: 'en', audioBase64: audio.toString('base64') },
      son.token,
    )
    await send(
      'POST',
      `/messages/${data.message.id}/confirm`,
      { kind: 'chat', text: 'Hello', affectedMemberIds: [], dependsOn: [] },
      son.token,
    )
    const url = `/api/messages/${data.message.id}/audio`
    const read = (token: string) => context.app.inject({ method: 'GET', url: `${url}?token=${token}` })
    expect((await read(daughter.token)).rawPayload.equals(audio)).toBe(true)
    expect((await read(outsider.son.token)).statusCode).toBe(404)
  })

  it('keeps everything after a restart', async () => {
    const { daughter } = await demo()
    const before = (await stateOf(daughter)).decisions
    await context.app.close()
    db.close()
    await build()
    expect((await stateOf(daughter)).decisions).toEqual(before)
  })
})

describe('voice, speech and translation', () => {
  const wav = Buffer.alloc(100)
  wav.write('RIFF', 0, 'latin1')
  wav.write('WAVE', 8, 'latin1')
  const recording = wav.toString('base64')
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30))

  const respondWith = (handlers: Record<string, (body: any) => unknown>) => {
    fetchImpl = async (url, init) => {
      const body = JSON.parse(String(init?.body))
      requests.push({ url: String(url), body })
      const host = Object.keys(handlers).find((key) => String(url).includes(key))
      if (!host) throw new Error('offline')
      return new Response(JSON.stringify(handlers[host]!(body)))
    }
  }

  const translated = (body: any) => {
    const targets = body.response_format.json_schema.schema.required as string[]
    const content = Object.fromEntries(targets.map((target) => [target, `${target} text`]))
    return {
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }],
    }
  }

  it('turns a recording into a message with Wispr', async () => {
    const { daughter, son } = await demo()
    await send('PUT', '/settings', { wispr_api_key: 'key' }, daughter.token)
    respondWith({ wisprflow: () => ({ text: 'Spoken words' }) })
    const { status, data } = await send(
      'POST',
      '/messages',
      { language: 'en', audioBase64: recording },
      son.token,
    )
    expect(status).toBe(200)
    expect(data.message).toMatchObject({ text: 'Spoken words', hasAudio: true })
    expect(requests[0]!.body.context.dictionary_context).toContain('Ammini')
  })

  it('explains a missing Wispr key and keeps nothing after a failure', async () => {
    const { daughter, son } = await demo()
    const body = { language: 'en', audioBase64: recording }
    const missing = await send('POST', '/messages', body, son.token)
    expect(missing).toMatchObject({ status: 409, data: { error: 'Wispr key not set' } })
    await send('PUT', '/settings', { wispr_api_key: 'key' }, daughter.token)
    expect((await send('POST', '/messages', body, son.token)).status).toBe(400)
    expect((await stateOf(son)).messages.filter((item) => item.status === 'draft')).toEqual([])
  })

  it('speaks with Sarvam once and reuses the audio', async () => {
    const { daughter, son } = await demo()
    const body = { text: 'Hello', language: 'ml' }
    expect((await send('POST', '/speech', body, son.token)).status).toBe(409)
    await send('PUT', '/settings', { sarvam_api_key: 'key' }, daughter.token)
    respondWith({ sarvam: () => ({ audios: [recording] }) })
    const speak = () =>
      context.app.inject({
        method: 'POST',
        url: '/api/speech',
        headers: { authorization: `Bearer ${son.token}` },
        payload: body,
      })
    expect((await speak()).rawPayload.equals(wav)).toBe(true)
    expect((await speak()).headers['content-type']).toBe('audio/wav')
    expect(requests.filter((item) => item.url.includes('sarvam'))).toHaveLength(1)
    const denied = await context.app.inject({ method: 'POST', url: '/api/speech', payload: body })
    expect(denied.statusCode).toBe(401)
  })

  it('translates new messages and earlier ones after a key is added', async () => {
    const { daughter, son } = await demo()
    await say(son, 'Before the key', { kind: 'chat' })
    respondWith({ openrouter: translated })
    await send('PUT', '/settings', { openrouter_api_key: 'key' }, daughter.token)
    await settle()
    const message = (await stateOf(daughter)).messages.at(-1)!
    expect(message.translations).toEqual({ ml: 'ml text', hi: 'hi text', ta: 'ta text' })
  })

  it('does not share translations between groups', async () => {
    const first = await demo()
    const second = await demo()
    await say(first.son, 'Same words', { kind: 'chat' })
    await say(second.son, 'Same words', { kind: 'chat' })
    respondWith({ openrouter: translated })
    await send('PUT', '/settings', { openrouter_api_key: 'key' }, first.daughter.token)
    await settle()
    expect((await stateOf(first.son)).messages.at(-1)!.translations.hi).toBe('hi text')
    expect((await stateOf(second.son)).messages.at(-1)!.translations).toEqual({})
  })

  async function phoneGroup(keys: object) {
    const admin = (
      await send('POST', '/groups', {
        groupName: 'Trip',
        name: 'Asha',
        language: 'ml',
        phone: '+919000000000',
        callOptIn: true,
      })
    ).data as Session
    await send(
      'PUT',
      '/settings',
      { vobiz_auth_id: 'id', vobiz_auth_token: 'token', vobiz_from_number: '+911800000000', ...keys },
      admin.token,
    )
    await say(admin, 'Meet on Friday', {
      kind: 'proposal',
      affectedMemberIds: [admin.memberId],
    })
    return admin
  }

  it('calls in Malayalam with Sarvam recordings', async () => {
    const admin = await phoneGroup({ sarvam_api_key: 'key' })
    respondWith({
      sarvam: () => ({ audios: [recording] }),
      vobiz: () => ({ request_uuid: 'call' }),
    })
    await advance(20000)
    const call = (await stateOf(admin)).calls[0]!
    expect(call).toMatchObject({ provider: 'vobiz', status: 'ringing' })
    expect(requests.filter((item) => item.url.includes('sarvam'))).toHaveLength(2)

    const url = `https://example.test/api/vobiz/${call.id}/answer`
    const signature = createHmac('sha1', 'token').update(url).digest('base64')
    const answer = await context.app.inject({
      method: 'POST',
      url: `/api/vobiz/${call.id}/answer`,
      headers: { 'x-vobiz-signature': signature },
    })
    const path = answer.body.match(/<Play>https:\/\/example\.test([^<]+)<\/Play>/)?.[1]
    expect(answer.body).not.toContain('Friday')
    const audio = await context.app.inject({ method: 'GET', url: path! })
    expect(audio.rawPayload.equals(wav)).toBe(true)
    const unsigned = await context.app.inject({
      method: 'POST',
      url: `/api/vobiz/${call.id}/answer`,
    })
    expect(unsigned.statusCode).toBe(403)
  })

  it('does not place a Malayalam call that could not be spoken', async () => {
    const admin = await phoneGroup({})
    await advance(20000)
    expect((await stateOf(admin)).calls[0]!.status).toBe('failed')
    expect(requests).toEqual([])
  })

  it('refuses unsafe call audio paths', async () => {
    const url = '/api/call-audio/..%2F..%2Faudio/x.wav'
    expect((await context.app.inject({ method: 'GET', url })).statusCode).toBe(404)
  })
})
