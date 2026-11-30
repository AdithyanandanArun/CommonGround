import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DraftResult, GroupState, Session } from '../shared/api'
import { encodeWav } from '../web/voice/wav'
import { createApp } from './app'
import { openDatabase } from './db'

let dataDir: string
let clock: number
let context: Awaited<ReturnType<typeof createApp>>
let db: ReturnType<typeof openDatabase>

const build = async (speechOptions: { sarvamApiKey?: string; sarvamFetch?: typeof fetch } = {}) => {
  db = openDatabase(join(dataDir, 'test.db'))
  context = await createApp({ db, dataDir, callDelayMs: 1000, now: () => new Date(clock), ...speechOptions })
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

describe('local accounts', () => {
  const credentials = { name: 'Local tester', email: 'tester@example.com', password: 'testing-password' }
  it('registers, restores memberships after login and revokes logged-out account sessions', async () => {
    const registered = await send('POST', '/auth/register', credentials)
    expect(registered.status).toBe(200)
    const account = registered.data
    const created = await send('POST', '/account/groups', { groupName: 'Account group' }, account.token)
    expect(created.status).toBe(200)
    expect(created.data.profileId).toBe(account.account.id)
    const loggedIn = await send('POST', '/auth/login', { ...credentials, email: 'TESTER@example.com' })
    expect(loggedIn.data.sessions).toHaveLength(1)
    expect(loggedIn.data.sessions[0].groupId).toBe(created.data.groupId)
    expect((await send('GET', '/auth/me', undefined, loggedIn.data.token)).data.account.email).toBe(credentials.email)
    await send('POST', '/auth/logout', {}, loggedIn.data.token)
    expect((await send('GET', '/auth/me', undefined, loggedIn.data.token)).status).toBe(401)
    const row = db.prepare('select password_hash from accounts').get()!
    expect(row.password_hash).not.toContain(credentials.password)
  })
  it('rejects invalid credentials, duplicate accounts and unauthenticated group creation', async () => {
    expect((await send('POST', '/auth/register', { ...credentials, password: 'short' })).status).toBe(400)
    await send('POST', '/auth/register', credentials)
    expect((await send('POST', '/auth/register', credentials)).status).toBe(409)
    expect((await send('POST', '/auth/login', { ...credentials, password: 'wrong-password' })).status).toBe(401)
    expect((await send('POST', '/account/groups', { groupName: 'No access' })).status).toBe(401)
  })
  it('joins with stable identity, deduplicates membership and isolates account groups', async () => {
    const first = (await send('POST', '/auth/register', credentials)).data
    const group = (await send('POST', '/account/groups', { groupName: 'Shared' }, first.token)).data as Session
    const inviteCode = (await stateOf(group)).group.inviteCode
    const second = (await send('POST', '/auth/register', { ...credentials, name: 'Second', email: 'second@example.com' })).data
    expect((await send('GET', '/auth/me', undefined, second.token)).data.sessions).toHaveLength(0)
    const joined = await send('POST', '/account/groups', { inviteCode }, second.token)
    const again = await send('POST', '/account/groups', { inviteCode }, second.token)
    expect(joined.data.memberId).toBe(again.data.memberId)
    expect(joined.data.profileId).toBe(second.account.id)
    expect((await stateOf(group)).members).toHaveLength(2)
  })
  it('links an existing browser profile only with its valid group token', async () => {
    const { son } = await demo()
    const result = await send('POST', '/auth/register', credentials, son.token)
    expect(result.data.account.id).toBe(son.profileId)
    expect(result.data.sessions.some((item: Session) => item.groupId === son.groupId)).toBe(true)
    expect((await send('POST', '/auth/register', { ...credentials, email: 'other@example.com' }, 'invalid')).status).toBe(401)
  })
})

describe('Test 2 account preferences and group settings', () => {
  const credentials = { name: 'Owner', email: 'owner2@example.com', password: 'test-password', language: 'hi' }
  it('persists the signup language and applies general preferences to existing and future groups', async () => {
    const owner = (await send('POST', '/auth/register', credentials)).data
    expect(owner.account.language).toBe('hi')
    const first = (await send('POST', '/account/groups', { groupName: 'First' }, owner.token)).data as Session
    const second = (await send('POST', '/account/groups', { groupName: 'Second' }, owner.token)).data as Session
    expect((await stateOf(first)).me.language).toBe('hi')
    expect((await send('PATCH', '/profile', { name: 'Renamed', language: 'ta' }, first.token)).status).toBe(200)
    expect((await stateOf(second)).me).toMatchObject({ name: 'Renamed', language: 'ta' })
    const loggedIn = (await send('POST', '/auth/login', credentials)).data
    expect(loggedIn.account).toMatchObject({ name: 'Renamed', language: 'ta' })
    const third = (await send('POST', '/account/groups', { groupName: 'Third' }, loggedIn.token)).data as Session
    expect((await stateOf(third)).me.language).toBe('ta')
    expect((await send('POST', '/auth/register', { ...credentials, email: 'invalid@example.com', language: 'xx' })).status).toBe(400)
  })
  it('supports explicit opt-in on join and keeps call consent specific to each group', async () => {
    const owner = (await send('POST', '/auth/register', credentials)).data
    const group = (await send('POST', '/account/groups', { groupName: 'Shared' }, owner.token)).data as Session
    const inviteCode = (await stateOf(group)).group.inviteCode
    const guest = (await send('POST', '/auth/register', { ...credentials, name: 'Guest', email: 'guest2@example.com', language: 'ml' })).data
    const joined = (await send('POST', '/account/groups', { inviteCode, phone: '+919876543210', callOptIn: true }, guest.token)).data as Session
    expect((await stateOf(joined)).me).toMatchObject({ language: 'ml', phone: '+919876543210', callOpptIn: true })
    const other = (await send('POST', '/account/groups', { groupName: 'Private' }, guest.token)).data as Session
    expect((await stateOf(other)).me.callOpptIn).toBe(false)
    await send('PATCH', '/me', { callOptIn: false }, joined.token)
    expect((await stateOf(joined)).me.callOpptIn).toBe(false)
  })
  it('only permits the creator to delete, even if another member becomes an admin, and invalidates all memberships', async () => {
    const owner = (await send('POST', '/auth/register', credentials)).data
    const group = (await send('POST', '/account/groups', { groupName: 'Delete me' }, owner.token)).data as Session
    const initial = await stateOf(group)
    expect(initial.group.creatorMemberId).toBe(group.memberId)
    const joined = (await send('POST', '/join', { inviteCode: initial.group.inviteCode, name: 'Guest', language: 'en' })).data as Session
    db.prepare('update members set is_admin = 1 where id = ?').run(joined.memberId)
    expect((await send('DELETE', '/group', undefined, joined.token)).status).toBe(403)
    const untouched = (await send('POST', '/account/groups', { groupName: 'Keep me' }, owner.token)).data as Session
    await say(group, 'Let us meet on Monday', { kind: 'chat', affectedMemberIds: [], dependsOn: [] })
    expect((await send('DELETE', '/group', undefined, group.token)).status).toBe(200)
    expect((await send('GET', '/state', undefined, group.token)).status).toBe(401)
    expect((await send('GET', '/state', undefined, joined.token)).status).toBe(401)
    expect((await send('GET', `/invites/${initial.group.inviteCode}`)).status).toBe(404)
    expect((await stateOf(untouched)).group.name).toBe('Keep me')
    expect((await send('GET', '/auth/me', undefined, owner.token)).data.sessions).toHaveLength(1)
  })
})

describe('Test 3 conversation delivery', () => {
  it('detects Malayalam audio independently of an English profile and delivers translated text', async () => {
    await context.app.close(); db.close()
    const sarvamFetch: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/speech-to-text')) {
        expect((init?.body as FormData).get('language_code')).toBe('unknown')
        return new Response(JSON.stringify({ transcript: 'നമുക്ക് നാളെ കാണാം', language_code: 'ml-IN' }))
      }
      const body = JSON.parse(String(init?.body))
      if (String(url).endsWith('/translate')) return new Response(JSON.stringify({ translated_text: `Translated ${body.target_language_code}` }))
      const input = JSON.parse(body.messages[1].content)
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ kind: 'proposal', text: input.text, affectedMemberIds: [], dependsOn: [], targetDecisionId: null }) } }] }))
    }
    await build({ sarvamApiKey: 'test-key', sarvamFetch })
    const owner = (await send('POST', '/groups', { groupName: 'Languages', name: 'English', language: 'en' })).data as Session
    const draft = await send('POST', '/messages', { text: '', language: 'en', audioBase64: Buffer.from(encodeWav(new Float32Array(16000), 16000)).toString('base64') }, owner.token)
    expect(draft.data.message.language).toBe('ml')
    expect((await send('POST', `/messages/${draft.data.message.id}/send`, { text: draft.data.message.text }, owner.token)).status).toBe(200)
    await send('POST', '/translations/refresh', {}, owner.token)
    expect((await stateOf(owner)).messages.find((message) => message.status === 'posted')?.translations).toMatchObject({ en: 'Translated en-IN', hi: 'Translated hi-IN', ta: 'Translated ta-IN' })
  })
  it('sends ordinary messages without requiring a decision and records only explicit, unambiguous agreement', async () => {
    const owner = (await send('POST', '/groups', { groupName: 'Conversation', name: 'Owner', language: 'en' })).data as Session
    const emptyVote = (await send('POST', '/messages', { text: 'I agree', language: 'en' }, owner.token)).data as DraftResult
    expect((await send('POST', `/messages/${emptyVote.message.id}/send`, { text: 'I agree' }, owner.token)).status).toBe(200)
    expect((await stateOf(owner)).decisions).toHaveLength(0)
    const proposal = (await send('POST', '/messages', { text: 'Let us meet tomorrow', language: 'en' }, owner.token)).data as DraftResult
    await send('POST', `/messages/${proposal.message.id}/send`, { text: "Let's meet tomorrow" }, owner.token)
    expect((await stateOf(owner)).decisions).toHaveLength(1)
    expect((await send('POST', `/messages/${proposal.message.id}/send`, { text: 'duplicate' }, owner.token)).status).toBe(409)
  })
  it('tracks unread posted messages per member and read boundaries without treating drafts or own messages as unread', async () => {
    const owner = (await send('POST', '/groups', { groupName: 'Unread', name: 'Owner', language: 'en' })).data as Session
    const guest = (await send('POST', '/join', { inviteCode: (await stateOf(owner)).group.inviteCode, name: 'Guest', language: 'en' })).data as Session
    await send('POST', '/messages', { text: 'Draft only', language: 'en' }, owner.token)
    expect((await send('GET', '/inbox', undefined, guest.token)).data.groups[0].unreadCount).toBe(0)
    await say(owner, 'First update', { kind: 'chat', affectedMemberIds: [], dependsOn: [] })
    const first = (await stateOf(guest)).messages.find((message) => message.status === 'posted')!
    await say(owner, 'Second update', { kind: 'chat', affectedMemberIds: [], dependsOn: [] })
    expect((await send('GET', '/inbox', undefined, guest.token)).data.groups[0].unreadCount).toBe(2)
    expect((await send('GET', '/inbox', undefined, owner.token)).data.groups[0].unreadCount).toBe(0)
    await send('POST', '/read', { messageId: first.id }, guest.token)
    expect((await send('GET', '/inbox', undefined, guest.token)).data.groups[0].unreadCount).toBe(1)
    expect((await stateOf(owner)).members.find((member) => member.id === guest.memberId)?.unreadCount).toBe(1)
    expect((await send('POST', '/read', { messageId: 'foreign-id' }, guest.token)).status).toBe(404)
  })
  it('produces a recap even without decisions and stays silent for an unchanged visit', async () => {
    const owner = (await send('POST', '/groups', { groupName: 'Recap', name: 'Owner', language: 'en' })).data as Session
    await say(owner, 'The venue entrance is on the east side.', { kind: 'chat', affectedMemberIds: [], dependsOn: [] })
    const result = await send('POST', '/summary', {}, owner.token)
    expect(result.data).toMatchObject({ source: 'fallback', hasUpdates: true, messageCount: 1 })
    expect(result.data.text).toContain('venue entrance')
    const current = await stateOf(owner)
    const previous = { decisions: {}, messageIds: current.messages.filter((message) => message.status === 'posted').map((message) => message.id) }
    expect((await send('POST', '/summary', { previous }, owner.token)).data.hasUpdates).toBe(false)
    expect((await send('POST', '/summary', { previous: { decisions: 'invalid' } }, owner.token)).status).toBe(400)
  })
  it('only offers simulated calls for consented members and a confirmed plan', async () => {
    const owner = (await send('POST', '/groups', { groupName: 'Call', name: 'Owner', language: 'en' })).data as Session
    const guest = (await send('POST', '/join', { inviteCode: (await stateOf(owner)).group.inviteCode, name: 'Guest', language: 'en' })).data as Session
    expect((await send('POST', `/members/${guest.memberId}/call`, {}, owner.token)).status).toBe(403)
    await send('PATCH', '/me', { phone: '+919876543210', callOptIn: true }, guest.token)
    expect((await send('POST', `/members/${guest.memberId}/call`, {}, owner.token)).status).toBe(400)
    await say(owner, "Let's meet tomorrow", { kind: 'proposal', affectedMemberIds: [], dependsOn: [] })
    const decision = (await stateOf(owner)).decisions[0]!
    await send('POST', `/decisions/${decision.id}/vote`, { choice: 'agree', version: 1 }, guest.token)
    expect((await send('POST', `/members/${guest.memberId}/call`, {}, owner.token)).status).toBe(200)
    const calls = (await stateOf(owner)).calls.filter((call) => call.memberId === guest.memberId)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.provider).toBe('simulated')
  })
})

