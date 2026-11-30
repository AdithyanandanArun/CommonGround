import { createHmac } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DraftResult, GroupState, Session } from '../shared/api'
import { parseCommand, respond } from '../web/lib/voiceConsole'
import { encodeWav } from '../web/voice/wav'
import { createApp } from './app'
import { openDatabase } from './db'

let dataDir: string
let clock: number
let context: Awaited<ReturnType<typeof createApp>>
let db: ReturnType<typeof openDatabase>
let requests: { url: string; body: any }[]
let fetchImpl: typeof fetch

const build = async (speechOptions: { sarvamApiKey?: string; sarvamFetch?: typeof fetch } = {}) => {
  db = openDatabase(join(dataDir, 'test.db'))
  context = await createApp({
    db,
    dataDir,
    callDelayMs: 1000,
    now: () => new Date(clock),
    publicBaseUrl: 'https://example.test',
    fetchImpl: (url, init) => fetchImpl(url, init),
    ...speechOptions,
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
    expect(result.suggestion.source).toBe('rules')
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

describe('profile-based groups', () => {
  it('shows shared profiles without phone numbers and adds the new group to each selected person', async () => {
    const { daughter, son, uncle, grandmother } = await demo()
    const contacts = await send('GET', '/profiles', undefined, son.token)
    expect(contacts.status).toBe(200)
    expect(contacts.data.profiles).toHaveLength(3)
    expect(contacts.data.profiles.some((profile: object) => 'phone' in profile)).toBe(false)
    const selected = contacts.data.profiles.find((profile: { name: string }) => profile.name === daughter.name)
    const created = await send('POST', '/groups/from-profiles', { groupName: 'Monday planning', profileIds: [selected.id, selected.id] }, son.token)
    expect(created.status).toBe(200)
    const group = created.data as Session
    const state = await stateOf(group)
    expect(state.members.map((member) => member.name).sort()).toEqual([daughter.name, son.name].sort())
    expect(state.members.every((member) => !member.callOpptIn)).toBe(true)
    const recipient = await send('GET', '/my-groups', undefined, daughter.token)
    const membership = recipient.data.sessions.find((item: Session) => item.groupId === group.groupId) as Session
    expect(membership).toBeDefined()
    expect(membership.profileId).toBe(daughter.profileId)
    expect((await stateOf(membership)).me.name).toBe(daughter.name)
    for (const person of [uncle, grandmother]) {
      const result = await send('GET', '/my-groups', undefined, person.token)
      expect(result.data.sessions.some((item: Session) => item.groupId === group.groupId)).toBe(false)
    }
  })

  it('requires authentication and refuses unrelated or empty profile selections', async () => {
    const first = await demo()
    const other = await demo()
    expect((await send('GET', '/profiles')).status).toBe(401)
    expect((await send('GET', '/my-groups')).status).toBe(401)
    expect((await send('POST', '/groups/from-profiles', { groupName: 'Invalid', profileIds: [] }, first.son.token)).status).toBe(400)
    expect((await send('POST', '/groups/from-profiles', { groupName: 'Invalid', profileIds: [other.daughter.profileId] }, first.son.token)).status).toBe(403)
  })

  it('joins with the existing profile and avoids duplicate memberships', async () => {
    const { son } = await demo()
    const owner = (await send('POST', '/groups', { groupName: 'New group', name: 'Asha', language: 'en' })).data as Session
    const inviteCode = (await stateOf(owner)).group.inviteCode
    const first = await send('POST', '/join-with-profile', { inviteCode }, son.token)
    const second = await send('POST', '/join-with-profile', { inviteCode }, son.token)
    expect(first.status).toBe(200)
    expect(second.data.memberId).toBe(first.data.memberId)
    expect(first.data.profileId).toBe(son.profileId)
    expect((await stateOf(owner)).members).toHaveLength(2)
  })
})


describe('team-managed Sarvam speech', () => {
  const audio = () => Buffer.from(encodeWav(new Float32Array(1600), 16000)).toString('base64')
  async function enable(fetchImpl: typeof fetch) {
    await context.app.close()
    db.close()
    await build({ sarvamApiKey: 'team-secret-never-return', sarvamFetch: fetchImpl })
  }

  it('transcribes a recording to a private draft before confirmation changes the plan', async () => {
    await enable(async () => new Response(JSON.stringify({ transcript: "I can't bring the car." })))
    const { son } = await demo()
    const before = await stateOf(son)
    expect(before.integrations.find((item) => item.id === 'sarvam')?.ready).toBe(true)
    expect(JSON.stringify(before)).not.toContain('team-secret-never-return')
    const draft = await send('POST', '/messages', { text: '', language: 'en', audioBase64: audio() }, son.token)
    expect(draft.status).toBe(200)
    expect(draft.data.message.text).toBe("I can't bring the car.")
    expect(draft.data.message.hasAudio).toBe(true)
    expect((await stateOf(son)).decisions.map((item) => item.status)).toEqual(before.decisions.map((item) => item.status))
    const { source: _source, ...confirmation } = draft.data.suggestion
    expect((await send('POST', `/messages/${draft.data.message.id}/confirm`, confirmation, son.token)).status).toBe(200)
    expect((await stateOf(son)).decisions.filter((item) => item.status === 'reopened')).toHaveLength(2)
  })

  it('requires membership, validates requests before provider calls, and caches speech per group', async () => {
    let calls = 0
    await enable(async () => { calls++; return new Response(JSON.stringify({ audios: [audio()] })) })
    const { son, daughter } = await demo()
    const request = { text: 'The appointment is confirmed.', language: 'en', rate: .9 }
    expect((await send('POST', '/speech', request)).status).toBe(401)
    expect((await send('POST', '/speech', { ...request, rate: 99 }, son.token)).status).toBe(400)
    expect((await send('POST', '/speech', { ...request, language: 'invalid' }, son.token)).status).toBe(400)
    expect(calls).toBe(0)
    const result = await send('POST', '/speech', request, son.token)
    expect(result.status).toBe(200)
    expect(result.data.audios).toEqual([audio()])
    expect((await send('POST', '/speech', request, daughter.token)).status).toBe(200)
    expect(calls).toBe(1)
    const other = await demo()
    expect((await send('POST', '/speech', request, other.son.token)).status).toBe(200)
    expect(calls).toBe(2)
    clock += 60 * 60 * 1000 + 1
    expect((await send('POST', '/speech', request, son.token)).status).toBe(200)
    expect(calls).toBe(3)
  })

  it('does not store a failed transcription and lets users retry without exposing provider errors', async () => {
    let failing = true
    await enable(async () => failing ? new Response('private details team-secret-never-return', { status: 403 }) : new Response('{"transcript":"I agree."}'))
    const { son } = await demo()
    const request = { text: '', language: 'en', audioBase64: audio() }
    const before = (await stateOf(son)).messages.length
    const failed = await send('POST', '/messages', request, son.token)
    expect(failed.status).toBe(400)
    expect(JSON.stringify(failed.data)).not.toMatch(/private details|team-secret-never-return/)
    expect((await stateOf(son)).messages).toHaveLength(before)
    failing = false
    expect((await send('POST', '/messages', request, son.token)).status).toBe(200)
  })

  it('does not call transcription for typed messages and still starts without a speech key', async () => {
    const { son } = await demo()
    expect((await stateOf(son)).integrations.find((item) => item.id === 'sarvam')?.ready).toBe(false)
    expect((await send('POST', '/speech', { text: 'Hello', language: 'en' }, son.token)).status).toBe(400)
    expect((await send('POST', '/messages', { text: 'Hello', language: 'en' }, son.token)).status).toBe(200)
  })
})

describe('stateless transcription', () => {
  const audio = (samples = 1600) => Buffer.from(encodeWav(new Float32Array(samples), 16000)).toString('base64')
  const transcript = (text: string) => async () => new Response(JSON.stringify({ transcript: text }))
  const body = (overrides: object = {}) => ({ language: 'en', audioBase64: audio(), ...overrides })
  async function enable(fetchImpl?: typeof fetch) {
    await context.app.close()
    db.close()
    await build({ sarvamApiKey: 'team-secret-never-return', sarvamFetch: fetchImpl })
  }

  it('returns text and leaves state, messages, decisions and audio files untouched', async () => {
    await enable(transcript("I can't bring the car."))
    const { son } = await demo()
    const before = await stateOf(son)
    const result = await send('POST', '/transcriptions', body(), son.token)
    expect(result.status).toBe(200)
    expect(result.data).toEqual({ text: "I can't bring the car." })
    expect(await stateOf(son)).toEqual(before)
    expect(await readdir(join(dataDir, 'audio')).catch(() => [])).toEqual([])
  })

  it('does not confirm or acknowledge plans when the spoken words are commands', async () => {
    await enable(transcript('confirm'))
    const { son } = await demo()
    const before = await stateOf(son)
    expect((await send('POST', '/transcriptions', body(), son.token)).data).toEqual({ text: 'confirm' })
    await enable(transcript('I agree.'))
    expect((await send('POST', '/transcriptions', body(), son.token)).data).toEqual({ text: 'I agree.' })
    expect(await stateOf(son)).toEqual(before)
  })

  it('only acknowledges the spoken target after a separate confirm, bound to its version', async () => {
    await enable(transcript('Confirm.'))
    const { son } = await demo()
    const before = await stateOf(son)
    const { pending } = respond({ command: 'attention', state: before })
    expect(pending).toBeDefined()
    const heard = (await send('POST', '/transcriptions', body(), son.token)).data as { text: string }
    expect(await stateOf(son)).toEqual(before)

    const target = respond({ command: parseCommand(heard.text), state: before, pending, expected: pending }).acknowledge!
    const url = `/decisions/${target.decisionId}/acknowledge`
    expect((await send('POST', url, { version: target.version + 1 }, son.token)).status).toBe(409)
    expect(await stateOf(son)).toEqual(before)
    expect((await send('POST', url, { version: target.version }, son.token)).status).toBe(200)
    const after = await stateOf(son)
    const changed = after.decisions.filter((decision, index) => JSON.stringify(decision) !== JSON.stringify(before.decisions[index]))
    expect(changed.map((decision) => decision.id)).toEqual([target.decisionId])
    expect(changed[0]!.unacknowledged).not.toContain(son.memberId)
    expect(after.messages).toEqual(before.messages)
    expect(respond({ command: 'confirm', state: after, pending, expected: pending }).acknowledge).toBeUndefined()
  })

  it('refuses a confirm when the plan changes after the target was announced', async () => {
    const { son, daughter } = await demo()
    const announced = await stateOf(daughter)
    const car = announced.decisions[1]!
    await say(son, "I can't bring the car.")
    const url = `/decisions/${car.id}/acknowledge`
    const result = await send('POST', url, { version: car.versions.at(-1)!.number }, daughter.token)
    expect(result.status).toBe(409)
    expect((await stateOf(daughter)).decisions[1]!.versions.flatMap((version) => version.acknowledgements)).toEqual([])
  })

  it('requires authentication before calling the provider', async () => {
    let calls = 0
    await enable(async () => { calls++; return new Response(JSON.stringify({ transcript: 'Hi' })) })
    expect((await send('POST', '/transcriptions', body())).status).toBe(401)
    expect(calls).toBe(0)
  })

  it('rejects missing, invalid, oversized and unknown-language requests before the provider', async () => {
    let calls = 0
    await enable(async () => { calls++; return new Response(JSON.stringify({ transcript: 'Hi' })) })
    const { son } = await demo()
    const oversized = audio(530_000)
    expect(Buffer.from(oversized, 'base64').length).toBeGreaterThan(1024 * 1024)
    const cases = [
      { language: 'en' },
      { language: 'en', audioBase64: Buffer.from('not a wav file at all, really not').toString('base64') },
      body({ audioBase64: oversized }),
      body({ language: 'invalid' }),
    ]
    for (const payload of cases) {
      expect((await send('POST', '/transcriptions', payload, son.token)).status).toBe(400)
    }
    expect(calls).toBe(0)
  })

  it('explains that transcription is unavailable without a provider while typed drafts still work', async () => {
    const { son } = await demo()
    const result = await send('POST', '/transcriptions', body(), son.token)
    expect(result.status).toBe(400)
    expect(result.data.error).toBe('Voice transcription is not set up. Type your command instead.')
    expect((await send('POST', '/messages', { text: 'Hello', language: 'en' }, son.token)).status).toBe(200)
  })

  it('maps provider failures to a 400 without leaking the key or provider details', async () => {
    await enable(async () => new Response('private details team-secret-never-return', { status: 403 }))
    const { son } = await demo()
    const result = await send('POST', '/transcriptions', body(), son.token)
    expect(result.status).toBe(400)
    expect(JSON.stringify(result.data)).not.toMatch(/private details|team-secret-never-return/)
  })

  it('reports silence as a clear error', async () => {
    await enable(transcript('   '))
    const { son } = await demo()
    const result = await send('POST', '/transcriptions', body(), son.token)
    expect(result.status).toBe(400)
    expect(result.data.error).toMatch(/^No speech was detected/)
  })

  it('falls back to Wispr when no Sarvam key is configured', async () => {
    await context.app.close()
    db.close()
    await build()
    const owner = (await send('POST', '/groups', { groupName: 'Family', name: 'Asha', language: 'en' })).data as Session
    expect((await send('PUT', '/settings', { wispr_api_key: 'wispr-team-secret' }, owner.token)).status).toBe(200)
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ text: ' Wispr heard this ' })))
    fetchImpl = fetchMock as unknown as typeof fetch
    const result = await send('POST', '/transcriptions', body(), owner.token)
    expect(result.status).toBe(200)
    expect(result.data).toEqual({ text: 'Wispr heard this' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(result.data)).not.toContain('wispr-team-secret')
  })

  it('rate limits transcription requests per minute', async () => {
    await enable(transcript('Hello'))
    const { son } = await demo()
    for (let i = 0; i < 20; i++) {
      expect((await send('POST', '/transcriptions', body(), son.token)).status).toBe(200)
    }
    expect((await send('POST', '/transcriptions', body(), son.token)).status).toBe(429)
  })
})

