import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { interpret, type AiConfig } from '../adapters/interpreter'
import type { OpenRouterConfig } from '../adapters/openrouter'
import { MAX_SPEECH_LENGTH, SPEECH_VOICE, SarvamError, speakWithSarvam, synthesizeWithSarvam, transcribeWithSarvam } from '../adapters/sarvam'
import { translate } from '../adapters/translate'
import { transcribeWithWispr } from '../adapters/wispr'
import {
  INBOUND_CALL_TTL_MS,
  INBOUND_MAX_PIN_TRIES,
  INBOUND_MAX_RETRIES,
  INBOUND_MAX_STRIKES,
  INBOUND_MAX_TURNS,
  INBOUND_PIN_TTL_MS,
  inboundCopy,
  normalizeReason,
  speakLanguageOf,
  type InboundTurn,
} from '../calls/inbound'
import { ivrDigit, ivrPrompt, type IvrResult } from '../calls/ivr'
import { generatePin, isPinShape, newPinSalt, pinDigest, pinMatches } from '../calls/pin'
import { MAX_ATTEMPTS, dueCalls, isQuietHours, planCalls, timedOut } from '../calls/policy'
import { callScripts } from '../calls/scripts'
import { canSpeak, isE164, startVobizCall } from '../calls/vobiz'
import { demoMembers, demoMessages } from '../demo/family'
import { addDependency, dependenciesSettled } from '../engine/dependencies'
import {
  acknowledge,
  agree,
  currentVersion,
  findDecision,
  object,
  propose,
  reopen,
  revise,
  unacknowledgedMemberIds,
  withdraw,
} from '../engine/engine'
import type { Decision } from '../engine/types'
import {
  LANGUAGES,
  type ConfirmBody,
  type DecisionView,
  type DialInPin,
  type DraftResult,
  type GroupState,
  type IntegrationView,
  type Language,
  type MessageView,
  type Session,
  type SettingKey,
  type Suggestion,
} from '../shared/api'
import { createSecretBox, isSealed } from './access'
import { transaction } from './db'
import { HttpError, badRequest, conflict, forbidden, notFound } from './errors'
import {
  createStore,
  type CallRow,
  type DialInCallRow,
  type DialInPinRow,
  type MemberRow,
  type MessageRow,
  type StoredDecision,
} from './store'

export type ServiceOptions = {
  db: DatabaseSync
  dataDir: string
  anthropicApiKey?: string
  sarvamApiKey?: string
  sarvamFetch?: typeof fetch
  publicBaseUrl?: string
  // Inbound Vobiz dial-in. Needs publicBaseUrl as well; the auth token verifies callbacks.
  vobizInbound?: { number: string; authToken: string }
  // Public sign-up mode. Team-wide provider keys, the shared dial-in line and real outgoing calls are all
  // switched off; groups use only keys they saved themselves, sealed at rest with this 32-byte key.
  publicMode?: { groupKeysEncryptionKey: Buffer }
  callDelayMs?: number
  fetchImpl?: typeof fetch
  now?: () => Date
  onChange?: (groupId: string) => void
  isOnline?: (memberId: string) => boolean
}

// `turn` is the number of the Gather being answered; undefined for the answer URL, which opens the call.
export type InboundInput = { callUuid: string; event: string; to: string; digits: string; speech: string; turn?: number }

const MAX_MEMBERS = 30
const MAX_DEMOS_PER_ACCOUNT = 5
const SECRET_SETTINGS: SettingKey[] = ['wispr_api_key', 'anthropic_api_key', 'sarvam_api_key', 'openrouter_api_key', 'vobiz_auth_id', 'vobiz_auth_token']
const SIMULATED_RING_MS = 15 * 60 * 1000