it('uses a verified AI summary for ordinary conversation and falls back when verification rejects it', async () => {
  await context.app.close(); db.close()
  let supported = true
  const sarvamFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body))
    if (body.target_language_code) return new Response(JSON.stringify({ translated_text: 'Translated detail' }))
    const verifying = body.messages[0].content.startsWith('Check a proposed summary')
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(verifying ? { supported } : { text: 'Owner said the venue entrance is on the east side.' }) } }] }))
  }
  await build({ sarvamApiKey: 'key', sarvamFetch })
  const owner = (await send('POST', '/groups', { groupName: 'Summary', name: 'Owner', language: 'en' })).data as Session
  await say(owner, 'The venue entrance is on the east side.', { kind: 'chat', affectedMemberIds: [], dependsOn: [] })
  expect((await send('POST', '/summary', {}, owner.token)).data).toMatchObject({ source: 'ai', hasUpdates: true })
  supported = false
  await say(owner, 'Please use the east entrance.', { kind: 'chat', affectedMemberIds: [], dependsOn: [] })
  expect((await send('POST', '/summary', {}, owner.token)).data.source).toBe('fallback')
})

it('automatically revises the referenced plan and resets agreement for the new version', async () => {
  await context.app.close(); db.close()
  const sarvamFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body))
    if (body.target_language_code) return new Response(JSON.stringify({ translated_text: 'Translated detail' }))
    const input = JSON.parse(body.messages[1].content)
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ kind: 'proposal', text: input.text, affectedMemberIds: [], dependsOn: [], targetDecisionId: input.text.includes('instead') ? input.decisions[0]?.id : null }) } }] }))
  }
  await build({ sarvamApiKey: 'key', sarvamFetch })
  const owner = (await send('POST', '/groups', { groupName: 'Revision', name: 'Owner', language: 'en' })).data as Session
  const guest = (await send('POST', '/join', { inviteCode: (await stateOf(owner)).group.inviteCode, name: 'Guest', language: 'en' })).data as Session
  async function auto(text: string) {
    const draft = (await send('POST', '/messages', { text, language: 'en' }, owner.token)).data as DraftResult
    expect((await send('POST', `/messages/${draft.message.id}/send`, { text }, owner.token)).status).toBe(200)
  }
  await auto("Let's meet at six")
  const first = (await stateOf(owner)).decisions[0]!
  await send('POST', `/decisions/${first.id}/vote`, { choice: 'agree', version: 1 }, guest.token)
  await auto("Let's meet at seven instead")
  const decisions = (await stateOf(owner)).decisions
  expect(decisions).toHaveLength(1)
  expect(decisions[0]?.id).toBe(first.id)
  expect(decisions[0]?.versions.at(-1)).toMatchObject({ number: 2, text: "Let's meet at seven instead" })
  expect(decisions[0]?.status).toBe('reopened')
  expect(decisions[0]?.versions.at(-1)?.votes.some((vote) => vote.memberId === guest.memberId)).toBe(false)
})