describe('English prototype preferences', () => {
  it('creates every demo member with English input and playback preferences', async () => {
    const { daughter } = await demo()
    const group = await stateOf(daughter)
    expect(group.members.every((member) => member.language === 'en')).toBe(true)
    expect(group.messages.every((message) => message.language === 'en')).toBe(true)
  })

  it('migrates existing member preferences without changing original message content', async () => {
    const { daughter } = await demo()
    const group = await stateOf(daughter)
    const original = group.messages[0]!
    db.exec("update members set language = 'ml'")
    db.prepare('update messages set language = ?, text = ? where id = ?').run('ml', 'പഴയ സന്ദേശം', original.id)
    db.prepare('delete from schema_migrations where id = ?').run('english_member_preferences_v1')
    await context.app.close()
    db.close()
    await build()
    const migrated = await stateOf(daughter)
    expect(migrated.members.every((member) => member.language === 'en')).toBe(true)
    expect(migrated.messages.find((message) => message.id === original.id)?.text).toBe('പഴയ സന്ദേശം')
    expect(migrated.messages.find((message) => message.id === original.id)?.language).toBe('ml')
  })
})

describe('profile continuity through the group forms', () => {
  it('creates a new group under the signed-in profile instead of making a second identity', async () => {
    const { son } = await demo()
    const result = await send('POST', '/groups', { groupName: 'Weekend responsibilities', name: 'Ignored identity', language: 'ml' }, son.token)
    expect(result.status).toBe(200)
    const created = result.data as Session
    expect(created.profileId).toBe(son.profileId)
    expect(created.name).toBe(son.name)
    expect(created.language).toBe('en')
    expect((await stateOf(created)).members).toHaveLength(1)
    expect((await stateOf(created)).me.isAdmin).toBe(true)
    expect((await stateOf(created)).me.callOpptIn).toBe(false)
    const memberships = (await send('GET', '/my-groups', undefined, son.token)).data.sessions as Session[]
    expect(memberships.some((session) => session.groupId === created.groupId)).toBe(true)
  })

  it('rejects invalid credentials rather than silently creating an anonymous group', async () => {
    expect((await send('POST', '/groups', { groupName: 'Invalid', name: 'Guest', language: 'en' }, 'invalid-token')).status).toBe(401)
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

  it('speaks with a group Sarvam key once and reuses the audio', async () => {
    const { daughter, son } = await demo()
    const body = { text: 'Hello', language: 'ml' }
    expect((await send('POST', '/speech', body, son.token)).status).toBe(400)
    await send('PUT', '/settings', { sarvam_api_key: 'key' }, daughter.token)
    respondWith({ sarvam: () => ({ audios: [recording] }) })
    const first = await send('POST', '/speech', body, son.token)
    expect(first).toMatchObject({ status: 200, data: { audios: [recording] } })
    expect((await send('POST', '/speech', body, son.token)).data).toEqual(first.data)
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
