import { createHmac } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { escapeXml, signVobizCallback } from '../calls/vobiz'
import { inboundCopy } from '../calls/inbound'
import type { DialInPin, DraftResult, GroupState, Session } from '../shared/api'
import { createApp } from './app'
import { openDatabase } from './db'

// Signed Vobiz callbacks against the real Fastify app, using the same headers Vobiz sends.
const PUBLIC = 'https://public.example.test'
const ANSWER = '/api/vobiz/inbound/answer'
const TURN = (turn: number) => `/api/vobiz/inbound/turn/${turn}`
const HANGUP = '/api/vobiz/inbound/hangup'
const TOKEN = 'vobiz-inbound-test-token'
const NUMBER = '+918012345678'
const CALLER = '+919876500000'
const FIVE_MINUTES = 5 * 60 * 1000
const TEN_MINUTES = 10 * 60 * 1000

let dataDir: string
let clock: number
let context: Awaited<ReturnType<typeof createApp>>
let db: ReturnType<typeof openDatabase>
let nonce = 0
// The Gather path the caller is answering now, per call, as Vobiz would post to it.
const openGather = new Map<string, string>()

// `false` builds an app without inbound Vobiz configured (a default parameter would not accept undefined).
const build = async (inbound: { number: string; authToken: string } | false = { number: NUMBER, authToken: TOKEN }, file = 'test.db') => {
  db = openDatabase(join(dataDir, file))
  context = await createApp({
    db,
    dataDir,
    callDelayMs: 1000,
    now: () => new Date(clock),
    publicBaseUrl: PUBLIC,
    vobizInbound: inbound || undefined,
  })
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'common-ground-inbound-'))
  clock = Date.parse('2026-11-29T06:00:00Z')
  nonce = 0
  openGather.clear()
  await build()
})

afterEach(async () => {
  vi.restoreAllMocks()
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
  return { status: response.statusCode, data: response.json(), raw: response.body }
}

const stateOf = async (session: Session) => (await send('GET', '/state', undefined, session.token)).data as GroupState

async function demo() {
  const { data } = await send('POST', '/demo', {})
  const [daughter, son, uncle, grandmother] = data.sessions as Session[]
  return { daughter: daughter!, son: son!, uncle: uncle!, grandmother: grandmother! }
}

async function say(session: Session, text: string, changes: object = {}) {
  const { data } = await send('POST', '/messages', { text, language: session.language }, session.token)
  const { message, suggestion } = data as DraftResult
  const { source: _source, ...body } = suggestion
  return send('POST', `/messages/${message.id}/confirm`, { ...body, ...changes }, session.token)
}

// A demo fixture where the first decision is agreed and the objector is one of its affected members.
async function agreedFixture() {
  const sessions = await demo()
  const state = await stateOf(sessions.daughter)
  const decision = state.decisions[0]!
  const current = decision.versions.at(-1)!
  expect(decision.status).toBe('agreed')
  const objector = [sessions.son, sessions.uncle, sessions.grandmother, sessions.daughter]
    .find((session) => current.affectedMemberIds.includes(session.memberId))!
  expect(current.eligibleMemberIds).toContain(objector.memberId)
  return { ...sessions, objector, decision, planText: current.text, version: current.number }
}

async function issuePin(session: Session, decisionId: string, version?: number) {
  return send('POST', `/decisions/${decisionId}/dial-in-pin`, version === undefined ? {} : { version }, session.token)
}

// Sends a callback exactly as Vobiz would: form body, V1 signature over the params, and a V3 nonce signature.
// `signedParams` lets a test sign one body and send another, to prove tampering is rejected.
async function callback(
  path: string,
  params: Record<string, string>,
  options: { token?: string; headers?: Record<string, string | undefined>; signedParams?: Record<string, string> } = {},
) {
  nonce += 1
  const signed = signVobizCallback({
    authToken: options.token ?? TOKEN,
    url: `${PUBLIC}${path}`,
    params: options.signedParams ?? params,
    nonce: `nonce-${nonce}`,
  })
  const merged: Record<string, string | undefined> = { 'content-type': 'application/x-www-form-urlencoded', ...signed, ...(options.headers ?? {}) }
  const headers = Object.fromEntries(Object.entries(merged).filter((entry): entry is [string, string] => entry[1] !== undefined))
  const response = await context.app.inject({
    method: 'POST',
    url: path,
    headers,
    payload: new URLSearchParams(params).toString(),
  })
  return { status: response.statusCode, body: response.body }
}

const base = (callUuid: string, extra: Record<string, string> = {}) => ({ CallUUID: callUuid, From: CALLER, To: NUMBER, ...extra })
// The path of the Gather in a response, exactly as Vobiz would post the caller's answer back to it.
const gatherPath = (body: string) => {
  const match = /<Gather action="([^"]+)"/.exec(body)
  return match ? new URL(match[1]!).pathname : undefined
}
const post = async (path: string, callUuid: string, extra: Record<string, string>, options?: Parameters<typeof callback>[2]) => {
  const result = await callback(path, base(callUuid, extra), options)
  const open = gatherPath(result.body)
  if (open) openGather.set(callUuid, open)
  return result
}
const start = (callUuid: string, options?: Parameters<typeof callback>[2]) =>
  post(ANSWER, callUuid, { Event: 'StartApp', Direction: 'inbound' }, options)