describe('message responses and missed plan repair', () => {
  async function groupOfThree() {
    const owner = (await send('POST', '/groups', { groupName: 'Dune regression', name: 'rvhul', language: 'en' })).data as Session
    const inviteCode = (await stateOf(owner)).group.inviteCode
    const irha = (await send('POST', '/join', { inviteCode, name: 'irha', language: 'en' })).data as Session
    const sara = (await send('POST', '/join', { inviteCode, name: 'sara', language: 'en' })).data as Session
    return { owner, irha, sara }
  }
  it('repairs the reported conversation and records its explicit spoken agreement exactly once', async () => {
    const { owner, irha, sara } = await groupOfThree()
    for (const [person, text, kind] of [
      [owner, 'Enikku naale varaan pattilla.', 'chat'],
      [irha, 'Athentha Rahul, naale varaan pattaathathu?', 'question'],
      [sara, 'Ennal kuzhappamilla, njanum irha koode pokkolam.', 'chat'],
      [owner, 'Ennal shari sammathichu.', 'chat'],
    ] as const) await say(person, text, { kind, affectedMemberIds: [], dependsOn: [] })
    db.prepare('delete from message_analysis where message_id in (select id from messages where group_id = ?)').run(owner.groupId)
    db.prepare("update messages set language = 'en' where group_id = ?").run(owner.groupId)
    expect((await stateOf(owner)).decisions).toHaveLength(0)
    expect((await stateOf(owner)).needsReconciliation).toBe(true)
    expect((await send('POST', '/conversation/reconcile', {}, owner.token)).status).toBe(200)
    const repaired = await stateOf(owner)
    expect(repaired.decisions).toHaveLength(1)
    expect(repaired.decisions[0]?.status).toBe('agreed')
    expect(repaired.decisions[0]?.versions[0]?.text).toContain('njanum irha koode pokkolam')
    expect(repaired.decisions[0]?.versions[0]?.votes.map((vote) => vote.memberId).sort()).toEqual([owner.memberId, sara.memberId].sort())
    expect(repaired.messages.every((message) => message.language === 'ml')).toBe(true)
    expect(repaired.messages.find((message) => message.memberId === irha.memberId)?.kind).toBe('question')
    expect(repaired.needsReconciliation).toBe(false)
    expect((await send('POST', '/conversation/reconcile', {}, owner.token)).data.repaired).toBe(0)
    expect((await stateOf(owner)).decisions).toHaveLength(1)
  })
  it('records question replies without inventing a plan or an agreement by its author', async () => {
    const { owner, irha } = await groupOfThree()
    await say(owner, 'Can you explain why the timing changed?', { kind: 'question', affectedMemberIds: [], dependsOn: [] })
    const message = (await stateOf(owner)).messages[0]!
    expect((await send('POST', `/messages/${message.id}/respond`, { choice: 'agree' }, irha.token)).status).toBe(200)
    expect((await stateOf(owner)).messages[0]?.responses).toEqual([{ memberId: irha.memberId, choice: 'agree' }])
    await send('POST', `/messages/${message.id}/respond`, { choice: 'object' }, irha.token)
    const state = await stateOf(owner)
    expect(state.messages[0]?.responses).toEqual([{ memberId: irha.memberId, choice: 'object' }])
    expect(state.decisions).toHaveLength(0)
    expect((await send('POST', `/messages/${message.id}/respond`, { choice: 'execute' }, irha.token)).status).toBe(400)
  })
  it('uses message buttons to vote on the actual plan, preserving objections and rejecting stale or cross-group responses', async () => {
    const { owner, irha } = await groupOfThree()
    await say(owner, 'Shall we meet at six?', { kind: 'proposal', affectedMemberIds: [irha.memberId], dependsOn: [] })
    const state = await stateOf(owner)
    const message = state.messages[0]!
    const decision = state.decisions[0]!
    const body = { choice: 'agree', decisionId: decision.id, version: 1 }
    expect((await send('POST', `/messages/${message.id}/respond`, body, irha.token)).status).toBe(200)
    expect((await stateOf(owner)).decisions[0]?.status).toBe('agreed')
    await send('POST', `/messages/${message.id}/respond`, { ...body, choice: 'object' }, irha.token)
    const reopened = (await stateOf(owner)).decisions[0]!
    expect(reopened.status).toBe('reopened')
    expect(reopened.versions.at(-1)?.votes).toContainEqual(expect.objectContaining({ memberId: irha.memberId, choice: 'object' }))
    expect((await send('POST', `/messages/${message.id}/respond`, body, irha.token)).status).toBe(409)
    const outsider = (await send('POST', '/groups', { groupName: 'Other', name: 'Other', language: 'en' })).data as Session
    expect((await send('POST', `/messages/${message.id}/respond`, body, outsider.token)).status).toBe(404)
  })
})

