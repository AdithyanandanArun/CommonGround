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

const build = async () => {
  db = openDatabase(join(dataDir, 'test.db'))
  context = await createApp({ db, dataDir, callDelayMs: 1000, now: () => new Date(clock) })
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'common-ground-'))
  clock = Date.parse('2026-11-29T06:00:00Z')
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
    const result = await say(son, "I can't bring the car.")
    expect(result.suggestion.kind).toBe('change')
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
    await say(son, "I can't bring the car.")
    const proposal = await say(daughter, "Let's book a taxi for Monday.", { kind: 'proposal' })
    expect(proposal.status).toBe(200)
    let state = await stateOf(daughter)
    const transport = state.decisions[1]!
    expect(proposal.suggestion.targetDecisionId).toBe(transport.id)
    expect(transport.versions.at(-1)!.text).toBe("Let's book a taxi for Monday.")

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
    await send('PUT', '/settings', { anthropic_api_key: 'secret-value' }, daughter.token)
    const denied = await send('PUT', '/settings', { anthropic_api_key: 'x' }, son.token)
    expect(denied.status).toBe(403)
    const state = JSON.stringify(await stateOf(daughter)) + JSON.stringify(await stateOf(son))
    expect(state).not.toContain('secret-value')
    expect(state).not.toContain('+910000000000')
    expect((await stateOf(son)).integrations.find((entry) => entry.id === 'llm')!.ready).toBe(true)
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
    await say(son, "I can't bring the car.")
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