// The caller answers the open Gather. Unknown calls fall back to the answer URL.
const turn = (callUuid: string, extra: Record<string, string>, options?: Parameters<typeof callback>[2]) =>
  post(openGather.get(callUuid) ?? ANSWER, callUuid, extra, options)
// Vobiz delivering an earlier callback again, to a path it was already posted to.
const replay = (path: string, callUuid: string, extra: Record<string, string>) => post(path, callUuid, extra)
const hangup = (callUuid: string) => callback(HANGUP, base(callUuid, { Event: 'Hangup', Duration: '42' }))

const sessionRow = (callUuid: string) => context.service.store.dialInCall(callUuid)
const wrongPin = (pin: string) => (pin === '00000000' ? '00000001' : '00000000')

describe('signed inbound workflow', () => {
  it('verifies the PIN, plays the plan, and records a confirmed spoken reason on the reopened version only', async () => {
    const f = await agreedFixture()
    const issued = await issuePin(f.objector, f.decision.id)
    expect(issued.status).toBe(200)
    const { pin, expiresAt } = issued.data as DialInPin
    expect(pin).toMatch(/^\d{8}$/)
    expect(Date.parse(expiresAt) - clock).toBe(FIVE_MINUTES)

    const withNumber = await stateOf(f.objector)
    expect(withNumber.dialInNumber).toBe(NUMBER)
    expect(JSON.stringify(withNumber)).not.toContain(pin)

    const first = await start('call-happy')
    expect(first.status).toBe(200)
    expect(first.body).toContain('<Gather')
    expect(first.body).toContain('numDigits="8"')
    expect(first.body).toContain(`action="${PUBLIC}${TURN(1)}"`)
    expect(first.body).not.toContain(escapeXml(f.planText))

    const played = await turn('call-happy', { Digits: pin })
    expect(played.body).toContain(escapeXml(f.planText))
    expect(played.body).toContain('numDigits="1"')

    const choseObject = await turn('call-happy', { Digits: '2' })
    expect(choseObject.body).toContain('inputType="speech"')
    expect(choseObject.body).toContain('language="en-IN"')

    const readBack = await turn('call-happy', { Speech: '  Please   move the visit to Friday.  ' })
    expect(readBack.body).toContain(escapeXml('You said: Please move the visit to Friday.'))
    expect(readBack.body).toContain('numDigits="1"')
    const readBackPath = gatherPath(readBack.body)!

    // Nothing is recorded before the read-back is confirmed.
    const beforeConfirm = (await stateOf(f.objector)).decisions[0]!
    expect(beforeConfirm.status).toBe('agreed')
    expect(beforeConfirm.versions).toHaveLength(1)
    expect(beforeConfirm.versions[0]!.votes.filter((vote) => vote.memberId === f.objector.memberId)).toEqual([])

    const confirmed = await turn('call-happy', { Digits: '1' })
    expect(confirmed.body).toContain('<Hangup/>')
    expect(confirmed.body).toContain(escapeXml(inboundCopy.en.objected))

    const after = (await stateOf(f.daughter)).decisions[0]!
    expect(after.status).toBe('reopened')
    expect(after.versions).toHaveLength(2)
    expect(after.versions[1]!.reason).toBe('Please move the visit to Friday.')
    expect(after.versions[0]!.votes.filter((vote) => vote.memberId === f.objector.memberId)).toEqual([
      expect.objectContaining({ choice: 'object', reason: 'Please move the visit to Friday.' }),
    ])
    expect(after.versions[0]!.votes.filter((vote) => vote.memberId === f.objector.memberId)).toHaveLength(1)

    // A duplicate confirmation callback changes nothing.
    const duplicate = await replay(readBackPath, 'call-happy', { Digits: '1' })
    expect(duplicate.body).toContain('<Hangup/>')
    expect((await stateOf(f.daughter)).decisions[0]!.versions).toHaveLength(2)

    // The reason survives a restart because it is stored on the decision version.
    await context.app.close()
    db.close()
    await build()
    const restarted = (await stateOf(f.daughter)).decisions[0]!
    expect(restarted.versions[1]!.reason).toBe('Please move the visit to Friday.')
  })

  it('does not count the opening callback as silence, but does count a silent Gather', async () => {
    await agreedFixture()
    const opened = await start('call-open')
    expect(opened.body).not.toContain(escapeXml(inboundCopy.en.silent))
    expect(opened.body).toContain(escapeXml(inboundCopy.en.pinPrompt))
    expect(sessionRow('call-open')?.strikes).toBe(0)
    const quiet = await turn('call-open', { Digits: '' })
    expect(quiet.body).toContain(escapeXml(inboundCopy.en.silent))
    expect(sessionRow('call-open')?.strikes).toBe(1)
  })

  it('treats a PIN as single use', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    await start('call-first')
    expect((await turn('call-first', { Digits: pin })).body).toContain(escapeXml(f.planText))

    await start('call-reuse')
    const reuse = await turn('call-reuse', { Digits: pin })
    expect(reuse.body).toContain(escapeXml(inboundCopy.en.pinWrong))
    expect(reuse.body).not.toContain(escapeXml(f.planText))
    expect(sessionRow('call-reuse')?.step).toBe('pin')
  })

  it('reissuing a PIN closes the earlier one', async () => {
    const f = await agreedFixture()
    const first = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    const second = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    expect(second.pin).not.toBe(first.pin)
    await start('call-old-pin')
    expect((await turn('call-old-pin', { Digits: first.pin })).body).toContain(escapeXml(inboundCopy.en.pinWrong))
    await start('call-new-pin')
    expect((await turn('call-new-pin', { Digits: second.pin })).body).toContain(escapeXml(f.planText))
  })

  it('does not accept an expired PIN', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    clock += FIVE_MINUTES + 1000
    await start('call-late')
    expect((await turn('call-late', { Digits: pin })).body).toContain(escapeXml(inboundCopy.en.pinWrong))
  })

  it('ends after three wrong PINs without consuming the real PIN', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    await start('call-guess')
    await turn('call-guess', { Digits: wrongPin(pin) })
    await turn('call-guess', { Digits: wrongPin(pin) })
    const locked = await turn('call-guess', { Digits: wrongPin(pin) })
    expect(locked.body).toContain('<Hangup/>')
    expect(locked.body).toContain(escapeXml(inboundCopy.en.pinLocked))
    expect(sessionRow('call-guess')?.outcome).toBe('pin_locked')

    await start('call-honest')
    expect((await turn('call-honest', { Digits: pin })).body).toContain(escapeXml(f.planText))
  })

  it('stops before the plan when the decision changes after the PIN was issued', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    expect((await say(f.son, 'Plans changed', { kind: 'change', targetDecisionId: f.decision.id })).status).toBe(200)
    await start('call-stale')
    const result = await turn('call-stale', { Digits: pin })
    expect(result.body).toContain('<Hangup/>')
    expect(result.body).toContain(escapeXml(inboundCopy.en.stale))
    expect(result.body).not.toContain(escapeXml(f.planText))
    expect(sessionRow('call-stale')?.outcome).toBe('stale')
  })

  it('does not record an objection when the version changes during the read-back', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    await start('call-race')
    await turn('call-race', { Digits: pin })
    await turn('call-race', { Digits: '2' })
    await turn('call-race', { Speech: 'Not possible on Friday' })
    expect((await say(f.son, 'Plans changed', { kind: 'change', targetDecisionId: f.decision.id })).status).toBe(200)
    const confirmed = await turn('call-race', { Digits: '1' })
    expect(confirmed.body).toContain(escapeXml(inboundCopy.en.stale))
    const versions = (await stateOf(f.daughter)).decisions[0]!.versions
    expect(versions.flatMap((version) => version.votes).filter((vote) => vote.reason === 'Not possible on Friday')).toEqual([])
    expect(versions.some((version) => version.reason === 'Not possible on Friday')).toBe(false)
  })

  it('records a heard decision as an acknowledgement without voting or reopening', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    await start('call-heard')
    await turn('call-heard', { Digits: pin })
    const heard = await turn('call-heard', { Digits: '1' })
    expect(heard.body).toContain(escapeXml(inboundCopy.en.heard))
    const after = (await stateOf(f.daughter)).decisions[0]!
    expect(after.status).toBe('agreed')
    expect(after.versions).toHaveLength(1)
    expect(after.versions[0]!.acknowledgements).toEqual([expect.objectContaining({ memberId: f.objector.memberId, source: 'call' })])
    expect(after.versions[0]!.votes.filter((vote) => vote.memberId === f.objector.memberId)).toEqual([])
  })

  it('lets the caller retry the reason twice, then ends without recording anything', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    await start('call-retry')
    await turn('call-retry', { Digits: pin })
    await turn('call-retry', { Digits: '2' })
    await turn('call-retry', { Speech: 'First reason' })
    expect((await turn('call-retry', { Digits: '2' })).body).toContain(escapeXml(inboundCopy.en.speechPrompt))
    await turn('call-retry', { Speech: 'Second reason' })
    expect((await turn('call-retry', { Digits: '2' })).body).toContain(escapeXml(inboundCopy.en.speechPrompt))
    await turn('call-retry', { Speech: 'Third reason' })
    const ended = await turn('call-retry', { Digits: '2' })
    expect(ended.body).toContain('<Hangup/>')
    expect(ended.body).toContain(escapeXml(inboundCopy.en.noObjection))
    expect(sessionRow('call-retry')?.outcome).toBe('declined')
    const after = (await stateOf(f.daughter)).decisions[0]!
    expect(after.status).toBe('agreed')
    expect(after.versions[0]!.votes.filter((vote) => vote.memberId === f.objector.memberId)).toEqual([])
  })

  it('ignores out-of-order callbacks: a replayed PIN and a keypress at the speech step', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    const pinPath = gatherPath((await start('call-order')).body)!
    expect(pinPath).toBe(TURN(1))
    await turn('call-order', { Digits: pin })
    const repeatedPin = await replay(pinPath, 'call-order', { Digits: pin })
    expect(repeatedPin.body).toContain(escapeXml(f.planText))
    expect(repeatedPin.body).toContain(`action="${PUBLIC}${TURN(2)}"`)
    expect(sessionRow('call-order')).toMatchObject({ step: 'plan', turn: 2, pinTries: 0, turns: 1 })
    await turn('call-order', { Digits: '2' })
    const keypress = await turn('call-order', { Digits: '1' })
    expect(keypress.body).toContain(escapeXml(inboundCopy.en.silent))
    expect(keypress.body).toContain('inputType="speech"')
    const after = (await stateOf(f.daughter)).decisions[0]!
    expect(after.status).toBe('agreed')
    expect(after.versions[0]!.acknowledgements).toEqual([])
  })

  it('a replayed speech callback after the caller presses retry is not consumed as the new reason', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    await start('call-speech-replay')
    await turn('call-speech-replay', { Digits: pin })
    const speechPath = gatherPath((await turn('call-speech-replay', { Digits: '2' })).body)!
    expect(speechPath).toBe(TURN(3))
    await turn('call-speech-replay', { Speech: 'First reason' })
    expect(sessionRow('call-speech-replay')).toMatchObject({ step: 'confirm', turn: 4 })
    await turn('call-speech-replay', { Digits: '2' })
    expect(sessionRow('call-speech-replay')).toMatchObject({ step: 'speech', turn: 5, retries: 1 })

    // The earlier speech result arrives after the retry: it must not become the reason.
    const replayed = await replay(speechPath, 'call-speech-replay', { Speech: 'First reason' })
    expect(replayed.body).toContain(escapeXml(inboundCopy.en.speechPrompt))
    expect(replayed.body).toContain(`action="${PUBLIC}${TURN(5)}"`)
    expect(replayed.body).not.toContain('First reason')
    expect(sessionRow('call-speech-replay')).toMatchObject({ step: 'speech', turn: 5, retries: 1, strikes: 0 })
    expect(sessionRow('call-speech-replay')?.reason).toBeUndefined()

    await turn('call-speech-replay', { Speech: 'Second reason' })
    expect((await turn('call-speech-replay', { Digits: '1' })).body).toContain(escapeXml(inboundCopy.en.objected))
    const after = (await stateOf(f.daughter)).decisions[0]!
    expect(after.versions[1]!.reason).toBe('Second reason')
    expect(after.versions[0]!.votes.filter((vote) => vote.memberId === f.objector.memberId)).toEqual([
      expect.objectContaining({ choice: 'object', reason: 'Second reason' }),
    ])
  })

  it('an old plan keypress arriving at the read-back neither retries nor records anything', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    await start('call-old-plan')
    const planPath = gatherPath((await turn('call-old-plan', { Digits: pin })).body)!
    expect(planPath).toBe(TURN(2))
    await turn('call-old-plan', { Digits: '2' })
    await turn('call-old-plan', { Speech: 'Friday works' })
    expect(sessionRow('call-old-plan')).toMatchObject({ step: 'confirm', turn: 4, retries: 0 })

    // Valid for the plan (2 = object, 1 = heard), but the call is now at the read-back.
    const retry = await replay(planPath, 'call-old-plan', { Digits: '2' })
    expect(retry.body).toContain(escapeXml('You said: Friday works.'))
    expect(retry.body).toContain(`action="${PUBLIC}${TURN(4)}"`)
    const heard = await replay(planPath, 'call-old-plan', { Digits: '1' })
    expect(heard.body).toContain(escapeXml('You said: Friday works.'))
    expect(heard.body).not.toContain('<Hangup/>')
    expect(sessionRow('call-old-plan')).toMatchObject({ step: 'confirm', turn: 4, retries: 0, status: 'active' })

    const after = (await stateOf(f.daughter)).decisions[0]!
    expect(after.status).toBe('agreed')
    expect(after.versions).toHaveLength(1)
    expect(after.versions[0]!.acknowledgements).toEqual([])
    expect(after.versions[0]!.votes.filter((vote) => vote.memberId === f.objector.memberId)).toEqual([])

    // The caller's own answer at the read-back still counts, and the retry budget was not spent by the replay.
    expect((await turn('call-old-plan', { Digits: '2' })).body).toContain(escapeXml(inboundCopy.en.speechPrompt))
    expect(sessionRow('call-old-plan')).toMatchObject({ step: 'speech', retries: 1 })
  })

  it('keeps the open turn across a restart, so a replay after restart is still refused', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    const pinPath = gatherPath((await start('call-restart')).body)!
    await turn('call-restart', { Digits: pin })
    await context.app.close()
    db.close()
    await build()
    expect(sessionRow('call-restart')).toMatchObject({ step: 'plan', turn: 2 })
    expect((await replay(pinPath, 'call-restart', { Digits: pin })).body).toContain(escapeXml(f.planText))
    expect(sessionRow('call-restart')).toMatchObject({ step: 'plan', turn: 2, pinTries: 0 })
    expect((await turn('call-restart', { Digits: '2' })).body).toContain(escapeXml(inboundCopy.en.speechPrompt))
  })

  it('hangs up after repeated silence and records nothing', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    await start('call-silent')
    await turn('call-silent', { Digits: pin })
    await turn('call-silent', { Digits: '2' })
    await turn('call-silent', { Speech: '' })
    await turn('call-silent', { Speech: '' })
    const last = await turn('call-silent', { Speech: '' })
    expect(last.body).toContain('<Hangup/>')
    expect(sessionRow('call-silent')?.outcome).toBe('silent')
    expect((await stateOf(f.daughter)).decisions[0]!.versions).toHaveLength(1)
  })

  it('bounds the call lifetime: a confirmation after ten minutes is refused', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    await start('call-slow')
    await turn('call-slow', { Digits: pin })
    await turn('call-slow', { Digits: '2' })
    await turn('call-slow', { Speech: 'Too late' })
    clock += TEN_MINUTES + 1000
    const result = await turn('call-slow', { Digits: '1' })
    expect(result.body).toContain(escapeXml(inboundCopy.en.limit))
    expect(sessionRow('call-slow')?.outcome).toBe('expired')
    expect((await stateOf(f.daughter)).decisions[0]!.versions).toHaveLength(1)
  })

  it('closes a session on the signed hangup callback and then only says goodbye', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    await start('call-drop')
    await turn('call-drop', { Digits: pin })
    expect((await hangup('call-drop')).status).toBe(200)
    expect(sessionRow('call-drop')?.outcome).toBe('hangup')
    const late = await turn('call-drop', { Digits: '1' })
    expect(late.body).toContain(escapeXml(inboundCopy.en.goodbye))
    expect((await stateOf(f.daughter)).decisions[0]!.versions[0]!.acknowledgements).toEqual([])
  })

  it('answers a provider failure with a spoken goodbye and does not leak the caller input', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    const logged: unknown[][] = []
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { logged.push(args) })
    vi.spyOn(context.service, 'inboundTurn').mockImplementation(() => {
      throw new Error(`unexpected state for ${pin}`)
    })
    const result = await turn('call-fail', { Digits: pin })
    expect(result.status).toBe(200)
    expect(result.body).toContain(escapeXml(inboundCopy.en.failure))
    expect(result.body).toContain('<Hangup/>')
    expect(JSON.stringify(logged)).not.toContain(pin)
  })
})