it('normalizes romanised planning text before translating for listeners', async () => {
  await context.app.close(); db.close()
  const native = 'എന്നാൽ കുഴപ്പമില്ല, ഞാനും ഇർഹ കൂടെ പോകാം.'
  const sarvamFetch: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body))
    if (String(url).endsWith('/transliterate')) return new Response(JSON.stringify({ transliterated_text: native }))
    if (String(url).endsWith('/translate')) {
      expect(body.input).toBe(native)
      return new Response(JSON.stringify({ translated_text: 'I will go with Irha too.' }))
    }
    const input = JSON.parse(body.messages[1].content)
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ kind: 'chat', text: input.text, affectedMemberIds: [], dependsOn: [], targetDecisionId: null }) } }] }))
  }
  await build({ sarvamApiKey: 'key', sarvamFetch })
  const owner = (await send('POST', '/groups', { groupName: 'Romanized', name: 'Sara', language: 'en' })).data as Session
  const text = 'Ennal kuzhappamilla, njanum irha koode pokkolam.'
  const draft = (await send('POST', '/messages', { text, language: 'en' }, owner.token)).data as DraftResult
  await send('POST', `/messages/${draft.message.id}/send`, { text }, owner.token)
  await send('POST', '/translations/refresh', {}, owner.token)
  const state = await stateOf(owner)
  expect(state.messages[0]).toMatchObject({ language: 'ml', kind: 'commitment', text, translations: { ml: native, en: 'I will go with Irha too.' } })
  expect(state.decisions).toHaveLength(1)
})

