import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { SarvamError, detectTextLanguage, hasNativeScript, transliterateWithSarvam, translateWithSarvam, synthesizeWithSarvam, transcribeWithSarvam } from '../adapters/sarvam'
import { interpret, interpretWithRules } from '../adapters/interpreter'
import { translate } from '../adapters/translate'
import { transcribeWithWispr } from '../adapters/wispr'
import { ivrDigit, ivrPrompt, type IvrResult } from '../calls/ivr'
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
  type SendResult,
  type DecisionView,
  type DraftResult,
  type GroupState,
  type IntegrationView,
  type Language,
  type MessageView,
  type Session,
  type SettingKey,
  type Suggestion,
  type Translations,
  type VoiceSetup,
} from '../shared/api'
import { transaction } from './db'
import { summarizeConversation } from './summary'
import type { PlanVisit } from '../web/lib/plan'
import { HttpError, badRequest, conflict, forbidden, notFound } from './errors'
import { createStore, type CallRow, type MemberRow, type MessageRow, type StoredDecision } from './store'
import { createSecretBox } from './group-keys'

export type ServiceOptions = {
  db: DatabaseSync
  dataDir: string
  anthropicApiKey?: string
  sarvamApiKey?: string
  sarvamFetch?: typeof fetch
  // 32 raw bytes. Enables group-owned Sarvam keys; absent leaves only the server key.
  groupKeysEncryptionKey?: Buffer
  publicBaseUrl?: string
  callDelayMs?: number
  now?: () => Date
  onChange?: (groupId: string) => void
  testingMode?: boolean
  allowLegacyAccess?: boolean
  recordingRetentionDays?: number
  isOnline?: (memberId: string) => boolean
}

const MAX_MEMBERS = 30
const SIMULATED_RING_MS = 15 * 60 * 1000