export function createService(options: ServiceOptions) {
  const { db, dataDir, publicBaseUrl } = options
  const store = createStore(db)
  const audioDir = join(dataDir, 'audio')
  const speechDir = join(dataDir, 'speech')
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? (() => new Date())
  const stamp = () => now().toISOString()
  const changed = (groupId: string) => options.onChange?.(groupId)
  const isOnline = options.isOnline ?? (() => false)
  const callDelayMs = options.callDelayMs ?? 4000
  const starting = new Set<string>()

  let transcriptionsInFlight = 0
  const speechCache = new Map<string, { audios: string[]; expires: number }>()
  const speechPending = new Map<string, Promise<{ audios: string[] }>>()
  let speechCacheBytes = 0
  const publicMode = Boolean(options.publicMode)
  const secretBox = options.publicMode ? createSecretBox(options.publicMode.groupKeysEncryptionKey) : undefined
  const sarvamEnvKey = publicMode ? undefined : options.sarvamApiKey?.trim()
  const sarvamFetch = options.sarvamFetch ?? fetchImpl

  const audioPath = (messageId: string) => join(audioDir, `${messageId}.wav`)

  // Saved values for a group, readable. A sealed value that cannot be opened (no key, wrong key, moved to
  // another group) counts as not set and is never returned as text. Older plaintext values still work.
  function savedSettings(groupId: string): Partial<Record<SettingKey, string>> {
    const result: Partial<Record<SettingKey, string>> = {}
    for (const [key, value] of Object.entries(store.settings(groupId)) as [SettingKey, string][]) {
      if (!isSealed(value)) result[key] = value
      else {
        const opened = secretBox?.open(groupId, key, value)
        if (opened) result[key] = opened
      }
    }
    return result
  }

  // Public mode never merges the deployment's own keys, so team credentials cannot serve a public group.
  function settingsOf(groupId: string) {
    return {
      ...savedSettings(groupId),
      ...(!publicMode && options.anthropicApiKey?.trim() ? { anthropic_api_key: options.anthropicApiKey.trim() } : {}),
      ...(sarvamEnvKey ? { sarvam_api_key: sarvamEnvKey } : {}),
    }
  }

  // The deployment key (SARVAM_API_KEY) wins over a key saved for the group.
  const sarvamKeyOf = (groupId: string) => settingsOf(groupId).sarvam_api_key?.trim() || undefined

  function openRouter(groupId: string): OpenRouterConfig | undefined {
    const settings = settingsOf(groupId)
    if (!settings.openrouter_api_key) return undefined
    return {
      apiKey: settings.openrouter_api_key,
      model: settings.openrouter_model,
      fetchImpl,
    }
  }

  // Language-model providers for this group: OpenRouter first, Anthropic second, local rules last.
  function aiOf(groupId: string): AiConfig {
    return { openrouter: openRouter(groupId), anthropicApiKey: settingsOf(groupId).anthropic_api_key }
  }

  async function speechFile(
    groupId: string,
    text: string,
    language: Language,
    sampleRate: 8000 | 24000,
  ): Promise<{ name: string; audio: Buffer }> {
    const apiKey = sarvamKeyOf(groupId)
    if (!apiKey) throw conflict('Sarvam key not set')
    const name = createHash('sha256')
      .update(JSON.stringify([groupId, text, language, sampleRate, SPEECH_VOICE]))
      .digest('hex')
    const path = join(speechDir, groupId, `${name}.wav`)
    const cached = await readFile(path).catch(() => undefined)
    if (cached) return { name, audio: cached }
    const audio = await speakWithSarvam({ text, language, apiKey, sampleRate, fetchImpl: sarvamFetch }).catch(
      () => {
        throw new HttpError(502, 'Sarvam could not speak this right now')
      },
    )
    await mkdir(join(speechDir, groupId), { recursive: true })
    await writeFile(path, audio)
    return { name, audio }
  }

  async function callAudioUrl(
    groupId: string,
    text: string,
    language: Language,
  ): Promise<string | undefined> {
    const config = vobizConfig(groupId)
    if (!config || !text) return undefined
    try {
      const { name } = await speechFile(groupId, text, language, 8000)
      return `${config.baseUrl}/api/call-audio/${groupId}/${name}.wav`
    } catch {
      return undefined
    }
  }

  // Real outgoing calls dial numbers anyone in a public group typed in, so they stay off in public mode.
  function vobizConfig(groupId: string) {
    if (publicMode) return undefined
    const settings = settingsOf(groupId)
    const authId = settings.vobiz_auth_id
    const authToken = settings.vobiz_auth_token
    const from = settings.vobiz_from_number
    if (!authId || !authToken || !from || !publicBaseUrl) return undefined
    return { authId, authToken, from, baseUrl: publicBaseUrl.replace(/\/+$/, '') }
  }

  function providerOf(groupId: string): 'simulated' | 'vobiz' {
    return !store.group(groupId)?.isDemo && vobizConfig(groupId) ? 'vobiz' : 'simulated'
  }

  function integrations(groupId: string): IntegrationView[] {
    const settings = settingsOf(groupId)
    const missing = (...keys: SettingKey[]) => keys.filter((key) => !settings[key]) as string[]
    const build = (id: IntegrationView['id'], absent: string[]) => ({
      id,
      ready: absent.length === 0,
      missing: absent,
    })
    return [
      build('sarvam', sarvamKeyOf(groupId) ? [] : ['sarvam_api_key']),
      build('wispr', missing('wispr_api_key')),
      build('llm', missing('anthropic_api_key')),
      build('openrouter', missing('openrouter_api_key')),
      build('vobiz', publicMode ? ['unavailable'] : [
        ...missing('vobiz_auth_id', 'vobiz_auth_token', 'vobiz_from_number'),
        ...(publicBaseUrl ? [] : ['PUBLIC_BASE_URL']),
      ]),
    ]
  }

  function sessionFor(member: MemberRow): Session {
    const group = store.group(member.groupId)
    if (!group) throw notFound('Group not found')
    return {
      token: store.createSession(member.id),
      groupId: group.id,
      memberId: member.id,
      profileId: member.profileId,
      name: member.name,
      language: member.language,
      groupName: group.name,
    }
  }

  function textIn(
    groupId: string,
    text: string,
    from: Language,
    to: Language,
  ): { text: string; language: Language } {
    const translated = from === to ? text : store.translations(groupId, text)[to]
    return translated ? { text: translated, language: to } : { text, language: from }
  }

  async function ensureTranslations(groupId: string, text: string, from: Language): Promise<void> {
    const known = store.translations(groupId, text)
    const targets = LANGUAGES.filter((language) => language !== from && !known[language])
    if (targets.length === 0) return
    const result = await translate(text, from, targets, aiOf(groupId))
    if (Object.keys(result).length === 0) return
    store.saveTranslations(groupId, text, result)
    changed(groupId)
  }

  function translateLater(groupId: string, text: string, from: Language): void {
    ensureTranslations(groupId, text, from).catch(() => undefined)
  }

  async function translateHistory(groupId: string): Promise<void> {
    const texts = new Map<string, Language>()
    for (const { decision, languages } of loadDecisions(groupId)) {
      const language = languages.at(-1)
      if (language) texts.set(currentVersion(decision).text, language)
    }
    for (const message of store.messages(groupId, '').slice(-50)) {
      if (message.status === 'posted') texts.set(message.text, message.language)
    }
    for (const [text, language] of texts) await ensureTranslations(groupId, text, language)
  }

  function loadDecisions(groupId: string): StoredDecision[] {
    return store.decisions(groupId)
  }

  function persist(
    before: StoredDecision[],
    after: Decision[],
    language: Language,
    primaryId: string,
  ): void {
    for (const decision of after) {
      const previous = before.find((entry) => entry.decision.id === decision.id)
      if (previous?.decision === decision) continue
      const inherited = previous?.languages.at(-1) ?? language
      store.saveDecision(decision, decision.id === primaryId ? language : inherited)
    }
  }

  function deliver(groupId: string): void {
    const at = now()
    const iso = at.toISOString()
    const stored = loadDecisions(groupId)
    const decisions = stored.map((entry) => entry.decision)
    const members = store.members(groupId)

    for (const decision of decisions) {
      const version = currentVersion(decision)
      if (decision.status === 'agreed' && dependenciesSettled(decision, decisions)) {
        for (const memberId of unacknowledgedMemberIds(decision)) {
          store.notify(groupId, {
            memberId,
            decisionId: decision.id,
            version: version.number,
            kind: 'agreed',
            createdAt: iso,
          })
        }
      }
      if (decision.status === 'reopened') {
        for (const memberId of version.affectedMemberIds) {
          store.notify(groupId, {
            memberId,
            decisionId: decision.id,
            version: version.number,
            kind: 'reopened',
            createdAt: iso,
          })
        }
      }
    }

    const provider = providerOf(groupId)
    const calls = store.calls(groupId)
    const plan = planCalls({
      decisions,
      members,
      calls,
      now: at,
      provider,
      initialDelayMs: provider === 'vobiz' ? Math.max(callDelayMs, 15000) : callDelayMs,
    })

    for (const id of plan.cancel) {
      const call = calls.find((entry) => entry.id === id)
      if (call) store.updateCall({ ...call, status: 'cancelled', step: 'done', updatedAt: iso })
    }
    for (const call of plan.create) {
      const member = members.find((entry) => entry.id === call.memberId)
      const entry = stored.find((item) => item.decision.id === call.decisionId)
      if (!member || !entry) continue
      store.insertCall({
        ...call,
        id: randomUUID(),
        groupId,
        status: 'queued',
        step: 'identity',
        prompt: '',
        updatedAt: iso,
      })
    }
    for (const entry of plan.exhausted) {
      store.notify(groupId, { ...entry, kind: 'call_failed', createdAt: iso })
    }
  }

  function commit<T>(groupId: string, action: () => T): T {
    const result = transaction(db, () => {
      const value = action()
      deliver(groupId)
      return value
    })
    changed(groupId)
    return result
  }

  function ownDecision(groupId: string, id: string): Decision {
    const entry = loadDecisions(groupId).find((item) => item.decision.id === id)
    if (!entry) throw notFound('Decision not found')
    return entry.decision
  }

  function castVote(
    member: MemberRow,
    decisionId: string,
    choice: 'agree' | 'object',
    version: number | undefined,
    spokenReason?: string,
  ): void {
    const stored = loadDecisions(member.groupId)
    const decisions = stored.map((entry) => entry.decision)
    const decision = decisions.find((entry) => entry.id === decisionId)
    if (!decision) throw notFound('Decision not found')
    if (decision.status === 'withdrawn') throw conflict('This decision was withdrawn')
    const current = currentVersion(decision)
    if (version !== undefined && version !== current.number) {
      throw conflict('This decision has changed. Please check it again.')
    }
    if (!current.eligibleMemberIds.includes(member.id)) {
      throw forbidden('You joined after this decision was proposed')
    }
    const at = stamp()
    const after =
      choice === 'agree'
        ? decisions.map((entry) => (entry.id === decisionId ? agree(entry, member.id, at) : entry))
        : object(decisions, decisionId, member.id, at, spokenReason)
    const language = stored.find((entry) => entry.decision.id === decisionId)?.languages.at(-1)
    persist(stored, after, language ?? member.language, decisionId)
    store.event(
      member.groupId,
      member.id,
      choice,
      { decisionId, version: current.number, ...(spokenReason ? { reason: spokenReason } : {}) },
      at,
    )
  }

  function applyConfirmation(member: MemberRow, message: MessageRow, body: ConfirmBody): void {
    const groupId = member.groupId
    const at = stamp()
    const members = store.members(groupId)
    const memberIds = members.map((entry) => entry.id)
    const stored = loadDecisions(groupId)
    const decisions = stored.map((entry) => entry.decision)
    const known = new Set(decisions.map((entry) => entry.id))

    if (body.affectedMemberIds.some((id) => !memberIds.includes(id))) {
      throw badRequest('Unknown member')
    }
    if (body.dependsOn.some((id) => !known.has(id))) throw badRequest('Unknown dependency')
    if (body.targetDecisionId && !known.has(body.targetDecisionId)) {
      throw notFound('Decision not found')
    }

    let decisionId = body.targetDecisionId

    if (body.kind === 'agree' || body.kind === 'object') {
      if (!decisionId) throw badRequest('Choose a decision')
      castVote(member, decisionId, body.kind, undefined)
    } else if (body.kind === 'change') {
      if (!decisionId) throw badRequest('Choose a decision')
      const target = findDecision(decisions, decisionId)
      if (target.status === 'withdrawn') throw conflict('This decision was withdrawn')
      const language =
        stored.find((entry) => entry.decision.id === decisionId)?.languages.at(-1) ??
        message.language
      let after = reopen(decisions, decisionId, currentVersion(target).text, body.text, at)
      if (currentVersion(target).eligibleMemberIds.includes(member.id)) {
        after = object(after, decisionId, member.id, at)
      }
      persist(stored, after, language, decisionId)
    } else if (body.kind === 'proposal' || body.kind === 'commitment') {
      const proposal = {
        id: decisionId ?? randomUUID(),
        groupId,
        proposerId: member.id,
        text: body.text,
        affectedMemberIds: body.affectedMemberIds,
        createdAt: at,
      }
      if (decisionId) {
        const target = findDecision(decisions, decisionId)
        if (target.status === 'withdrawn') throw conflict('This decision was withdrawn')
        persist(
          stored,
          revise(decisions, proposal, memberIds, body.text),
          message.language,
          decisionId,
        )
      } else {
        decisionId = proposal.id
        const created = propose(proposal, memberIds)
        const after = body.dependsOn.reduce(
          (list, dependency) => addDependency(list, proposal.id, dependency),
          [...decisions, created],
        )
        const decision = findDecision(after, proposal.id)
        store.insertDecision(decision, member.id, at)
        store.saveDecision(decision, message.language)
      }
    } else {
      decisionId = undefined
    }

    store.postMessage(message.id, body.kind, body.text, decisionId)
    store.event(groupId, member.id, body.kind, { messageId: message.id, decisionId }, at)
  }

  const inbound = !publicMode && options.vobizInbound && publicBaseUrl
    ? {
        number: options.vobizInbound.number,
        authToken: options.vobizInbound.authToken,
        baseUrl: publicBaseUrl.replace(/\/+$/, ''),
      }
    : undefined

  function memberIn(groupId: string, memberId: string): MemberRow | undefined {
    return store.members(groupId).find((entry) => entry.id === memberId)
  }

  // A decision is open for dial-in only while it is agreed with settled dependencies,
  // the expected version is still current, and the member is eligible to vote on it.
  function liveDecision(groupId: string, memberId: string, decisionId: string, version: number): StoredDecision | undefined {
    const stored = loadDecisions(groupId)
    const entry = stored.find((item) => item.decision.id === decisionId)
    if (!entry) return undefined
    const { decision } = entry
    const current = currentVersion(decision)
    if (decision.status !== 'agreed' || current.number !== version) return undefined
    if (!dependenciesSettled(decision, stored.map((item) => item.decision))) return undefined
    if (!current.eligibleMemberIds.includes(memberId)) return undefined
    return entry
  }

  function issueDialInPin(member: MemberRow, decisionId: string, version: number | undefined): DialInPin {
    if (!inbound) throw conflict('Phone entry is not set up on this server yet')
    const stored = loadDecisions(member.groupId)
    const entry = stored.find((item) => item.decision.id === decisionId)
    if (!entry) throw notFound('Decision not found')
    const { decision } = entry
    const current = currentVersion(decision)
    if (decision.status === 'withdrawn') throw conflict('This decision was withdrawn')
    if (decision.status !== 'agreed') throw conflict('Phone entry opens once this decision is agreed')
    if (version !== undefined && version !== current.number) {
      throw conflict('This decision has changed. Please check it again.')
    }
    if (!dependenciesSettled(decision, stored.map((item) => item.decision))) {
      throw conflict('Wait until the decisions this one depends on are agreed')
    }
    if (!current.eligibleMemberIds.includes(member.id)) {
      throw forbidden('You joined after this decision was proposed')
    }
    const at = now()
    const iso = at.toISOString()
    const open = store.openDialInPins(iso)
    let pin = generatePin()
    while (open.some((row) => pinMatches(row, pin))) pin = generatePin()
    const salt = newPinSalt()
    const expiresAt = new Date(at.getTime() + INBOUND_PIN_TTL_MS).toISOString()
    // Reissuing closes any earlier PIN for this member and decision. The PIN itself is never logged or stored.
    transaction(db, () => {
      store.closeDialInPins(member.id, decisionId, iso)
      store.insertDialInPin({
        id: randomUUID(),
        groupId: member.groupId,
        memberId: member.id,
        decisionId,
        version: current.number,
        salt,
        digest: pinDigest(salt, pin),
        expiresAt,
        createdAt: iso,
      })
      store.event(member.groupId, member.id, 'dial_in_pin', { decisionId, version: current.number }, iso)
    })
    return { pin, expiresAt }
  }

  function dialInPlanText(session: DialInCallRow): string {
    const entry = loadDecisions(session.groupId ?? '').find((item) => item.decision.id === session.decisionId)
    if (!entry) return ''
    return textIn(session.groupId ?? '', currentVersion(entry.decision).text, entry.languages.at(-1) ?? 'en', session.language).text
  }

  function dialInPrompt(session: DialInCallRow, prefix = ''): InboundTurn {
    const copy = inboundCopy[session.language]
    const turn = session.turn
    if (session.step === 'pin') return { kind: 'pin', say: `${prefix}${inboundCopy.en.pinPrompt}`, turn }
    if (session.step === 'plan') {
      return { kind: 'dtmf', digits: 1, language: session.language, say: prefix + copy.plan(dialInPlanText(session)), turn }
    }
    if (session.step === 'speech') return { kind: 'speech', language: session.language, say: prefix + copy.speechPrompt, turn }
    return { kind: 'dtmf', digits: 1, language: session.language, say: prefix + copy.readBack(session.reason ?? ''), turn }
  }

  function sameDialledNumber(dialled: string, configured: string): boolean {
    if (!dialled) return true
    return dialled.replace(/\D/g, '') === configured.replace(/\D/g, '')
  }

  // One callback from Vobiz. Only the Gather that is currently open (session.turn) can advance
  // the call. A late, replayed or duplicated callback re-asks the open question and changes
  // nothing, so an old plan keypress cannot trigger a retry and an old speech result cannot
  // be consumed after the caller has moved on. Nothing is recorded until the objection is
  // confirmed with 1 on the read-back.
  function inboundTurn(input: InboundInput): InboundTurn {
    if (!inbound) throw notFound('Not found')
    if (!sameDialledNumber(input.to, inbound.number)) {
      return { kind: 'hangup', say: inboundCopy.en.wrongNumber, language: 'en' }
    }
    const effect: { groupId?: string } = {}
    const handle = (): InboundTurn => {
      const at = now()
      const iso = at.toISOString()
      const existing = store.dialInCall(input.callUuid)
      if (!existing) {
        // Only the answer URL opens a call. A turn callback for an unknown call creates nothing.
        if (input.turn !== undefined) return { kind: 'hangup', say: inboundCopy.en.failure, language: 'en' }
        const opened: DialInCallRow = {
          callUuid: input.callUuid,
          language: 'en',
          step: 'pin',
          status: 'active',
          turn: 1,
          pinTries: 0,
          strikes: 0,
          retries: 0,
          turns: 0,
          startedAt: iso,
          expiresAt: new Date(at.getTime() + INBOUND_CALL_TTL_MS).toISOString(),
          updatedAt: iso,
        }
        store.insertDialInCall(opened)
        return dialInPrompt(opened)
      }
      const session = existing
      const save = () => store.updateDialInCall({ ...session, updatedAt: iso })
      const end = (outcome: string, say: string): InboundTurn => {
        session.status = 'done'
        session.step = 'done'
        session.outcome = outcome
        save()
        return { kind: 'hangup', say, language: session.language }
      }
      // The answered Gather is spent, so the next prompt is a new turn with its own path.
      const reprompt = (prefix: string): InboundTurn => {
        session.turn += 1
        save()
        return dialInPrompt(session, prefix)
      }
      const strike = (prefix: string): InboundTurn => {
        session.strikes += 1
        if (session.strikes > INBOUND_MAX_STRIKES) return end('silent', inboundCopy[session.language].goodbye)
        return reprompt(`${prefix} `)
      }

      if (session.status === 'done') {
        return { kind: 'hangup', say: inboundCopy[session.language].goodbye, language: session.language }
      }
      // Stale, replayed or duplicate: the answer URL on an open call, or a turn that is no longer open.
      // Nothing is read or changed; the open question is asked again on its current path.
      if (input.turn !== session.turn) return dialInPrompt(session)
      if (at.getTime() >= Date.parse(session.expiresAt)) return end('expired', inboundCopy[session.language].limit)
      session.turns += 1
      if (session.turns > INBOUND_MAX_TURNS) return end('limit', inboundCopy[session.language].limit)

      const digits = input.digits.trim()
      const spoken = normalizeReason(input.speech)
      if (session.step === 'pin') {
        if (!digits) return strike(inboundCopy.en.silent)
        const match = isPinShape(digits)
          ? store.openDialInPins(iso).find((row) => pinMatches(row, digits))
          : undefined
        if (!match) {
          session.pinTries += 1
          if (session.pinTries >= INBOUND_MAX_PIN_TRIES) return end('pin_locked', inboundCopy.en.pinLocked)
          return reprompt(`${inboundCopy.en.pinWrong} `)
        }
        // One-time use: the PIN is closed on the first match, whatever the decision's state now is.
        store.closeDialInPin(match.id, iso)
        const member = memberIn(match.groupId, match.memberId)
        session.groupId = match.groupId
        session.memberId = match.memberId
        session.decisionId = match.decisionId
        session.version = match.version
        session.pinId = match.id
        session.language = speakLanguageOf(member?.language ?? 'en')
        if (!member || !liveDecision(match.groupId, match.memberId, match.decisionId, match.version)) {
          return end('stale', inboundCopy[session.language].stale)
        }
        session.step = 'plan'
        session.strikes = 0
        return reprompt('')
      }

      if (!session.groupId || !session.memberId || !session.decisionId || session.version === undefined) {
        return end('failure', inboundCopy[session.language].failure)
      }
      const { groupId, memberId, decisionId, version } = session
      const member = memberIn(groupId, memberId)
      if (!member || !liveDecision(groupId, memberId, decisionId, version)) {
        return end('stale', inboundCopy[session.language].stale)
      }
      const copy = inboundCopy[session.language]

      if (session.step === 'plan') {
        if (digits === '1') {
          recordAcknowledgement(member, decisionId, version, 'call')
          effect.groupId = groupId
          return end('acknowledged', copy.heard)
        }
        if (digits === '2') {
          session.step = 'speech'
          session.strikes = 0
          return reprompt('')
        }
        return strike(digits ? copy.invalid : copy.silent)
      }

      if (session.step === 'speech') {
        if (!spoken) return strike(copy.silent)
        session.reason = spoken
        session.step = 'confirm'
        session.strikes = 0
        return reprompt('')
      }

      // confirm: the read-back is the only point where the objection changes anything.
      if (digits === '1') {
        if (!session.reason) return end('failure', copy.failure)
        castVote(member, decisionId, 'object', version, session.reason)
        effect.groupId = groupId
        return end('objected', copy.objected)
      }
      if (digits === '2') {
        if (session.retries >= INBOUND_MAX_RETRIES) return end('declined', copy.noObjection)
        session.retries += 1
        session.step = 'speech'
        session.reason = undefined
        session.strikes = 0
        return reprompt('')
      }
      return strike(digits ? copy.invalid : copy.silent)
    }

    const turn = transaction(db, () => {
      const result = handle()
      if (effect.groupId) deliver(effect.groupId)
      return result
    })
    if (effect.groupId) changed(effect.groupId)
    return turn
  }

  function hangUpInbound(callUuid: string): void {
    transaction(db, () => {
      const session = store.dialInCall(callUuid)
      if (!session || session.status === 'done') return
      store.updateDialInCall({ ...session, status: 'done', step: 'done', outcome: 'hangup', updatedAt: stamp() })
    })
  }

  function viewMessage(row: MessageRow): MessageView {
    const { groupId, ...view } = row
    return { ...view, translations: store.translations(groupId, row.text) }
  }

  function decisionViews(groupId: string): DecisionView[] {
    const stored = loadDecisions(groupId)
    const links = store.decisionMessages(groupId)
    return stored.map(({ decision, authorId, languages }) => ({
      ...decision,
      authorId,
      language: languages.at(-1) ?? 'en',
      translations: store.translations(groupId, currentVersion(decision).text),
      messageIds: links.filter((link) => link.decisionId === decision.id).map((link) => link.id),
      waitingOn: decision.dependsOn.filter(
        (id) => stored.find((entry) => entry.decision.id === id)?.decision.status !== 'agreed',
      ),
      unacknowledged: unacknowledgedMemberIds(decision),
    }))
  }

  function state(member: MemberRow): GroupState {
    const group = store.group(member.groupId)
    if (!group) throw notFound('Group not found')
    const { groupId: _groupId, ...me } = member
    return {
      group,
      me: { ...me, online: true },
      members: store.members(group.id).map(({ phone, groupId: _id, ...entry }) => ({
        ...entry,
        hasPhone: Boolean(phone),
        online: isOnline(entry.id),
      })),
      messages: store.messages(group.id, member.id).map(viewMessage),
      decisions: decisionViews(group.id),
      calls: store
        .calls(group.id)
        .slice(-60)
        .map(({ groupId: _id, ...call }) => ({
          ...call,
          prompt: call.provider === 'simulated' && call.status === 'answered' ? call.prompt : '',
        })),
      notifications: store.notifications(member.id),
      integrations: integrations(group.id),
      ...(inbound ? { dialInNumber: inbound.number } : {}),
    }
  }

  function callContext(call: CallRow) {
    const member = store.members(call.groupId).find((entry) => entry.id === call.memberId)
    const entry = loadDecisions(call.groupId).find((item) => item.decision.id === call.decisionId)
    if (!member || !entry) throw notFound('Call not found')
    const version = entry.decision.versions.find((item) => item.number === call.version)
    const index = entry.decision.versions.findIndex((item) => item.number === call.version)
    const from = entry.languages[index] ?? 'en'
    const spoken = textIn(call.groupId, version?.text ?? '', from, member.language)
    return {
      member,
      decision: entry.decision,
      input: {
        step: call.step,
        memberName: member.name,
        language: member.language,
        decisionText: spoken.text,
      },
    }
  }

  function groupCall(groupId: string, id: string): CallRow {
    const call = store.call(id)
    if (!call || call.groupId !== groupId) throw notFound('Call not found')
    return call
  }

  function answer(call: CallRow): string {
    if (call.status === 'answered') return call.prompt
    if (call.status !== 'ringing') throw conflict('This call is no longer ringing')
    const prompt = ivrPrompt({ ...callContext(call).input, step: 'identity' })
    commit(call.groupId, () =>
      store.updateCall({
        ...call,
        status: 'answered',
        step: 'identity',
        prompt,
        updatedAt: stamp(),
      }),
    )
    return prompt
  }

  function press(call: CallRow, digit: string): IvrResult {
    if (call.status !== 'answered' || call.step === 'done') {
      throw conflict('This call has ended')
    }
    return commit(call.groupId, () => {
      const { member, decision, input } = callContext(call)
      let result = ivrDigit({ ...input, digit })
      const at = stamp()
      const stale =
        decision.status !== 'agreed' || currentVersion(decision).number !== call.version
      let status: CallRow['status'] = 'answered'
      if (stale && result.outcome !== 'declined') {
        result = {
          step: 'done',
          outcome: result.outcome,
          say: callScripts[member.language].changed,
          reprompt: false,
        }
      }

      if (result.outcome === 'declined') {
        status = 'cancelled'
        store.notify(call.groupId, {
          memberId: member.id,
          decisionId: decision.id,
          version: call.version,
          kind: 'call_failed',
          createdAt: at,
        })
      } else if (stale) {
        status = 'cancelled'
      } else if (result.outcome === 'acknowledged') {
        status = 'acknowledged'
        recordAcknowledgement(member, decision.id, call.version, 'call')
      } else if (result.outcome === 'objected') {
        status = 'objected'
        castVote(member, decision.id, 'object', call.version)
      }

      store.updateCall({
        ...call,
        step: result.step,
        prompt: result.say,
        status,
        updatedAt: at,
      })
      return result
    })
  }

  function recordAcknowledgement(
    member: MemberRow,
    decisionId: string,
    version: number,
    source: 'app' | 'call',
  ): void {
    const stored = loadDecisions(member.groupId)
    const entry = stored.find((item) => item.decision.id === decisionId)
    if (!entry) throw notFound('Decision not found')
    if (!currentVersion(entry.decision).eligibleMemberIds.includes(member.id)) {
      throw forbidden('You joined after this decision was proposed')
    }
    const at = stamp()
    const after = acknowledge(entry.decision, version, { memberId: member.id, source, at })
    if (after === entry.decision) return
    store.saveDecision(after, entry.languages.at(-1) ?? member.language)
    store.readDecisionNotifications(decisionId, member.id)
    store.event(member.groupId, member.id, 'acknowledge', { decisionId, version, source }, at)
  }

  async function dial(call: CallRow): Promise<void> {
    if (starting.has(call.id)) return
    starting.add(call.id)
    try {
      const latest = store.call(call.id)
      if (!latest || latest.status !== 'queued') return
      const { member, decision } = callContext(latest)
      const stale =
        decision.status !== 'agreed' || currentVersion(decision).number !== latest.version
      if (stale) {
        commit(latest.groupId, () =>
          store.updateCall({ ...latest, status: 'cancelled', step: 'done', updatedAt: stamp() }),
        )
        return
      }
      if (latest.provider === 'simulated') {
        commit(latest.groupId, () =>
          store.updateCall({ ...latest, status: 'ringing', updatedAt: stamp() }),
        )
        return
      }
      const config = vobizConfig(latest.groupId)
      const { input } = callContext(latest)
      const prompts = [
        ivrPrompt({ ...input, step: 'identity' }),
        ivrPrompt({ ...input, step: 'decision' }),
      ]
      const reachable = config && member.phone && isE164(member.phone)
      const recordings = reachable
        ? await Promise.all(
            prompts.map((prompt) => callAudioUrl(latest.groupId, prompt, member.language)),
          )
        : []
      const possible =
        reachable && (canSpeak(member.language) || recordings.every((recording) => recording))
      if (!possible) {
        commit(latest.groupId, () =>
          store.updateCall({
            ...latest,
            status: 'failed',
            attempt: MAX_ATTEMPTS,
            step: 'done',
            updatedAt: stamp(),
          }),
        )
        return
      }
      if (isQuietHours(now()) || store.call(latest.id)?.status !== 'queued') return
      commit(latest.groupId, () =>
        store.updateCall({ ...latest, status: 'ringing', updatedAt: stamp() }),
      )
      try {
        await startVobizCall({
          authId: config.authId,
          authToken: config.authToken,
          from: config.from,
          to: member.phone!,
          fetchImpl,
          answerUrl: `${config.baseUrl}/api/vobiz/${latest.id}/answer`,
          hangupUrl: `${config.baseUrl}/api/vobiz/${latest.id}/hangup`,
        })
      } catch {
        commit(latest.groupId, () => {
          const active = store.call(latest.id)
          if (active?.status === 'ringing') {
            store.updateCall({ ...active, status: 'failed', step: 'done', updatedAt: stamp() })
          }
        })
      }
    } finally {
      starting.delete(call.id)
    }
  }

  function hangUp(call: CallRow): void {
    const active = store.call(call.id)
    if (!active || !['ringing', 'answered'].includes(active.status)) return
    commit(active.groupId, () =>
      store.updateCall({ ...active, status: 'no_answer', step: 'done', updatedAt: stamp() }),
    )
  }

  // Shared by drafts and the stateless transcription endpoint. Returns undefined
  // when no provider is configured; Sarvam takes precedence over Wispr.
  async function transcribe(member: MemberRow, audio: Buffer, language: Language): Promise<string | undefined> {
    const sarvamKey = sarvamKeyOf(member.groupId)
    const wisprKey = settingsOf(member.groupId).wispr_api_key
    if (!sarvamKey && !wisprKey) return undefined
    if (transcriptionsInFlight >= 4) throw badRequest('Voice service is busy. Please try again shortly.')
    transcriptionsInFlight += 1
    try {
      if (sarvamKey) return (await transcribeWithSarvam({ audio, language, apiKey: sarvamKey, fetchImpl: sarvamFetch })).text
      const result = await transcribeWithWispr({
        audioBase64: audio.toString('base64'),
        language,
        apiKey: wisprKey!,
        names: store.members(member.groupId).map(({ name }) => name),
        fetchImpl,
      })
      return result.text.trim()
    } catch (error) {
      if (sarvamKey) throw badRequest(error instanceof SarvamError ? error.message : 'Could not read the recording. Please record again.')
      throw badRequest('Wispr could not transcribe this. Please dictate or type it.')
    } finally { transcriptionsInFlight -= 1 }
  }

  async function draft(
    member: MemberRow,
    input: { text: string; language: Language; audio?: Buffer },
  ): Promise<DraftResult> {
    let text = input.text
    if (!text && input.audio) {
      const heard = await transcribe(member, input.audio, input.language)
      if (heard === undefined) throw conflict('Wispr key not set')
      text = heard
    }
    if (!text) throw badRequest('Please say or type a message')
    if (text.length > 2000) throw badRequest('This message is too long')

    const message: MessageRow = {
      id: randomUUID(),
      groupId: member.groupId,
      memberId: member.id,
      status: 'draft',
      kind: 'chat',
      language: input.language,
      text,
      hasAudio: Boolean(input.audio),
      createdAt: stamp(),
    }
    if (input.audio) {
      await mkdir(audioDir, { recursive: true })
      await writeFile(audioPath(message.id), input.audio)
    }
    store.insertMessage(message)

    const views = decisionViews(member.groupId)
    const suggestion = await interpret(
      {
        text,
        language: input.language,
        speakerId: member.id,
        members: store.members(member.groupId).map(({ id, name }) => ({ id, name })),
        decisions: views.map((view) => ({
          id: view.id,
          text: currentVersion(view).text,
          translations: view.translations,
          status: view.status,
          affectedMemberIds: currentVersion(view).affectedMemberIds,
        })),
      },
      aiOf(member.groupId),
    )
    return { message: viewMessage(message), suggestion: withReplacement(suggestion, views) }
  }

  function withReplacement(suggestion: Suggestion, views: DecisionView[]): Suggestion {
    if (!['proposal', 'commitment'].includes(suggestion.kind) || suggestion.targetDecisionId) {
      return suggestion
    }
    const reopened = views.filter((view) => view.status === 'reopened')
    const roots = reopened.filter(
      (view) => !view.dependsOn.some((id) => reopened.some((entry) => entry.id === id)),
    )
    const root = roots.length === 1 ? roots[0] : undefined
    if (!root) return suggestion
    const affected = currentVersion(root).affectedMemberIds
    return {
      ...suggestion,
      targetDecisionId: root.id,
      dependsOn: [],
      affectedMemberIds: suggestion.affectedMemberIds.length
        ? suggestion.affectedMemberIds
        : affected,
    }
  }

  // Demo personas belong to one account and stay inside their demo: no joining, creating or listing
  // across groups from a persona, and no joining a demo through its invite.
  function leaveDemoOut(member: MemberRow): void {
    if (publicMode && store.group(member.groupId)?.isDemo) throw forbidden('Demo people stay inside the demo')
  }

  function openInvite(inviteCode: string) {
    const group = store.groupByInvite(inviteCode)
    if (publicMode && group?.isDemo) throw notFound('Invite not found')
    return group
  }

  async function removeGroup(groupId: string): Promise<void> {
    for (const id of store.audioIds(groupId)) await rm(audioPath(id), { force: true })
    await rm(join(speechDir, groupId), { recursive: true, force: true })
    store.deleteGroup(groupId)
  }

  return {
    store,
    state,
    settingsOf,
    publicMode,
    openInvite,

    accountFor: (subject: string): string => store.accountForSubject(subject, stamp()),

    // The people a signed-in account is in. Demo personas are never listed: they open only from /api/demo.
    accountSessions: (accountId: string): Session[] => store.memberships(accountId).map(sessionFor),

    // A membership token works only for the account that owns that membership (or the demo's creator).
    memberBelongs: (member: MemberRow, accountId: string): boolean =>
      member.profileId === accountId || store.groupOwner(member.groupId) === accountId,
    vobizConfig,
    audioPath,

    async transcription(member: MemberRow, input: { audio: Buffer; language: Language }): Promise<{ text: string }> {
      const text = await transcribe(member, input.audio, input.language)
      if (text === undefined) throw badRequest('Voice transcription is not set up. Type your command instead.')
      const trimmed = text.trim()
      if (!trimmed) throw badRequest('No speech was detected. Please record again or type your command.')
      if (trimmed.length > 2000) throw badRequest('This recording is too long')
      return { text: trimmed }
    },

    async speech(member: MemberRow, text: string, language: Language, rate: number) {
      const sarvamKey = sarvamKeyOf(member.groupId)
      if (!sarvamKey) throw badRequest('Voice service is not configured. You can still read the plan.')
      const key = createHash('sha256').update(JSON.stringify([member.groupId, text, language, rate])).digest('hex')
      const cached = speechCache.get(key)
      if (cached && cached.expires > now().getTime()) return { audios: cached.audios }
      if (speechPending.has(key)) return speechPending.get(key)!
      if (speechPending.size >= 4) throw badRequest('Voice service is busy. Please try again shortly.')
      const generate = async () => {
        try {
          const result = await synthesizeWithSarvam({ text, language, rate, apiKey: sarvamKey, fetchImpl: sarvamFetch })
          const bytes = result.audios.reduce((sum, audio) => sum + audio.length, 0)
          for (const [id, entry] of speechCache) {
            if (entry.expires <= now().getTime() || speechCache.size >= 100 || speechCacheBytes + bytes > 20 * 1024 * 1024) {
              speechCacheBytes -= entry.audios.reduce((sum, audio) => sum + audio.length, 0)
              speechCache.delete(id)
            }
          }
          speechCache.set(key, { ...result, expires: now().getTime() + 60 * 60 * 1000 })
          speechCacheBytes += bytes
          return result
        } catch (error) { throw badRequest(error instanceof SarvamError ? error.message : 'Could not generate speech. Please try again.') }
        finally { speechPending.delete(key) }
      }
      const pending = generate()
      speechPending.set(key, pending)
      return pending
    },

    profiles(member: MemberRow) {
      leaveDemoOut(member)
      const unique = new Map(store.contacts(member.profileId).map((contact) => [contact.profileId, contact]))
      return [...unique.values()].map((contact) => ({ id: contact.profileId, name: contact.name, language: contact.language }))
    },

    myGroups(member: MemberRow) {
      leaveDemoOut(member)
      return store.memberships(member.profileId).map(sessionFor)
    },

    joinWithProfile(member: MemberRow, inviteCode: string): Session {
      leaveDemoOut(member)
      const group = openInvite(inviteCode)
      if (!group) throw notFound('Invite not found')
      const existing = store.memberships(member.profileId).find((entry) => entry.groupId === group.id)
      if (existing) return sessionFor(existing)
      if (store.members(group.id).length >= MAX_MEMBERS) throw conflict('This group is full')
      return commit(group.id, () => sessionFor(store.createMember({ ...member, groupId: group.id, isAdmin: false, callOpptIn: false }, stamp())))
    },

    createGroupAs(member: MemberRow, groupName: string): Session {
      leaveDemoOut(member)
      return transaction(db, () => {
        const group = store.createGroup(groupName, false, stamp())
        return sessionFor(store.createMember({ ...member, groupId: group.id, isAdmin: true, callOpptIn: false }, stamp()))
      })
    },

    createGroupWithProfiles(member: MemberRow, groupName: string, profileIds: string[]): Session {
      leaveDemoOut(member)
      const ids = [...new Set(profileIds)].filter((id) => id !== member.profileId)
      if (!ids.length) throw badRequest('Select at least one person')
      if (ids.length + 1 > MAX_MEMBERS) throw badRequest('Too many members')
      const contacts = new Map(store.contacts(member.profileId).map((contact) => [contact.profileId, contact]))
      if (ids.some((id) => !contacts.has(id))) throw forbidden('Choose people from your existing groups')
      return transaction(db, () => {
        const group = store.createGroup(groupName, false, stamp())
        const owner = store.createMember({ ...member, groupId: group.id, isAdmin: true, callOpptIn: false }, stamp())
        for (const id of ids) {
          const contact = contacts.get(id)!
          store.createMember({ ...contact, groupId: group.id, isAdmin: false, callOpptIn: false }, stamp())
        }
        return sessionFor(owner)
      })
    },

    createGroup(input: {
      groupName: string
      name: string
      language: Language
      phone?: string
      callOptIn: boolean
      profileId?: string
    }): Session {
      return transaction(db, () => {
        const group = store.createGroup(input.groupName, false, stamp())
        const member = store.createMember(
          {
            groupId: group.id,
            name: input.name,
            language: input.language,
            phone: input.phone,
            callOpptIn: input.callOptIn,
            isAdmin: true,
            profileId: input.profileId,
          },
          stamp(),
        )
        return sessionFor(member)
      })
    },

    join(input: {
      inviteCode: string
      name: string
      language: Language
      phone?: string
      callOptIn: boolean
      profileId?: string
    }): Session {
      const group = openInvite(input.inviteCode)
      if (!group) throw notFound('Invite not found')
      // A signed-in account is one person in a group: joining again opens the membership it already has.
      const existing = input.profileId
        ? store.memberships(input.profileId).find((entry) => entry.groupId === group.id)
        : undefined
      if (existing) return sessionFor(existing)
      if (store.members(group.id).length >= MAX_MEMBERS) throw conflict('This group is full')
      return commit(group.id, () =>
        sessionFor(
          store.createMember(
            {
              groupId: group.id,
              name: input.name,
              language: input.language,
              phone: input.phone,
              callOpptIn: input.callOptIn,
              isAdmin: false,
              profileId: input.profileId,
            },
            stamp(),
          ),
        ),
      )
    },

    addMember(
      admin: MemberRow,
      input: { name: string; language: Language; phone?: string; callOptIn: boolean },
    ): void {
      if (!admin.isAdmin) throw forbidden('Only the admin can add members')
      if (store.members(admin.groupId).length >= MAX_MEMBERS) throw conflict('This group is full')
      commit(admin.groupId, () =>
        store.createMember(
          {
            groupId: admin.groupId,
            name: input.name,
            language: input.language,
            phone: input.phone,
            callOpptIn: input.callOptIn,
            isAdmin: false,
          },
          stamp(),
        ),
      )
    },

    updateMe(member: MemberRow, changes: Partial<Omit<MemberRow, 'id' | 'profileId' | 'groupId' | 'isAdmin'>>) {
      commit(member.groupId, () => store.updateMember({ ...member, ...changes }))
    },

    draft,

    confirm(member: MemberRow, messageId: string, body: ConfirmBody): void {
      const message = store.message(messageId)
      if (!message || message.memberId !== member.id) throw notFound('Message not found')
      if (message.status !== 'draft') throw conflict('This message was already confirmed')
      commit(member.groupId, () => applyConfirmation(member, message, body))
      translateLater(member.groupId, body.text, message.language)
    },

    async discard(member: MemberRow, messageId: string): Promise<void> {
      const message = store.message(messageId)
      if (!message || message.memberId !== member.id) throw notFound('Message not found')
      if (message.status !== 'draft') throw conflict('This message was already confirmed')
      store.deleteMessage(messageId)
      await rm(audioPath(messageId), { force: true })
      changed(member.groupId)
    },

    async audio(member: MemberRow, messageId: string): Promise<Buffer> {
      const message = store.message(messageId)
      const visible =
        message?.groupId === member.groupId &&
        (message.status === 'posted' || message.memberId === member.id)
      if (!message || !visible || !message.hasAudio) throw notFound('Recording not found')
      return readFile(audioPath(messageId)).catch(() => {
        throw notFound('Recording not found')
      })
    },

    vote(member: MemberRow, decisionId: string, choice: 'agree' | 'object', version?: number) {
      commit(member.groupId, () => castVote(member, decisionId, choice, version))
    },

    acknowledge(member: MemberRow, decisionId: string, version: number): void {
      const decision = ownDecision(member.groupId, decisionId)
      if (decision.status !== 'agreed' || currentVersion(decision).number !== version) {
        throw conflict('This decision has changed. Please check it again.')
      }
      commit(member.groupId, () => recordAcknowledgement(member, decisionId, version, 'app'))
    },

    withdraw(member: MemberRow, decisionId: string, reason: string): void {
      const stored = loadDecisions(member.groupId)
      const entry = stored.find((item) => item.decision.id === decisionId)
      if (!entry) throw notFound('Decision not found')
      if (entry.authorId !== member.id && !member.isAdmin) {
        throw forbidden('Only the person who proposed this can withdraw it')
      }
      if (entry.decision.status === 'withdrawn') throw conflict('This decision was withdrawn')
      commit(member.groupId, () => {
        const at = stamp()
        const after = withdraw(
          stored.map((item) => item.decision),
          decisionId,
          reason,
          at,
        )
        persist(stored, after, entry.languages.at(-1) ?? member.language, decisionId)
        store.event(member.groupId, member.id, 'withdraw', { decisionId, reason }, at)
      })
    },

    readNotification(member: MemberRow, id: string): void {
      store.readNotification(id, member.id)
      changed(member.groupId)
    },

    saveSettings(member: MemberRow, values: Partial<Record<SettingKey, string>>): void {
      if (!member.isAdmin) throw forbidden('Only the admin can change keys')
      if (publicMode && Object.entries(values).some(([key, value]) => key.startsWith('vobiz_') && value)) {
        throw badRequest('Phone calls are not available on this service')
      }
      commit(member.groupId, () => {
        for (const [key, value] of Object.entries(values)) {
          const sealed = value && secretBox && SECRET_SETTINGS.includes(key as SettingKey)
            ? secretBox.seal(member.groupId, key, value)
            : value
          store.saveSetting(member.groupId, key as SettingKey, sealed)
        }
      })
      if (values.openrouter_api_key) {
        translateHistory(member.groupId).catch(() => undefined)
      }
    },

    simulatedCall(member: MemberRow, id: string): CallRow {
      const call = groupCall(member.groupId, id)
      if (call.provider !== 'simulated') throw forbidden('This is a real call')
      const allowed =
        store.group(member.groupId)?.isDemo || member.isAdmin || call.memberId === member.id
      if (!allowed) throw forbidden('This call is for someone else')
      return call
    },

    answer,
    press,
    hangUp,
    callContext,
    callAudioUrl,

    failCall(call: CallRow): void {
      const active = store.call(call.id)
      if (!active || active.status !== 'answered') return
      commit(active.groupId, () =>
        store.updateCall({ ...active, status: 'failed', step: 'done', updatedAt: stamp() }),
      )
    },

    async callAudio(groupId: string, name: string): Promise<Buffer> {
      const safe = /^[0-9a-f-]{36}$/.test(groupId) && /^[0-9a-f]{64}$/.test(name)
      if (!safe) throw notFound('Recording not found')
      return readFile(join(speechDir, groupId, `${name}.wav`)).catch(() => {
        throw notFound('Recording not found')
      })
    },

    inboundConfig: inbound,
    issueDialInPin,
    inboundTurn,
    hangUpInbound,

    goodbye(call: CallRow, result: IvrResult): string {
      const language = callContext(call).member.language
      return result.say || callScripts[language].acknowledged
    },

    async tick(): Promise<void> {
      for (const groupId of store.groupsWithActiveCalls()) {
        const calls = store.calls(groupId)
        const at = now()
        for (const call of timedOut(calls, at)) {
          const age = at.getTime() - Date.parse(call.updatedAt)
          if (call.provider === 'simulated' && age < SIMULATED_RING_MS) continue
          hangUp(call as CallRow)
        }
        for (const call of dueCalls(store.calls(groupId), at)) await dial(call as CallRow)
      }
    },

    async cleanup(): Promise<void> {
      const before = new Date(now().getTime() - 24 * 60 * 60 * 1000).toISOString()
      for (const groupId of store.expiredDemoGroups(before)) await removeGroup(groupId)
      store.deleteDialInBefore(before)
      store.purgeAccessSessions(before)
    },

    // In public mode the demo belongs to the account that made it. Each account keeps a handful; the
    // oldest is cleared to make room so a judge can always start another.
    async createDemo(ownerAccountId?: string): Promise<Session[]> {
      if (ownerAccountId) {
        const owned = store.demoGroupsOwnedBy(ownerAccountId)
        for (const groupId of owned.slice(0, Math.max(0, owned.length - (MAX_DEMOS_PER_ACCOUNT - 1)))) {
          await removeGroup(groupId)
        }
      }
      const at = stamp()
      const { sessions, texts, groupId } = transaction(db, () => {
        const group = store.createGroup('Ammini’s hospital visit', true, at, ownerAccountId)
        const members = new Map(
          demoMembers.map((entry) => [
            entry.key as string,
            store.createMember(
              {
                groupId: group.id,
                name: entry.name,
                language: entry.language,
                phone: entry.phone,
                callOpptIn: entry.callOptIn,
                isAdmin: entry.isAdmin,
              },
              at,
            ),
          ]),
        )
        const member = (key: string): MemberRow => {
          const found = members.get(key)
          if (!found) throw new Error(`Unknown demo member ${key}`)
          return found
        }
        const decisionIds = new Map<string, string>()
        const pending: { text: string; language: Language }[] = []

        for (const entry of demoMessages) {
          const author = member(entry.author)
          const message: MessageRow = {
            id: randomUUID(),
            groupId: group.id,
            memberId: author.id,
            status: 'draft',
            kind: entry.kind,
            language: entry.language,
            text: entry.text,
            hasAudio: false,
            createdAt: at,
          }
          store.insertMessage(message)
          applyConfirmation(author, message, {
            kind: entry.kind,
            text: entry.text,
            affectedMemberIds: entry.affects.map((key) => member(key).id),
            dependsOn: entry.dependsOn.map((key) => decisionIds.get(key) ?? ''),
          })
          const decisionId = store.message(message.id)?.decisionId
          if (decisionId) {
            decisionIds.set(entry.key, decisionId)
            for (const key of entry.agreedBy) castVote(member(key), decisionId, 'agree', undefined)
          }
          pending.push({ text: entry.text, language: entry.language })
        }
        return {
          groupId: group.id,
          texts: pending,
          sessions: [...members.values()].map(sessionFor),
        }
      })
      for (const { text, language } of texts) await ensureTranslations(groupId, text, language)
      commit(groupId, () => undefined)
      return sessions
    },
  }
}

export type Service = ReturnType<typeof createService>