it('does not attach an older unlinked agreement to a plan proposed later', async () => {
  const owner = (await send('POST', '/groups', { groupName: 'Causality', name: 'Owner', language: 'en' })).data as Session
  const guest = (await send('POST', '/join', { inviteCode: (await stateOf(owner)).group.inviteCode, name: 'Guest', language: 'en' })).data as Session
  await say(guest, 'I agree', { kind: 'chat', affectedMemberIds: [], dependsOn: [] })
  const old = (await stateOf(guest)).messages[0]!
  await say(owner, "Let's meet tomorrow", { kind: 'proposal', affectedMemberIds: [], dependsOn: [] })
  db.prepare('delete from message_analysis where message_id = ?').run(old.id)
  await send('POST', '/conversation/reconcile', {}, owner.token)
  const plan = (await stateOf(owner)).decisions[0]!
  expect(plan.status).toBe('open')
  expect(plan.versions[0]?.votes.some((vote) => vote.memberId === guest.memberId)).toBe(false)
})

it('summarizes the agreed arrangement and approving members without repeating old context or questions', async () => {
  const owner = (await send('POST', '/groups', { groupName: 'Readable plan', name: 'Rahul', language: 'en' })).data as Session
  const inviteCode = (await stateOf(owner)).group.inviteCode
  const sara = (await send('POST', '/join', { inviteCode, name: 'Sara', language: 'en' })).data as Session
  const irha = (await send('POST', '/join', { inviteCode, name: 'Irha', language: 'en' })).data as Session
  await say(owner, 'I cannot come tomorrow.', { kind: 'constraint', affectedMemberIds: [], dependsOn: [] })
  await say(irha, 'Why can Rahul not come tomorrow?', { kind: 'question', affectedMemberIds: [], dependsOn: [] })
  await say(sara, 'But, I can go with Irha.', { kind: 'commitment', affectedMemberIds: [sara.memberId, irha.memberId], dependsOn: [] })
  const decision = (await stateOf(owner)).decisions[0]!
  await send('POST', `/decisions/${decision.id}/vote`, { choice: 'agree', version: 1 }, owner.token)
  const summary = (await send('POST', '/summary', {}, owner.token)).data
  expect(summary.source).toBe('plan')
  expect(summary.text).toContain('Agreed: Sara can go with Irha.')
  expect(summary.text).toContain('Agreed by Sara, Rahul.')
  expect(summary.text).not.toContain('Why can Rahul')
  expect(summary.text.match(/cannot come tomorrow/g)).toHaveLength(1)
  expect(summary.text).not.toContain('current proposal')
})