export function createService(options: ServiceOptions) {
  const { db, dataDir, publicBaseUrl } = options
  const store = createStore(db)
  const audioDir = join(dataDir, 'audio')
  const now = options.now ?? (() => new Date())
  const stamp = () => now().toISOString()
  const changed = (groupId: string) => options.onChange?.(groupId)
  const isOnline = options.isOnline ?? (() => false)
  const callDelayMs = options.callDelayMs ?? 4000
  const starting = new Set<string>()

  let transcriptionsInFlight = 0
  const speechCache = new Map<string, { audios: string[]; expires: number; groupId: string; bytes: number }>()
  const speechPending = new Map<string, Promise<{ audios: string[] }>>()
  let speechCacheBytes = 0
  const sarvamKey = options.sarvamApiKey?.trim()
  const secrets = options.groupKeysEncryptionKey ? createSecretBox(options.groupKeysEncryptionKey) : undefined
  const SARVAM_SETTING = 'sarvam_api_key'
  const fingerprint = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 24)

  // The credential a group's Sarvam calls use. A saved group key is used alone. If it cannot be opened, the
  // apiKey is empty so the call fails instead of falling back to the team key. Demo groups have public
  // identities, so they never use a group key. The scope names the key for caches and in-flight requests;
  // replacing or removing a key changes the scope, so nothing generated with the old key is reused.
  type VoiceCredential = { apiKey: string; scope: string }
  function voiceCredentialOf(groupId: string): VoiceCredential | undefined {
    const sealed = store.group(groupId)?.isDemo ? undefined : store.voiceKey(groupId)
    if (sealed !== undefined) {
      return { apiKey: secrets?.open(groupId, SARVAM_SETTING, sealed) ?? '', scope: `group:${groupId}:${fingerprint(sealed)}` }
    }
    return sarvamKey ? { apiKey: sarvamKey, scope: 'server' } : undefined
  }

  function voiceError(error: SarvamError, voice: VoiceCredential): string {
    if (error.kind === 'credentials' && voice.scope !== 'server') {
      return 'Sarvam rejected this group’s voice key. Ask a group admin to check or replace it in voice settings.'
    }
    return error.message
  }

  const intelligence = sarvamKey ? { apiKey: sarvamKey, fetchImpl: options.sarvamFetch } : undefined

  function forgetSpeech(groupId: string) {
    for (const [id, entry] of speechCache) if (entry.groupId === groupId) { speechCacheBytes -= entry.bytes; speechCache.delete(id) }
  }

  function voiceSetupOf(member: MemberRow): VoiceSetup {
    const group = store.group(member.groupId)
    return {
      canConfigure: Boolean(secrets && member.isAdmin && group && !group.isDemo),
      groupKeyConfigured: Boolean(group && !group.isDemo && store.voiceKey(group.id) !== undefined),
    }
  }

  const normalizations = new Map<string, Promise<string>>()
  const translationsPending = new Map<string, Promise<void>>()
  const summaries = new Map<string, Promise<Awaited<ReturnType<typeof summarizeConversation>>>>()
  const audioPath = (messageId: string) => join(audioDir, `${messageId}.wav`)

  function settingsOf(groupId: string) {
    return { ...(options.allowLegacyAccess === false ? {} : store.settings(groupId)), ...(options.anthropicApiKey?.trim() ? { anthropic_api_key: options.anthropicApiKey.trim() } : {}) }
  }

  function vobizConfig(groupId: string) {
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
      build('sarvam', voiceCredentialOf(groupId)?.apiKey ? [] : ['SARVAM_API_KEY']),
      build('wispr', missing('wispr_api_key')),
      build('llm', missing('anthropic_api_key')),
      build('vobiz', [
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

  function textIn(text: string, from: Language, to: Language): string {
    if (from === to) return text
    return store.translations(text)[to] ?? text
  }

  async function ensureTranslations(groupId: string, text: string, from: Language): Promise<void> {
    const key = `${from}:${text}`
    const pending = translationsPending.get(key)
    if (pending) { await pending; changed(groupId); return }
    const translateText = async () => {
      let known = store.translations(text)
      let native = text
      let sourceTranslation: Translations = {}
      if (intelligence && !hasNativeScript(text, from)) {
        try {
          if (!normalizations.has(key)) {
            if (normalizations.size >= 100) normalizations.delete(normalizations.keys().next().value!)
            normalizations.set(key, transliterateWithSarvam({ ...intelligence, text, language: from }).catch((error) => { normalizations.delete(key); throw error }))
          }
          native = await normalizations.get(key)!
          if (!hasNativeScript(native, from)) return
          if (known[from] !== native) known = {} // Legacy Latin-input translations may be unreliable.
          sourceTranslation = { [from]: native }
        } catch { return } // Never translate romanised Indic text as though it were native script.
      }
      const targets = LANGUAGES.filter((language) => language !== from && !known[language])
      if (!targets.length && !Object.keys(sourceTranslation).length) return
      const result = { ...sourceTranslation, ...await translate(native, from, targets, settingsOf(groupId).anthropic_api_key) }
      if (intelligence) {
        await Promise.all(targets.filter((language) => !result[language]).map(async (to) => {
          try { result[to] = await translateWithSarvam({ ...intelligence, text: native, from, to }) } catch { /* Missing translations stay explicit; never fake a translated voice. */ }
        }))
      }
      if (Object.keys(result).length && store.group(groupId)) { store.saveTranslations(text, result); changed(groupId) }
    }
    const task = translateText().finally(() => translationsPending.delete(key))
    translationsPending.set(key, task)
    await task
  }

  function translateLater(groupId: string, text: string, from: Language): void {
    ensureTranslations(groupId, text, from).catch(() => undefined)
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
      initialDelayMs: callDelayMs,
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
      db.prepare('update groups set state_revision = state_revision + 1 where id = ?').run(groupId)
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
    at = stamp(),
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
    let after =
      choice === 'agree'
        ? decisions.map((entry) => (entry.id === decisionId ? agree(entry, member.id, at) : entry))
        : object(decisions, decisionId, member.id, at)
    const updated = after.find((entry) => entry.id === decisionId)
    if (choice === 'object' && updated && currentVersion(updated).number > current.number) {
      // Keep the explicit objection visible on the reopened arrangement too.
      after = object(after, decisionId, member.id, at)
    }
    const language = stored.find((entry) => entry.decision.id === decisionId)?.languages.at(-1)
    persist(stored, after, language ?? member.language, decisionId)
    store.event(member.groupId, member.id, choice, { decisionId, version: current.number }, at)
  }

  function applyConfirmation(member: MemberRow, message: MessageRow, body: ConfirmBody, at = stamp(), historicalMemberIds?: string[], actionPosition?: number): string | undefined {
    const groupId = member.groupId
    const members = store.members(groupId)
    const memberIds = historicalMemberIds ?? members.map((entry) => entry.id)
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
      castVote(member, decisionId, body.kind, undefined, at)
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

    if (actionPosition === undefined) { store.postMessage(message.id, body.kind, body.text, decisionId); store.markAnalyzed(message.id) }
    else store.linkAction(message.id, actionPosition, body.kind, body.text, decisionId)
    store.event(groupId, member.id, body.kind, { messageId: message.id, decisionId }, at)
    return decisionId
  }

  function viewMessage(row: MessageRow): MessageView {
    const { groupId: _groupId, ...view } = row
    return { ...view, translations: store.translations(row.text), responses: store.messageResponses(row.id), actions: store.messageActions(row.id).map((action) => ({...action,translations:store.translations(action.text)})) }
  }

  function decisionViews(groupId: string): DecisionView[] {
    const stored = loadDecisions(groupId)
    const links = store.decisionMessages(groupId)
    return stored.map(({ decision, authorId, languages }) => ({
      ...decision,
      authorId,
      language: languages.at(-1) ?? 'en',
      translations: store.translations(currentVersion(decision).text),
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
    const messages = store.messages(group.id, member.id)
    return {
      group,
      revision: group.revision ?? 0,
      formerMembers: store.formerMembers(group.id),
      testingMode: Boolean(options.testingMode || group.isDemo),
      me: { ...me, online: true },
      members: store.members(group.id).map(({ phone, groupId: _id, ...entry }) => ({
        ...entry,
        hasPhone: Boolean(phone),
        unreadCount: store.unreadCount(entry.id, group.id),
        online: isOnline(entry.id),
      })),
      messages: messages.map(viewMessage),
      needsReconciliation: messages.some((message) => message.status === 'posted' && store.needsAnalysis(message.id)),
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
      voiceSetup: voiceSetupOf(member),
    }
  }

  function callContext(call: CallRow) {
    const member = store.members(call.groupId).find((entry) => entry.id === call.memberId)
    const entry = loadDecisions(call.groupId).find((item) => item.decision.id === call.decisionId)
    if (!member || !entry) throw notFound('Call not found')
    const version = entry.decision.versions.find((item) => item.number === call.version)
    const index = entry.decision.versions.findIndex((item) => item.number === call.version)
    const from = entry.languages[index] ?? 'en'
    const source = version?.text ?? ''
    return {
      member,
      decision: entry.decision,
      input: {
        step: call.step,
        memberName: member.name,
        language: member.language,
        decisionText: textIn(source, from, member.language),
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
      const possible = config && member.phone && isE164(member.phone) && canSpeak(member.language)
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
      if (isQuietHours(now())) return
      commit(latest.groupId, () =>
        store.updateCall({ ...latest, status: 'ringing', updatedAt: stamp() }),
      )
      try {
        await startVobizCall({
          authId: config.authId,
          authToken: config.authToken,
          from: config.from,
          to: member.phone!,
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

  async function draft(
    member: MemberRow,
    input: { text: string; language: Language; audio?: Buffer },
  ): Promise<DraftResult> {
    const settings = settingsOf(member.groupId)
    const voice = voiceCredentialOf(member.groupId)
    let text = input.text
    let language = detectTextLanguage(text, input.language)
    if (!text && input.audio && voice) {
      if (transcriptionsInFlight >= 4) throw badRequest('Voice service is busy. Please try again shortly.')
      transcriptionsInFlight += 1
      try {
        const result = await transcribeWithSarvam({ audio: input.audio, language: input.language, apiKey: voice.apiKey, fetchImpl: options.sarvamFetch })
        text = result.text
        language = result.language
      } catch (error) {
        throw badRequest(error instanceof SarvamError ? voiceError(error, voice) : 'Could not read the recording. Please record again.')
      } finally { transcriptionsInFlight -= 1 }
    }
    if (!text && input.audio && !voice && settings.wispr_api_key) {
      try {
        const result = await transcribeWithWispr({
          audioBase64: input.audio.toString('base64'),
          language: input.language,
          apiKey: settings.wispr_api_key,
        })
        text = result.text.trim()
      } catch {
        throw badRequest('Wispr could not transcribe this. Please dictate or type it.')
      }
    }
    if (!text) throw badRequest('Please say or type a message')
    if (text.length > 2000) throw badRequest('This message is too long')

    const message: MessageRow = {
      id: randomUUID(),
      groupId: member.groupId,
      memberId: member.id,
      status: 'draft',
      kind: 'chat',
      language,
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
        language,
        speakerId: member.id,
        members: store.members(member.groupId).map(({ id, name }) => ({ id, name })),
        recentMessages: store.messages(member.groupId, member.id).filter((message) => message.status === 'posted').slice(-20).map(({ memberId, text, kind, decisionId }) => ({ memberId, text, kind, decisionId })),
        decisions: views.map((view) => ({
          id: view.id,
          text: currentVersion(view).text,
          translations: view.translations,
          status: view.status,
          affectedMemberIds: currentVersion(view).affectedMemberIds,
        })),
      },
      settings.anthropic_api_key,
      intelligence,
    )
    return { message: viewMessage(message), suggestion: withReplacement(suggestion, views) }
  }

  function withReplacement(suggestion: Suggestion, views: DecisionView[]): Suggestion {
    if (!['proposal', 'commitment'].includes(suggestion.kind) || suggestion.targetDecisionId || suggestion.source === 'llm') {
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

  return {
    store,
    state,
    settingsOf,
    vobizConfig,
    audioPath,

    async speech(member: MemberRow, text: string, language: Language, rate: number) {
      const voice = voiceCredentialOf(member.groupId)
      if (!voice) throw badRequest('Voice service is not configured. You can still read the plan.')
      const key = createHash('sha256').update(JSON.stringify([member.groupId, voice.scope, text, language, rate])).digest('hex')
      const cached = speechCache.get(key)
      if (cached && cached.expires > now().getTime()) return { audios: cached.audios }
      if (speechPending.has(key)) return speechPending.get(key)!
      if (speechPending.size >= 4) throw badRequest('Voice service is busy. Please try again shortly.')
      const generate = async () => {
        try {
          const result = await synthesizeWithSarvam({ text, language, rate, apiKey: voice.apiKey, fetchImpl: options.sarvamFetch })
          const bytes = result.audios.reduce((sum, audio) => sum + audio.length, 0)
          for (const [id, entry] of speechCache) {
            if (entry.expires <= now().getTime() || speechCache.size >= 100 || speechCacheBytes + bytes > 20 * 1024 * 1024) {
              speechCacheBytes -= entry.bytes
              speechCache.delete(id)
            }
          }
          // A key replaced while this was in flight must not leave its audio behind for the new key.
          if (voiceCredentialOf(member.groupId)?.scope === voice.scope) {
            speechCache.set(key, { audios: result.audios, expires: now().getTime() + 60 * 60 * 1000, groupId: member.groupId, bytes })
            speechCacheBytes += bytes
          }
          return result
        } catch (error) { throw badRequest(error instanceof SarvamError ? voiceError(error, voice) : 'Could not generate speech. Please try again.') }
        finally { speechPending.delete(key) }
      }
      const pending = generate()
      speechPending.set(key, pending)
      return pending
    },

    async deleteAccount(profileId: string) {
      const allGroups = db.prepare('select distinct group_id from members where profile_id = ?').all(profileId) as {group_id:string}[]
      for (const {group_id} of allGroups) {
        const member = store.inactiveMembership(profileId,group_id)!
        if (store.group(group_id)?.creatorMemberId === member.id && !store.memberships(profileId).some((entry) => entry.groupId === group_id)) await this.deleteGroup(member)
      }
      for (const member of store.memberships(profileId)) {
        if (store.group(member.groupId)?.creatorMemberId === member.id) await this.deleteGroup(member)
        else this.leaveGroup(member)
      }
      const messages = db.prepare('select id from messages where member_id in (select id from members where profile_id = ?) and has_audio = 1').all(profileId) as {id:string}[]
      for (const message of messages) await rm(audioPath(message.id),{force:true})
      transaction(db, () => {
        db.prepare('update messages set has_audio = 0 where member_id in (select id from members where profile_id = ?)').run(profileId)
        db.prepare("delete from messages where status = 'draft' and member_id in (select id from members where profile_id = ?)").run(profileId)
        db.prepare('delete from sessions where member_id in (select id from members where profile_id = ?)').run(profileId)
        db.prepare("update members set name = 'Former member', phone = null, call_opt_in = 0 where profile_id = ?").run(profileId)
        db.prepare('delete from account_sessions where account_id = ?').run(profileId)
        db.prepare('delete from accounts where id = ?').run(profileId)
      })
      for (const {group_id} of allGroups) if (store.group(group_id)) changed(group_id)
      summaries.clear()
      speechCache.clear(); speechCacheBytes = 0
    },
    leaveGroup(member: MemberRow) {
      commit(member.groupId, () => {
        db.prepare('update members set active = 0, call_opt_in = 0 where id = ?').run(member.id)
        db.prepare('delete from sessions where member_id = ?').run(member.id)
        db.prepare("update calls set status = 'cancelled', step = 'done' where member_id = ? and status in ('queued', 'ringing', 'answered')").run(member.id)
        const stored = loadDecisions(member.groupId)
        const active = store.members(member.groupId).map((entry) => entry.id)
        let decisions = stored.map((entry) => entry.decision)
        for (const entry of stored) {
          const decision = findDecision(decisions, entry.decision.id)
          const version = currentVersion(decision)
          if (decision.status === 'withdrawn' || !version.eligibleMemberIds.includes(member.id)) continue
          if (decision.status !== 'agreed' || version.affectedMemberIds.includes(member.id)) decisions = reopen(decisions, decision.id, version.text, `${member.name} left the group`, stamp())
        }
        decisions = decisions.map((decision) => {
          const original = stored.find((entry) => entry.decision.id === decision.id)!.decision
          if (currentVersion(decision).number === currentVersion(original).number) return decision
          const version = currentVersion(decision)
          return { ...decision, versions: [...decision.versions.slice(0, -1), { ...version, eligibleMemberIds: active, affectedMemberIds: version.affectedMemberIds.filter((id) => active.includes(id)) }] }
        })
        for (const decision of decisions) if (decision !== stored.find((entry) => entry.decision.id === decision.id)?.decision) store.saveDecision(decision, stored.find((entry) => entry.decision.id === decision.id)?.languages.at(-1) ?? member.language)
        store.event(member.groupId, member.id, 'left', {}, stamp())
      })
    },
    visit(member: MemberRow) {
      const row = db.prepare('select revision, snapshot from visit_snapshots where member_id = ?').get(member.id) as { revision: number; snapshot: string } | undefined
      return row ? { revision: row.revision, snapshot: JSON.parse(row.snapshot) as PlanVisit } : { revision: -1, snapshot: null }
    },
    saveVisit(member: MemberRow, revision: number, snapshot: PlanVisit) {
      const current = store.group(member.groupId)?.revision ?? 0
      if (revision < 0 || revision > current) throw badRequest('Invalid visit revision')
      db.prepare('insert into visit_snapshots values (?, ?, ?) on conflict(member_id) do update set revision = excluded.revision, snapshot = excluded.snapshot where excluded.revision >= visit_snapshots.revision').run(member.id, revision, JSON.stringify(snapshot))
    },

    reconcileConversation(member: MemberRow) {
      const posted = store.messages(member.groupId, member.id).filter((entry) => entry.status === 'posted')
      const members = store.members(member.groupId)
      let repaired = 0
      for (let index = 0; index < posted.length; index += 1) {
        const message = posted[index]!
        if (!store.needsAnalysis(message.id)) continue
        if (message.decisionId) { store.markAnalyzed(message.id); continue }
        const speaker = members.find((entry) => entry.id === message.memberId)
        if (!speaker) continue
        const language = detectTextLanguage(message.text, message.language)
        const priorIds = new Set(posted.slice(0, index).map((entry) => entry.id))
        const historicalMembers = store.membersAt(member.groupId, message.createdAt)
        const views = decisionViews(member.groupId).filter((view) => currentVersion(view).createdAt <= message.createdAt && (view.messageIds.some((id) => priorIds.has(id)) || currentVersion(view).createdAt < posted[0]!.createdAt))
        let suggestion = withReplacement(interpretWithRules({ text: message.text, language, speakerId: speaker.id, members: historicalMembers, recentMessages: posted.slice(Math.max(0, index - 20), index), decisions: views.map((view) => ({ id: view.id, text: currentVersion(view).text, translations: view.translations, status: view.status, affectedMemberIds: currentVersion(view).affectedMemberIds })) }), views)
        if (['agree', 'object', 'change'].includes(suggestion.kind) && !suggestion.targetDecisionId) suggestion = { ...suggestion, kind: suggestion.kind === 'change' ? 'constraint' : 'chat', affectedMemberIds: [], dependsOn: [] }
        const target = views.find((entry) => entry.id === suggestion.targetDecisionId)
        if (target && ['agree', 'object'].includes(suggestion.kind) && !currentVersion(target).eligibleMemberIds.includes(speaker.id)) { store.markAnalyzed(message.id); continue }
        commit(member.groupId, () => {
          if (language !== message.language) {
            db.prepare('update messages set language = ? where id = ?').run(language, message.id)
          }
          if (language !== message.language || !hasNativeScript(message.text, language)) db.prepare('delete from translations where text = ?').run(message.text)
          applyConfirmation(speaker, { ...message, language }, suggestion, message.createdAt, historicalMembers.map((entry) => entry.id))
        })
        translateLater(member.groupId, message.text, language)
        repaired += 1
      }
      return { repaired }
    },

    respondToMessage(member: MemberRow, messageId: string, choice: 'agree' | 'object', expectedDecisionId?: string, version?: number, actionIndex?: number) {
      let message = store.message(messageId)
      if (!message || message.groupId !== member.groupId || message.status !== 'posted') throw notFound('Message not found')
      if (actionIndex !== undefined) {
        const action = store.messageActions(messageId)[actionIndex]
        if (!action) throw badRequest('Unknown contribution')
        message = {...message,...action}
      }
      if (!['proposal', 'commitment', 'question', 'constraint', 'change'].includes(message.kind)) throw badRequest('This message does not ask for a plan response')
      if (message.decisionId) {
        const decision = ownDecision(member.groupId, message.decisionId)
        if (expectedDecisionId !== decision.id || version === undefined || currentVersion(decision).number !== version || currentVersion(decision).text !== message.text) throw conflict('This plan has changed. Respond to the latest plan instead.')
        commit(member.groupId, () => castVote(member, decision.id, choice, version))
      } else {
        if (expectedDecisionId || version !== undefined) throw conflict('This message has no linked plan')
        commit(member.groupId, () => {
          store.respondToMessage(message.id, member.id, choice, stamp())
          store.event(member.groupId, member.id, 'message_response', { messageId, choice }, stamp())
        })
      }
    },

    async sendAutomatically(member: MemberRow, messageId: string, text: string, targets: Record<string, {decisionId:string;version:number}> = {}, asChat = false): Promise<SendResult> {
      const message = store.message(messageId)
      if (!message || message.groupId !== member.groupId || message.memberId !== member.id) throw notFound('Draft not found')
      if (message.status !== 'draft') throw conflict('This message was already sent')
      const revision = store.group(member.groupId)?.revision
      const views = decisionViews(member.groupId)
      const language = detectTextLanguage(text, message.language)
      const input = {
        text, language, speakerId: member.id,
        members: store.members(member.groupId).map(({ id, name }) => ({ id, name })),
        recentMessages: store.messages(member.groupId, member.id).filter((entry) => entry.status === 'posted').slice(-20).map(({ memberId, text, kind, decisionId }) => ({ memberId, text, kind, decisionId })),
        decisions: views.map((view) => ({ id: view.id, text: currentVersion(view).text, translations: view.translations, status: view.status, affectedMemberIds: currentVersion(view).affectedMemberIds })),
      }
      // Split only complete clauses with independently recognised, different intents.
      // Original words and recording remain one message; derived actions never invent text.
      const clauses = text.split(/(?<=[.!?।])\s+|;\s*|\s+(?=but\s+(?:I|we)\b)/iu).map((part) => part.trim()).filter(Boolean)
      const classified = clauses.map((part) => interpretWithRules({...input,text:part}))
      const split = clauses.length > 1 && clauses.length <= 5 && classified.every((entry) => entry.kind !== 'chat') && new Set(classified.map((entry) => entry.kind)).size > 1
      const parts = split ? clauses : [text]
      const suggestions = await Promise.all(parts.map(async (part) => withReplacement(await interpret({...input,text:part}, settingsOf(member.groupId).anthropic_api_key, intelligence), views)))
      const clarification: NonNullable<SendResult['clarification']> = []
      suggestions.forEach((suggestion, index) => {
        const target = targets[String(index)]
        if (target) {
          const found = views.find((entry) => entry.id === target.decisionId)
          if (!found || found.status === 'withdrawn' || currentVersion(found).number !== target.version) throw conflict('The plan changed. Choose the current arrangement again.')
          if (!['agree','object','change'].includes(suggestion.kind)) throw badRequest('This message does not need a target')
          suggestion.targetDecisionId = target.decisionId
        }
        if (['agree','object','change'].includes(suggestion.kind) && !suggestion.targetDecisionId) {
          if (asChat) { suggestion.kind = 'chat'; suggestion.affectedMemberIds = []; suggestion.dependsOn = [] }
          else clarification.push({index,text:parts[index]!,candidates:views.filter((entry) => entry.status !== 'withdrawn' && (suggestion.kind !== 'agree' || currentVersion(entry).eligibleMemberIds.includes(member.id))).map((entry) => ({id:entry.id,text:entry.translations[member.language] ?? currentVersion(entry).text,version:currentVersion(entry).number}))})
        }
      })
      if (clarification.length) return {sent:false,clarification}
      commit(member.groupId, () => {
        if (store.group(member.groupId)?.revision !== revision) throw conflict('The conversation changed while preparing this message. Please send again.')
        for (const suggestion of suggestions) if (suggestion.targetDecisionId) {
          const before = views.find((entry) => entry.id === suggestion.targetDecisionId)
          const current = decisionViews(member.groupId).find((entry) => entry.id === suggestion.targetDecisionId)
          if (!before || !current || currentVersion(before).number !== currentVersion(current).number || before.status !== current.status) throw conflict('The plan changed while preparing this message. Please send again.')
        }
        if (store.message(messageId)?.status !== 'draft') throw conflict('This message was already sent')
        db.prepare('update messages set language = ? where id = ?').run(language, message.id)
        if (!split) applyConfirmation(member, {...message,language}, {...suggestions[0]!,text})
        else {
          suggestions.forEach((suggestion,index) => applyConfirmation(member,{...message,language},{...suggestion,text:parts[index]!},stamp(),undefined,index))
          store.postMessage(message.id,'chat',text,undefined)
          store.markAnalyzed(message.id)
        }
      })
      translateLater(member.groupId,text,language)
      for (const part of split ? parts : []) translateLater(member.groupId,part,language)
      return {sent:true}
    },

    summary(member: MemberRow, previous?: PlanVisit) {
      const current = state(member)
      const key = createHash('sha256').update(JSON.stringify({ group: current.group.id, language: member.language, members: current.members.map(({ id, name }) => ({ id, name })), messages: current.messages.filter((message) => message.status === 'posted'), decisions: current.decisions, previous })).digest('hex')
      if (!summaries.has(key)) {
        if (summaries.size >= 100) summaries.delete(summaries.keys().next().value!)
        summaries.set(key, summarizeConversation(current, previous, intelligence).then((result) => { if (result.source === 'fallback') summaries.delete(key); return result }))
      }
      return summaries.get(key)!
    },

    inbox(member: MemberRow) {
      return store.memberships(member.profileId).map((entry) => ({ groupId: entry.groupId, unreadCount: store.unreadCount(entry.id, entry.groupId) }))
    },
    markRead(member: MemberRow, messageId: string) {
      if (!store.markRead(member.id, member.groupId, messageId)) throw notFound('Message not found')
      changed(member.groupId)
    },
    async translateMessages(member: MemberRow) {
      for (const message of store.messages(member.groupId, member.id).filter((entry) => entry.status === 'posted').slice(-20)) await ensureTranslations(member.groupId, message.text, message.language)
    },
    requestCall(member: MemberRow, targetId: string) {
      const target = store.members(member.groupId).find((entry) => entry.id === targetId)
      if (!target) throw notFound('Member not found')
      if (!target.phone || !target.callOpptIn) throw forbidden('This member has not enabled calls for this group')
      const decision = decisionViews(member.groupId).filter((entry) => entry.status === 'agreed' && !entry.waitingOn.length && entry.unacknowledged.includes(targetId)).at(-1)
      if (!decision) throw badRequest('No confirmed plan is awaiting this member’s acknowledgement')
      if (store.calls(member.groupId).some((call) => call.memberId === targetId && call.decisionId === decision.id && call.version === currentVersion(decision).number && ['queued', 'ringing', 'answered'].includes(call.status))) return
      commit(member.groupId, () => store.insertCall({ id: randomUUID(), groupId: member.groupId, memberId: targetId, decisionId: decision.id, version: currentVersion(decision).number, status: 'ringing', step: 'identity', attempt: 1 + Math.max(0, ...store.calls(member.groupId).filter((call) => call.memberId === targetId && call.decisionId === decision.id && call.version === currentVersion(decision).number).map((call) => call.attempt)), provider: 'simulated', prompt: '', notBefore: stamp(), updatedAt: stamp() }))
    },

    async deleteGroup(member: MemberRow) {
      const group = store.group(member.groupId)
      if (!group || group.creatorMemberId !== member.id) throw forbidden('Only the person who created this group can delete it')
      const recordings = store.audioIds(group.id)
      transaction(db, () => store.deleteGroup(group.id))
      await Promise.all(recordings.map((id) => rm(audioPath(id), { force: true }).catch(() => undefined)))
    },

    updateProfile(member: MemberRow, changes: { name?: string; language?: Language }) {
      const memberships = store.memberships(member.profileId)
      transaction(db, () => {
        for (const entry of memberships) store.updateMember({ ...entry, ...changes })
        if (changes.name) db.prepare('update accounts set name = ? where id = ?').run(changes.name, member.profileId)
        if (changes.language) db.prepare('update accounts set language = ? where id = ?').run(changes.language, member.profileId)
      })
      for (const entry of memberships) changed(entry.groupId)
    },

    accountGroups(profileId: string) {
      return store.memberships(profileId).map(sessionFor)
    },

    accountGroup(account: { id: string; name: string; language: Language }, input: { groupName?: string; inviteCode?: string; phone?: string; callOptIn?: boolean }): Session {
      const existing = input.inviteCode && store.groupByInvite(input.inviteCode)
      if (input.inviteCode && !existing) throw notFound('Invite not found')
      const membership = existing && store.memberships(account.id).find((member) => member.groupId === existing.id)
      if (membership) {
        if (input.phone !== undefined || input.callOptIn !== undefined) {
          store.updateMember({ ...membership, phone: input.phone, callOpptIn: Boolean(input.phone && input.callOptIn) })
          changed(membership.groupId)
        }
        return sessionFor(membership)
      }
      const left = existing && store.inactiveMembership(account.id, existing.id)
      if (left) {
        store.restoreMember(left.id)
        store.updateMember({ ...left, name: account.name, language: account.language, phone: input.phone, callOpptIn: Boolean(input.phone && input.callOptIn) })
        changed(existing.id)
        return sessionFor(store.members(existing.id).find((entry) => entry.id === left.id)!)
      }
      if (existing && store.members(existing.id).length >= MAX_MEMBERS) throw conflict('This group is full')
      const result = transaction(db, () => {
        const group = existing || store.createGroup(input.groupName!, false, stamp())
        return sessionFor(store.createMember({ profileId: account.id, groupId: group.id, name: account.name, language: account.language, phone: input.phone, callOpptIn: Boolean(input.phone && input.callOptIn), isAdmin: !existing }, stamp()))
      })
      changed(result.groupId)
      return result
    },

    profiles(member: MemberRow) {
      const unique = new Map(store.contacts(member.profileId).map((contact) => [contact.profileId, contact]))
      return [...unique.values()].map((contact) => ({ id: contact.profileId, name: contact.name, language: contact.language }))
    },

    myGroups(member: MemberRow) {
      return store.memberships(member.profileId).map(sessionFor)
    },

    joinWithProfile(member: MemberRow, inviteCode: string): Session {
      const group = store.groupByInvite(inviteCode)
      if (!group) throw notFound('Invite not found')
      const existing = store.memberships(member.profileId).find((entry) => entry.groupId === group.id)
      if (existing) return sessionFor(existing)
      if (store.members(group.id).length >= MAX_MEMBERS) throw conflict('This group is full')
      return commit(group.id, () => sessionFor(store.createMember({ ...member, groupId: group.id, isAdmin: false, callOpptIn: false }, stamp())))
    },

    createGroupAs(member: MemberRow, groupName: string): Session {
      return transaction(db, () => {
        const group = store.createGroup(groupName, false, stamp())
        return sessionFor(store.createMember({ ...member, groupId: group.id, isAdmin: true, callOpptIn: false }, stamp()))
      })
    },

    createGroupWithProfiles(member: MemberRow, groupName: string, profileIds: string[]): Session {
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
    }): Session {
      const group = store.groupByInvite(input.inviteCode)
      if (!group) throw notFound('Invite not found')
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
      commit(member.groupId, () => {
        for (const [key, value] of Object.entries(values)) {
          store.saveSetting(member.groupId, key as SettingKey, value)
        }
      })
    },

    // Admin-only. The key is sealed before it reaches the store, and nothing here returns or logs it.
    saveVoiceKey(member: MemberRow, apiKey: string): VoiceSetup {
      const group = store.group(member.groupId)
      if (!group) throw notFound('Group not found')
      if (!member.isAdmin) throw forbidden('Only the admin can change the voice key')
      if (group.isDemo) throw forbidden('Demo groups use the team voice service')
      if (!secrets) throw new HttpError(503, 'Group voice keys are not enabled on this server')
      store.saveVoiceKey(member.groupId, apiKey ? secrets.seal(member.groupId, SARVAM_SETTING, apiKey) : undefined, stamp())
      forgetSpeech(member.groupId)
      changed(member.groupId)
      return voiceSetupOf(member)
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
      const days = options.recordingRetentionDays ?? 30
      if (days > 0) {
        const cutoff = new Date(now().getTime() - days * 86400000).toISOString()
        const expired = db.prepare('select id, group_id from messages where has_audio = 1 and created_at < ?').all(cutoff) as { id: string; group_id: string }[]
        for (const message of expired) {
          await rm(audioPath(message.id), { force: true })
          db.prepare('update messages set has_audio = 0 where id = ?').run(message.id)
          changed(message.group_id)
        }
      }
      const before = new Date(now().getTime() - 24 * 60 * 60 * 1000).toISOString()
      for (const groupId of store.expiredDemoGroups(before)) {
        for (const id of store.audioIds(groupId)) await rm(audioPath(id), { force: true })
        store.deleteGroup(groupId)
      }
    },

    async createDemo(): Promise<Session[]> {
      const at = stamp()
      const { sessions, texts, groupId } = transaction(db, () => {
        const group = store.createGroup('Ammini’s hospital visit', true, at)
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
