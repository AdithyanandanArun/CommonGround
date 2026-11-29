import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { interpret } from '../adapters/interpreter'
import type { OpenRouterConfig } from '../adapters/openrouter'
import { MAX_SPEECH_LENGTH, SPEECH_VOICE, speakWithSarvam } from '../adapters/sarvam'
import { translate } from '../adapters/translate'
import { transcribeWithWispr } from '../adapters/wispr'
import { ivrDigit, ivrPrompt, type IvrResult } from '../calls/ivr'
import { MAX_ATTEMPTS, dueCalls, isQuietHours, planCalls, timedOut } from '../calls/policy'
import { callScripts } from '../calls/scripts'
import { canSpeak, isE164, startVobizCall } from '../calls/vobiz'
import { sampleGroup } from '../demo/sample'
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
  type DraftResult,
  type GroupState,
  type IntegrationView,
  type Language,
  type MessageView,
  type Session,
  type SettingKey,
} from '../shared/api'
import { transaction } from './db'
import { HttpError, badRequest, conflict, forbidden, notFound } from './errors'
import { createStore, type CallRow, type MemberRow, type MessageRow, type StoredDecision } from './store'

export type ServiceOptions = {
  db: DatabaseSync
  dataDir: string
  publicBaseUrl?: string
  callDelayMs?: number
  fetchImpl?: typeof fetch
  now?: () => Date
  onChange?: (groupId: string) => void
  isOnline?: (memberId: string) => boolean
}

const MAX_MEMBERS = 30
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

  const audioPath = (messageId: string) => join(audioDir, `${messageId}.wav`)

  function settingsOf(groupId: string) {
    return store.settings(groupId)
  }

  function openRouter(groupId: string): OpenRouterConfig | undefined {
    const settings = settingsOf(groupId)
    if (!settings.openrouter_api_key) return undefined
    return {
      apiKey: settings.openrouter_api_key,
      model: settings.openrouter_model,
      fetchImpl,
    }
  }

  async function speechFile(
    groupId: string,
    text: string,
    language: Language,
    sampleRate: 8000 | 24000,
  ): Promise<{ name: string; audio: Buffer }> {
    const apiKey = settingsOf(groupId).sarvam_api_key
    if (!apiKey) throw conflict('Sarvam key not set')
    const name = createHash('sha256')
      .update(JSON.stringify([groupId, text, language, sampleRate, SPEECH_VOICE]))
      .digest('hex')
    const path = join(speechDir, groupId, `${name}.wav`)
    const cached = await readFile(path).catch(() => undefined)
    if (cached) return { name, audio: cached }
    const audio = await speakWithSarvam({ text, language, apiKey, sampleRate, fetchImpl }).catch(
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
      build('wispr', missing('wispr_api_key')),
      build('sarvam', missing('sarvam_api_key')),
      build('openrouter', missing('openrouter_api_key')),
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
    const result = await translate(text, from, targets, openRouter(groupId))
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
        : object(decisions, decisionId, member.id, at)
    const language = stored.find((entry) => entry.decision.id === decisionId)?.languages.at(-1)
    persist(stored, after, language ?? member.language, decisionId)
    store.event(member.groupId, member.id, choice, { decisionId, version: current.number }, at)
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

  async function draft(
    member: MemberRow,
    input: { text: string; language: Language; audio?: Buffer },
  ): Promise<DraftResult> {
    const settings = settingsOf(member.groupId)
    let text = input.text
    if (!text && input.audio) {
      if (!settings.wispr_api_key) throw conflict('Wispr key not set')
      try {
        const result = await transcribeWithWispr({
          audioBase64: input.audio.toString('base64'),
          language: input.language,
          apiKey: settings.wispr_api_key,
          names: store.members(member.groupId).map(({ name }) => name),
          fetchImpl,
        })
        text = result.text.trim()
      } catch {
        throw badRequest('Wispr could not understand this recording. Please try again or type it.')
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
          status: view.status,
          affectedMemberIds: currentVersion(view).affectedMemberIds,
        })),
      },
      openRouter(member.groupId),
    )
    return { message: viewMessage(message), suggestion }
  }

  return {
    store,
    state,
    settingsOf,
    vobizConfig,
    audioPath,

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

    updateMe(member: MemberRow, changes: Partial<Omit<MemberRow, 'id' | 'groupId' | 'isAdmin'>>) {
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

    async speech(member: MemberRow, text: string, language: Language): Promise<Buffer> {
      if (text.length > MAX_SPEECH_LENGTH) throw badRequest('This is too long to speak')
      return (await speechFile(member.groupId, text, language, 24000)).audio
    },

    async callAudio(groupId: string, name: string): Promise<Buffer> {
      const safe = /^[0-9a-f-]{36}$/.test(groupId) && /^[0-9a-f]{64}$/.test(name)
      if (!safe) throw notFound('Recording not found')
      return readFile(join(speechDir, groupId, `${name}.wav`)).catch(() => {
        throw notFound('Recording not found')
      })
    },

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
      for (const groupId of store.expiredDemoGroups(before)) {
        for (const id of store.audioIds(groupId)) await rm(audioPath(id), { force: true })
        await rm(join(speechDir, groupId), { recursive: true, force: true })
        store.deleteGroup(groupId)
      }
    },

    async createDemo(): Promise<Session[]> {
      const at = stamp()
      const { sessions, groupId } = transaction(db, () => {
        const group = store.createGroup(sampleGroup.groupName, true, at)
        const members = new Map(
          sampleGroup.members.map((entry) => [
            entry.key,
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

        for (const entry of sampleGroup.messages) {
          const author = member(entry.author)
          const text = entry.text[entry.language]
          const message: MessageRow = {
            id: randomUUID(),
            groupId: group.id,
            memberId: author.id,
            status: 'draft',
            kind: entry.kind,
            language: entry.language,
            text,
            hasAudio: false,
            createdAt: at,
          }
          store.insertMessage(message)
          applyConfirmation(author, message, {
            kind: entry.kind,
            text,
            affectedMemberIds: entry.affects.map((key) => member(key).id),
            dependsOn: entry.dependsOn.map((key) => decisionIds.get(key) ?? ''),
          })
          const decisionId = store.message(message.id)?.decisionId
          if (decisionId) {
            decisionIds.set(entry.key, decisionId)
            for (const key of entry.agreedBy) castVote(member(key), decisionId, 'agree', undefined)
          }
          store.saveTranslations(group.id, text, entry.text)
        }
        return {
          groupId: group.id,
          sessions: [...members.values()].map(sessionFor),
        }
      })
      commit(groupId, () => undefined)
      return sessions
    },
  }
}

export type Service = ReturnType<typeof createService>