it('includes a new explicit approval even when the arrangement was already agreed', async () => {
  const owner = (await send('POST', '/groups', { groupName: 'Approvals', name: 'Owner', language: 'en' })).data as Session
  const inviteCode = (await stateOf(owner)).group.inviteCode
  const second = (await send('POST', '/join', { inviteCode, name: 'Second', language: 'en' })).data as Session
  const third = (await send('POST', '/join', { inviteCode, name: 'Third', language: 'en' })).data as Session
  await say(owner, "Let's meet at six.", { kind: 'proposal', affectedMemberIds: [], dependsOn: [] })
  const decision = (await stateOf(owner)).decisions[0]!
  await send('POST', `/decisions/${decision.id}/vote`, { choice: 'agree', version: 1 }, second.token)
  const { planSnapshot } = await import('../web/lib/plan')
  const previous = planSnapshot(await stateOf(owner))
  await send('POST', `/decisions/${decision.id}/vote`, { choice: 'agree', version: 1 }, third.token)
  const summary = (await send('POST', '/summary', { previous }, owner.token)).data
  expect(summary.hasUpdates).toBe(true)
  expect(summary.text).toContain('Agreed by Owner, Second, Third.')
  const unchanged = planSnapshot(await stateOf(owner))
  expect((await send('POST', '/summary', { previous: unchanged }, owner.token)).data.hasUpdates).toBe(false)
})

it('refreshes the canonical summary when a pending translation arrives', async () => {
  const owner = (await send('POST', '/groups', { groupName: 'Translation timing', name: 'Sara', language: 'en' })).data as Session
  await say(owner, 'ഞാൻ കൂടെ പോകാം.', { kind: 'commitment', affectedMemberIds: [], dependsOn: [] })
  const before = (await send('POST', '/summary', {}, owner.token)).data
  expect(before.ready).toBe(false)
  db.prepare('insert or replace into translations values (?, ?, ?)').run('ഞാൻ കൂടെ പോകാം.', 'en', 'I can go along.')
  const after = (await send('POST', '/summary', {}, owner.token)).data
  expect(after.ready).toBe(true)
  expect(after.text).toContain('Agreed: Sara can go along.')
})