describe('signed inbound negative controls', () => {
  it('rejects unsigned, tampered, wrong-token and V1-only callbacks and creates no call state', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    const params = base('call-forged', { Event: 'StartApp' })

    const unsigned = await context.app.inject({
      method: 'POST',
      url: ANSWER,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams(params).toString(),
    })
    expect(unsigned.statusCode).toBe(403)

    expect((await callback(ANSWER, params, { token: 'attacker-token' })).status).toBe(403)
    expect((await callback(ANSWER, { ...params, Digits: pin }, { signedParams: params })).status).toBe(403)
    expect((await callback(ANSWER, params, { headers: { 'x-vobiz-signature-v3': undefined, 'x-vobiz-signature-v3-nonce': undefined } })).status).toBe(403)
    expect((await callback(ANSWER, params, { headers: { 'x-vobiz-signature-v3-nonce': 'bad nonce!' } })).status).toBe(403)
    expect((await callback(HANGUP, base('call-forged', { Event: 'Hangup' }), { token: 'attacker-token' })).status).toBe(403)

    expect(sessionRow('call-forged')).toBeUndefined()
    expect((await stateOf(f.daughter)).decisions[0]!.versions).toHaveLength(1)
  })

  it('does not accept a signed turn callback that is posted to another turn path', async () => {
    const f = await agreedFixture()
    const { pin } = (await issuePin(f.objector, f.decision.id)).data as DialInPin
    await start('call-moved')
    await turn('call-moved', { Digits: pin })
    // Signed for turn 2 (plan), then re-posted to turn 4 (read-back): the path is covered by the signature.
    const signed = signVobizCallback({ authToken: TOKEN, url: `${PUBLIC}${TURN(2)}`, params: base('call-moved', { Digits: '2' }), nonce: 'moved-1' })
    const moved = await context.app.inject({
      method: 'POST',
      url: TURN(4),
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...signed },
      payload: new URLSearchParams(base('call-moved', { Digits: '2' })).toString(),
    })
    expect(moved.statusCode).toBe(403)
    expect(sessionRow('call-moved')).toMatchObject({ step: 'plan', turn: 2, retries: 0 })
  })

  it('a turn callback for a call that was never opened creates nothing', async () => {
    const result = await callback(TURN(1), base('call-unopened', { Digits: '1' }))
    expect(result.status).toBe(200)
    expect(result.body).toContain(escapeXml(inboundCopy.en.failure))
    expect(sessionRow('call-unopened')).toBeUndefined()
  })

  it('accepts a callback signed with the V2 nonce header instead of V3', async () => {
    const params = base('call-v2', { Event: 'StartApp' })
    const body = new URLSearchParams(params).toString()
    const v1 = signVobizCallback({ authToken: TOKEN, url: `${PUBLIC}${ANSWER}`, params, nonce: 'v2-nonce-1' })['x-vobiz-signature']!
    const v2 = createHmac('sha256', TOKEN).update(`${PUBLIC}${ANSWER}v2-nonce-1`).digest('base64')
    const response = await context.app.inject({
      method: 'POST',
      url: ANSWER,
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-vobiz-signature': v1,
        'x-vobiz-signature-v2': v2,
        'x-vobiz-signature-v2-nonce': 'v2-nonce-1',
      },
      payload: body,
    })
    expect(response.statusCode).toBe(200)
    expect(response.body).toContain('<Gather')
  })

  it('answers an unknown number with a goodbye and creates no session', async () => {
    const result = await callback(ANSWER, { CallUUID: 'call-wrong', From: CALLER, To: '+910000000000', Event: 'StartApp' })
    expect(result.status).toBe(200)
    expect(result.body).toContain(escapeXml(inboundCopy.en.wrongNumber))
    expect(sessionRow('call-wrong')).toBeUndefined()
  })

  it('refuses PINs for unauthenticated, unagreed, outdated and unknown-decision requests', async () => {
    const f = await agreedFixture()
    expect((await send('POST', `/decisions/${f.decision.id}/dial-in-pin`, {})).status).toBe(401)

    const open = (await stateOf(f.daughter)).decisions[3]!
    expect(open.status).toBe('open')
    expect((await issuePin(f.daughter, open.id)).status).toBe(409)
    expect((await issuePin(f.objector, f.decision.id, f.version + 1)).status).toBe(409)
    expect((await send('POST', `/decisions/${'missing'}/dial-in-pin`, {}, f.objector.token)).status).toBe(404)
    expect((await send('POST', `/decisions/${f.decision.id}/dial-in-pin`, { version: 0 }, f.objector.token)).status).toBe(400)
  })

  it('refuses a PIN to a member who joined after the decision was proposed', async () => {
    const admin = (await send('POST', '/groups', { groupName: 'Trip', name: 'Asha', language: 'en' })).data as Session
    expect((await say(admin, "Let's meet on Friday.", { kind: 'proposal', affectedMemberIds: [] })).status).toBe(200)
    const [decision] = (await stateOf(admin)).decisions
    expect(decision!.status).toBe('agreed')
    const { inviteCode } = (await stateOf(admin)).group
    const late = (await send('POST', '/join', { inviteCode, name: 'Ben', language: 'en' })).data as Session
    expect((await issuePin(late, decision!.id)).status).toBe(403)
  })

  it('keeps the feature off, with no dial-in number, when inbound Vobiz is not configured', async () => {
    await context.app.close()
    db.close()
    await build(false, 'plain.db')
    const f = await agreedFixture()
    expect((await stateOf(f.objector)).dialInNumber).toBeUndefined()
    expect((await issuePin(f.objector, f.decision.id)).status).toBe(409)
    expect((await start('call-off')).status).toBe(404)
  })
})