describe('prototype completion safeguards', () => {
  const register = async (email = 'local@example.com') => (await send('POST','/auth/register',{name:'Ravi',email,password:'safe-password',language:'en'})).data
  it('leaves on the server, revokes membership tokens and restores creator identity only on explicit rejoin', async () => {
    const account = await register()
    const session = (await send('POST','/account/groups',{groupName:'Leaving'},account.token)).data as Session
    const before = (await send('GET','/state',undefined,session.token)).data as GroupState
    expect((await send('POST','/group/leave',{},session.token)).status).toBe(200)
    expect((await send('GET','/state',undefined,session.token)).status).toBe(401)
    expect((await send('GET','/auth/me',undefined,account.token)).data.sessions).toHaveLength(0)
    const rejoined = (await send('POST','/account/groups',{inviteCode:before.group.inviteCode},account.token)).data
    expect(rejoined.memberId).toBe(session.memberId)
    expect((await send('GET','/state',undefined,rejoined.token)).data.group.creatorMemberId).toBe(session.memberId)
  })
  it('recovery codes are hashed, single use and revoke existing sessions', async () => {
    const account = await register()
    const session = (await send('POST','/account/groups',{groupName:'Recovery'},account.token)).data
    expect(account.recoveryCodes).toHaveLength(4)
    expect(JSON.stringify(db.prepare('select * from account_recovery').all())).not.toContain(account.recoveryCodes[0])
    const reset = {email:account.account.email,recoveryCode:account.recoveryCodes[0],password:'new-password'}
    expect((await send('POST','/auth/recover',reset)).status).toBe(200)
    expect((await send('POST','/auth/recover',reset)).status).toBe(401)
    expect((await send('GET','/auth/me',undefined,account.token)).status).toBe(401)
    expect((await send('GET','/state',undefined,session.token)).status).toBe(401)
    expect((await send('POST','/auth/login',{email:reset.email,password:reset.password})).status).toBe(200)
  })
  it('logout revokes account group tokens instead of only clearing browser storage', async () => {
    const account = await register()
    const session = (await send('POST','/account/groups',{groupName:'Logout'},account.token)).data
    expect((await send('POST','/auth/logout',{},account.token)).status).toBe(200)
    expect((await send('GET','/state',undefined,session.token)).status).toBe(401)
  })
  it('persists catch-up snapshots across devices without accepting stale overwrites', async () => {
    const account = await register()
    const session = (await send('POST','/account/groups',{groupName:'Visits'},account.token)).data
    const revision = (await send('GET','/state',undefined,session.token)).data.revision
    expect((await send('PUT','/visit',{revision,snapshot:{decisions:{},messageIds:['seen']}},session.token)).status).toBe(200)
    expect((await send('PUT','/visit',{revision:revision-1,snapshot:{decisions:{}}},session.token)).status).toBe(revision ? 200 : 400)
    const another = (await send('GET','/auth/me',undefined,account.token)).data.sessions[0]
    expect((await send('GET','/visit',undefined,another.token)).data.snapshot.messageIds).toEqual(['seen'])
    expect((await send('PUT','/visit',{revision:revision+100,snapshot:{decisions:{}}},session.token)).status).toBe(400)
  })
  it('asks for clarification instead of losing unmatched agreement, then permits an explicit chat', async () => {
    const account = await register()
    const session = (await send('POST','/account/groups',{groupName:'Clarify'},account.token)).data
    const draft = (await send('POST','/messages',{text:'I agree.',language:'en'},session.token)).data
    const result = await send('POST',`/messages/${draft.message.id}/send`,{text:'I agree.'},session.token)
    expect(result.data.sent).toBe(false)
    expect(result.data.clarification[0].candidates).toEqual([])
    expect((await send('GET','/state',undefined,session.token)).data.messages[0].status).toBe('draft')
    expect((await send('POST',`/messages/${draft.message.id}/send`,{text:'I agree.',asChat:true},session.token)).data.sent).toBe(true)
  })
  it('records separate contributions from a combined message and supports a vote on its exact proposal', async () => {
    const owner = (await send('POST','/groups',{groupName:'Combined',name:'Meera',language:'en'})).data
    const state = (await send('GET','/state',undefined,owner.token)).data
    const other = (await send('POST','/join',{inviteCode:state.group.inviteCode,name:'Arjun',language:'en'})).data
    const text = "Let's meet on Monday. I will bring lunch."
    const draft = (await send('POST','/messages',{text,language:'en'},owner.token)).data
    const result = await send('POST',`/messages/${draft.message.id}/send`,{text},owner.token)
    expect(result.data.sent).toBe(true)
    const after = (await send('GET','/state',undefined,other.token)).data as GroupState
    expect(after.decisions).toHaveLength(2)
    const message = after.messages[0]!
    expect(message.text).toBe(text)
    expect(message.actions).toHaveLength(2)
    const action = message.actions![0]!
    const decision = after.decisions.find((entry) => entry.id === action.decisionId)!
    expect((await send('POST',`/messages/${message.id}/respond`,{actionIndex:0,choice:'agree',decisionId:decision.id,version:1},other.token)).status).toBe(200)
    expect((await send('GET','/state',undefined,other.token)).data.decisions.find((entry: {id:string}) => entry.id === decision.id).status).toBe('agreed')
  })
  it('exports no credentials and deletes an account only after checking its password', async () => {
    const account = await register()
    const session = (await send('POST','/account/groups',{groupName:'My group'},account.token)).data
    const exported = await send('GET','/account/export',undefined,account.token)
    expect(exported.status).toBe(200)
    expect(JSON.stringify(exported.data)).not.toMatch(/password_hash|token_hash|recoveryCodes|account_hash/)
    expect((await send('DELETE','/account',{password:'wrong-pass'},account.token)).status).toBe(401)
    expect((await send('DELETE','/account',{password:'safe-password'},account.token)).status).toBe(200)
    expect((await send('GET','/state',undefined,session.token)).status).toBe(401)
    expect(db.prepare('select * from accounts').all()).toHaveLength(0)
    expect(db.prepare('select * from groups').all()).toHaveLength(0)
  })
})

it('requires explicit plan selection for an ambiguous reply and rejects an obsolete selection', async () => {
  const { daughter, son } = await demo()
  // Empty group's direct API is used so prepared demo plans do not supply a target.
  const owner = (await send('POST','/groups',{groupName:'Two plans',name:'Meera',language:'en'})).data as Session
  const inviteCode = (await stateOf(owner)).group.inviteCode
  const member = (await send('POST','/join',{inviteCode,name:'Arjun',language:'en'})).data as Session
  await say(owner,"Let's meet on Monday.",{kind:'proposal',affectedMemberIds:[],dependsOn:[]})
  await say(owner,"Let's book a room.",{kind:'proposal',affectedMemberIds:[],dependsOn:[]})
  const draft = (await send('POST','/messages',{text:'I agree.',language:'en'},member.token)).data as DraftResult
  const response = await send('POST',`/messages/${draft.message.id}/send`,{text:'I agree.'},member.token)
  expect(response.data.sent).toBe(false)
  expect(response.data.clarification[0].candidates).toHaveLength(2)
  const candidate = response.data.clarification[0].candidates[0]
  expect((await send('POST',`/messages/${draft.message.id}/send`,{text:'I agree.',targets:{0:{decisionId:candidate.id,version:999}}},member.token)).status).toBe(409)
  const foreign = (await stateOf(daughter)).decisions[0]!
  expect((await send('POST',`/messages/${draft.message.id}/send`,{text:'I agree.',targets:{0:{decisionId:foreign.id,version:1}}},member.token)).status).toBe(409)
  expect((await send('POST',`/messages/${draft.message.id}/send`,{text:'I agree.',targets:{0:{decisionId:candidate.id,version:candidate.version}}},member.token)).data.sent).toBe(true)
  expect((await stateOf(owner)).decisions.find((entry) => entry.id === candidate.id)?.status).toBe('agreed')
})

it('reopens a departed affected member’s commitment without deleting the conversation', async () => {
  const {daughter,son} = await demo()
  await send('POST','/group/leave',{},son.token)
  const after = await stateOf(daughter)
  expect(after.members.some((member) => member.id === son.memberId)).toBe(false)
  expect(after.formerMembers).toContainEqual({id:son.memberId,name:son.name})
  expect(after.messages.some((message) => message.memberId === son.memberId)).toBe(true)
  expect(after.decisions.some((decision) => decision.status === 'reopened')).toBe(true)
})

it('gates legacy anonymous access and integration-key updates outside local test mode', async () => {
  await context.app.close()
  context = await createApp({db,dataDir,allowLegacyAccess:false})
  expect((await send('POST','/groups',{groupName:'Anonymous',name:'Anon',language:'en'})).status).toBe(403)
  expect((await send('POST','/join',{inviteCode:'x',name:'Anon',language:'en'})).status).toBe(403)
  const account = (await send('POST','/auth/register',{name:'Ravi',email:'gate@example.com',password:'safe-password'})).data
  const session = (await send('POST','/account/groups',{groupName:'Real account'},account.token)).data
  expect((await send('PUT','/settings',{anthropic_api_key:'never-store-this'},session.token)).status).toBe(403)
  expect((await stateOf(session)).testingMode).toBe(false)
})

it('expires old original recordings according to retention while preserving transcripts', async () => {
  const owner = (await send('POST','/groups',{groupName:'Retention',name:'Ravi',language:'en'})).data as Session
  const text = 'A recorded message'
  const draft = (await send('POST','/messages',{text,language:'en',audio:Buffer.from(encodeWav(new Float32Array(40),16000)).toString('base64')},owner.token)).data as DraftResult
  await send('POST',`/messages/${draft.message.id}/send`,{text},owner.token)
  clock += 31 * 86400000
  await context.service.cleanup()
  expect((await stateOf(owner)).messages[0]).toMatchObject({text,hasAudio:false})
  expect((await context.app.inject({url:`/api/messages/${draft.message.id}/audio`,headers:{authorization:`Bearer ${owner.token}`}})).statusCode).toBe(404)
})

it('summarizes the individual current proposal and condition in a combined contribution', async () => {
  const owner = (await send('POST','/groups',{groupName:'Combined condition',name:'Meera',language:'en'})).data as Session
  const text = "Let's meet on Monday. I need to leave by six."
  const draft = (await send('POST','/messages',{text,language:'en'},owner.token)).data as DraftResult
  expect((await send('POST',`/messages/${draft.message.id}/send`,{text},owner.token)).data.sent).toBe(true)
  const summary = (await send('POST','/summary',{},owner.token)).data
  expect(summary.text).toContain('Monday')
  expect(summary.text).toContain('leave by six')
  expect(summary.source).toBe('plan')
})

it('deletes groups owned by an account even if the creator left them earlier', async () => {
  const password = 'safe-password'
  const account = (await send('POST','/auth/register',{name:'Owner',email:'left-owner@example.com',password})).data
  const group = (await send('POST','/account/groups',{groupName:'Previously left'},account.token)).data
  await send('POST','/group/leave',{},group.token)
  expect((await send('DELETE','/account',{password},account.token)).status).toBe(200)
  expect(db.prepare('select * from groups where id = ?').get(group.groupId)).toBeUndefined()
})
