import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import fastifyRateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import fastifyWebsocket from '@fastify/websocket'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import type { WebSocket } from 'ws'
import { gatherXml, sayAndHangupXml, verifyVobizSignature } from '../calls/vobiz'
import { SETTING_KEYS, type SettingKey, type SocketEvent } from '../shared/api'
import { HttpError, badRequest, forbidden } from './errors'
import { createService, type ServiceOptions } from './service'
import type { CallRow, MemberRow } from './store'
import * as validate from './validate'
import { readPreviousVisit } from './summary'
import { localAuth } from './auth'

export type AppOptions = Omit<ServiceOptions, 'onChange' | 'isOnline'> & {
  webDir?: string
  trustProxy?: boolean
}

type IdParams = { Params: { id: string } }

const MAX_AUDIO_BYTES = 6 * 1024 * 1024

const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'self' ws: wss:",
  "frame-ancestors 'self'",
  "base-uri 'none'",
].join('; ')

function readAudio(value: unknown): Buffer | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') throw badRequest('Invalid recording')
  const audio = Buffer.from(value, 'base64')
  const isWav =
    audio.length > 44 &&
    audio.toString('latin1', 0, 4) === 'RIFF' &&
    audio.toString('latin1', 8, 12) === 'WAVE'
  if (!isWav || audio.length > MAX_AUDIO_BYTES) throw badRequest('Invalid recording')
  return audio
}

export async function createApp(options: AppOptions) {
  const app = Fastify({
    logger: false,
    bodyLimit: 256 * 1024,
    trustProxy: options.trustProxy ?? false,
  })
  const sockets = new Map<string, Set<WebSocket>>()
  const socketTokens = new WeakMap<WebSocket, string>()
  const pendingGroups = new Set<string>()
  let closed = false

  const broadcast = (groupId: string) => {
    if (closed || pendingGroups.has(groupId)) return
    pendingGroups.add(groupId)
    setImmediate(() => {
      pendingGroups.delete(groupId)
      if (closed) return
      for (const member of service.store.members(groupId)) {
        const open = sockets.get(member.id)
        if (!open?.size) continue
        const event: SocketEvent = { type: 'state', state: service.state(member) }
        const payload = JSON.stringify(event)
        for (const socket of open) {
          if (!service.store.memberByToken(socketTokens.get(socket) ?? '')) { socket.close(4401,'Session ended'); continue }
          if (socket.readyState === 1) socket.send(payload)
        }
      }
    })
  }

  const service = createService({
    ...options,
    onChange: broadcast,
    isOnline: (memberId) => Boolean(sockets.get(memberId)?.size),
  })

  await app.register(fastifyRateLimit, { max: 400, timeWindow: '1 minute' })
  await app.register(fastifyWebsocket, { options: { maxPayload: 1024 } })

  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_request, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(body as string)))
    },
  )

  app.addHook('preClose', async () => {
    closed = true
  })

  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-content-type-options', 'nosniff')
    reply.header('referrer-policy', 'no-referrer')
    reply.header('permissions-policy', 'microphone=(self)')
    reply.header('content-security-policy', contentSecurityPolicy)
  })

  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    const status = error instanceof HttpError ? error.status : (error.statusCode ?? 500)
    if (status >= 500) console.error(error)
    reply.status(status).send({ error: status >= 500 ? 'Something went wrong' : error.message })
  })

  const tokenOf = (request: FastifyRequest): string => {
    const header = request.headers.authorization
    if (header?.startsWith('Bearer ')) return header.slice(7)
    const query = request.query as { token?: unknown }
    return typeof query.token === 'string' ? query.token : ''
  }

  const me = (request: FastifyRequest): MemberRow => {
    const token = tokenOf(request)
    const member = token ? service.store.memberByToken(token) : undefined
    if (!member) throw new HttpError(401, 'Please join the group again')
    return member
  }

  const ok = { ok: true }
  const strict = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }

  const auth = localAuth(options.db)
  const accountSessions = (id: string, token: string) => service.accountGroups(id).map((session) => { auth.bind(session.token, token); return session })
  const legacy = () => { if (options.allowLegacyAccess === false && !options.testingMode) throw forbidden('Please create an account or log in first') }
  app.addHook('preHandler', async (request) => {
    // Revoked sessions must not keep receiving live group updates.
    for (const [id, open] of sockets) for (const socket of open) {
      const token = socketTokens.get(socket)
      if (token && !service.store.memberByToken(token)) { socket.close(4401, 'Session ended'); open.delete(socket) }
      if (!open.size) sockets.delete(id)
    }
  })
  const credentials = (value: unknown) => {
    const body = validate.asBody(value)
    const email = validate.text(body, 'email', 254).toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('Enter a valid email address')
    const password = body.password
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw badRequest('Use a password between 8 and 128 characters')
    return { body, email, password }
  }
  const authLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }
  app.post('/api/auth/register', authLimit, async (request, reply) => {
    const { body, email, password } = credentials(request.body)
    const profile = request.headers.authorization ? me(request) : undefined
    const account = await auth.register(validate.text(body, 'name', 40), email, password, profile?.profileId, body.language === undefined ? 'en' : validate.language(body))
    if (profile) service.updateProfile(profile, { name: account.name, language: account.language })
    reply.header('cache-control', 'no-store')
    const token = auth.issue(account)
    return { account, token, sessions: accountSessions(account.id, token), recoveryCodes: auth.recoveryCodes(account.id) }
  })
  app.post('/api/auth/login', authLimit, async (request, reply) => {
    const { email, password } = credentials(request.body)
    const account = await auth.login(email, password)
    reply.header('cache-control', 'no-store')
    const token = auth.issue(account)
    return { account, token, sessions: accountSessions(account.id, token) }
  })
  app.get('/api/auth/me', async (request, reply) => {
    const account = auth.resolve(tokenOf(request))
    reply.header('cache-control', 'no-store')
    return { account, sessions: accountSessions(account.id, tokenOf(request)) }
  })
  app.post('/api/auth/logout', async (request) => {
    auth.logout(tokenOf(request))
    for (const open of sockets.values()) for (const socket of open) if (!service.store.memberByToken(socketTokens.get(socket) ?? '')) socket.close(4401, 'Logged out')
    return ok
  })
  app.post('/api/auth/recover', authLimit, async (request) => {
    const { body, email, password } = credentials(request.body)
    await auth.recover(email, validate.text(body, 'recoveryCode', 100), password)
    return ok
  })
  app.post('/api/account/recovery-codes', authLimit, async (request) => {
    const account = auth.resolve(tokenOf(request))
    await auth.login(account.email, validate.text(validate.asBody(request.body), 'password', 128))
    return { recoveryCodes: auth.recoveryCodes(account.id) }
  })
  app.get('/api/account/export', async (request, reply) => {
    const account = auth.resolve(tokenOf(request))
    reply.header('cache-control', 'no-store')
    return { account, exportedAt: new Date().toISOString(), groups: service.store.memberships(account.id).map((member) => {
      const state = service.state(member)
      // Export shared conversation, never other members' phone numbers or credentials.
      return { group: state.group, messages: state.messages.filter((message) => message.status === 'posted' || message.memberId === member.id), decisions: state.decisions, members: state.members.map(({id,name,language}) => ({id,name,language})) }
    }) }
  })
  app.delete('/api/account', authLimit, async (request) => {
    const account = auth.resolve(tokenOf(request))
    await auth.login(account.email, validate.text(validate.asBody(request.body), 'password',128))
    await service.deleteAccount(account.id)
    for (const open of sockets.values()) for (const socket of open) if (!service.store.memberByToken(socketTokens.get(socket) ?? '')) socket.close(4401,'Account deleted')
    return ok
  })
  app.post('/api/account/groups', strict, async (request) => {
    const account = auth.resolve(tokenOf(request))
    const body = validate.asBody(request.body)
    const session = service.accountGroup(account, body.inviteCode
      ? { inviteCode: validate.text(body, 'inviteCode', 64), phone: validate.phone(body), callOptIn: validate.flag(body, 'callOptIn') }
      : { groupName: validate.text(body, 'groupName', 60), phone: validate.phone(body), callOptIn: validate.flag(body, 'callOptIn') })
    auth.bind(session.token, tokenOf(request))
    return session
  })

  app.get('/api/health', async () => ok)

  app.post('/api/demo', strict, async () => ({ sessions: await service.createDemo() }))

  app.post('/api/groups', strict, async (request) => {
    const body = validate.asBody(request.body)
    if (request.headers.authorization) return service.createGroupAs(me(request), validate.text(body, 'groupName', 60))
    legacy()
    return service.createGroup({
      groupName: validate.text(body, 'groupName', 60),
      name: validate.text(body, 'name', 40),
      language: validate.language(body),
      phone: validate.phone(body),
      callOptIn: validate.flag(body, 'callOptIn'),
    })
  })

  app.get<{ Params: { code: string } }>('/api/invites/:code', strict, async (request) => {
    const group = service.store.groupByInvite(request.params.code)
    if (!group) throw new HttpError(404, 'Invite not found')
    return { groupName: group.name }
  })

  app.post('/api/join', strict, async (request) => {
    legacy()
    const body = validate.asBody(request.body)
    return service.join({
      inviteCode: validate.text(body, 'inviteCode', 64),
      name: validate.text(body, 'name', 40),
      language: validate.language(body),
      phone: validate.phone(body),
      callOptIn: validate.flag(body, 'callOptIn'),
    })
  })

  app.get('/api/profiles', async (request) => ({ profiles: service.profiles(me(request)) }))
  app.get('/api/my-groups', async (request) => ({ sessions: service.myGroups(me(request)) }))
  app.post('/api/join-with-profile', strict, async (request) => {
    const body = validate.asBody(request.body)
    return service.joinWithProfile(me(request), validate.text(body, 'inviteCode', 64))
  })
  app.post('/api/groups/from-profiles', strict, async (request) => {
    const body = validate.asBody(request.body)
    return service.createGroupWithProfiles(me(request), validate.text(body, 'groupName', 60), validate.ids(body, 'profileIds'))
  })

  app.delete('/api/group', async (request) => {
    const member = me(request)
    const memberIds = service.store.members(member.groupId).map((entry) => entry.id)
    await service.deleteGroup(member)
    for (const id of memberIds) for (const socket of sockets.get(id) ?? []) socket.close(4401, 'Group deleted')
    return ok
  })
  app.patch('/api/profile', async (request) => {
    const body = validate.asBody(request.body)
    service.updateProfile(me(request), {
      ...('name' in body ? { name: validate.text(body, 'name', 40) } : {}),
      ...('language' in body ? { language: validate.language(body) } : {}),
    })
    return ok
  })

  app.post('/api/group/leave', async (request) => {
    const member = me(request)
    service.leaveGroup(member)
    for (const socket of sockets.get(member.id) ?? []) socket.close(4401, 'Left group')
    return ok
  })
  app.get('/api/visit', async (request, reply) => { reply.header('cache-control', 'no-store'); return service.visit(me(request)) })
  app.put('/api/visit', async (request) => {
    const body = validate.asBody(request.body)
    const snapshot = readPreviousVisit(body.snapshot)
    if (!snapshot || !Number.isInteger(body.revision)) throw badRequest('Invalid visit snapshot')
    service.saveVisit(me(request), body.revision as number, snapshot)
    return ok
  })
  app.get('/api/state', async (request) => service.state(me(request)))
  app.get('/api/inbox', async (request) => ({ groups: service.inbox(me(request)) }))
  app.post('/api/conversation/reconcile', strict, async (request) => service.reconcileConversation(me(request)))
  app.post<IdParams>('/api/messages/:id/respond', async (request) => {
    const body = validate.asBody(request.body)
    service.respondToMessage(me(request), request.params.id, validate.choice(body.choice), validate.optionalText(body, 'decisionId', 100), body.version === undefined ? undefined : validate.versionNumber(body.version), body.actionIndex === undefined ? undefined : Number.isInteger(body.actionIndex) && Number(body.actionIndex) >= 0 && Number(body.actionIndex) < 5 ? Number(body.actionIndex) : (() => { throw badRequest('Invalid contribution') })())
    return ok
  })
  app.post('/api/read', async (request) => {
    service.markRead(me(request), validate.text(validate.asBody(request.body), 'messageId', 100))
    return ok
  })
  app.post('/api/summary', { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    return service.summary(me(request), readPreviousVisit(validate.asBody(request.body).previous))
  })
  app.post('/api/translations/refresh', strict, async (request) => { await service.translateMessages(me(request)); return ok })
  app.post<IdParams>('/api/members/:id/call', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request) => {
    service.requestCall(me(request), request.params.id)
    return ok
  })
  app.post<IdParams>('/api/messages/:id/send', async (request) => {
    const body = validate.asBody(request.body)
    const targets: Record<string,{decisionId:string;version:number}> = {}
    if (body.targets !== undefined) {
      const raw = validate.asBody(body.targets)
      if (Object.keys(raw).length > 5) throw badRequest('Too many targets')
      for (const [key,value] of Object.entries(raw)) {
        if (!/^[0-4]$/.test(key)) throw badRequest('Invalid action')
        const item = validate.asBody(value)
        targets[key] = {decisionId:validate.text(item,'decisionId',100),version:validate.versionNumber(item.version)}
      }
    }
    return service.sendAutomatically(me(request), request.params.id, validate.text(body,'text',2000),targets,validate.flag(body,'asChat'))
  })

  app.post('/api/speech', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const member = me(request)
    const body = validate.asBody(request.body)
    const rate = body.rate ?? .9
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < .7 || rate > 1.2) throw badRequest('Invalid speaking speed')
    reply.header('cache-control', 'no-store')
    return service.speech(member, validate.text(body, 'text', 2000), validate.language(body), rate)
  })

  app.post(
    '/api/messages',
    { bodyLimit: 9 * 1024 * 1024, config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (request) => {
      const member = me(request)
      const body = validate.asBody(request.body)
      return service.draft(member, {
        text: validate.optionalText(body, 'text', 2000) ?? '',
        language: validate.language(body),
        audio: readAudio(body.audioBase64),
      })
    },
  )

  app.post<IdParams>('/api/messages/:id/confirm', async (request) => {
    service.confirm(me(request), request.params.id, validate.confirmation(request.body))
    return ok
  })

  app.delete<IdParams>('/api/messages/:id', async (request) => {
    await service.discard(me(request), request.params.id)
    return ok
  })

  app.get<IdParams>('/api/messages/:id/audio', async (request, reply) => {
    const audio = await service.audio(me(request), request.params.id)
    return reply.header('cache-control', 'private, max-age=3600').type('audio/wav').send(audio)
  })

  app.post<IdParams>('/api/decisions/:id/vote', async (request) => {
    const body = validate.asBody(request.body)
    const version = body.version === undefined ? undefined : validate.versionNumber(body.version)
    service.vote(me(request), request.params.id, validate.choice(body.choice), version)
    return ok
  })

  app.post<IdParams>('/api/decisions/:id/acknowledge', async (request) => {
    const body = validate.asBody(request.body)
    service.acknowledge(me(request), request.params.id, validate.versionNumber(body.version))
    return ok
  })

  app.post<IdParams>('/api/decisions/:id/withdraw', async (request) => {
    const body = validate.asBody(request.body)
    service.withdraw(
      me(request),
      request.params.id,
      validate.optionalText(body, 'reason', 300) ?? 'withdrawn',
    )
    return ok
  })

  app.post('/api/members', async (request) => {
    const body = validate.asBody(request.body)
    service.addMember(me(request), {
      name: validate.text(body, 'name', 40),
      language: validate.language(body),
      phone: validate.phone(body),
      callOptIn: validate.flag(body, 'callOptIn'),
    })
    return ok
  })

  app.patch('/api/me', async (request) => {
    const body = validate.asBody(request.body)
    service.updateMe(me(request), {
      ...('name' in body ? { name: validate.text(body, 'name', 40) } : {}),
      ...('language' in body ? { language: validate.language(body) } : {}),
      ...('phone' in body ? { phone: validate.phone(body) } : {}),
      ...('callOptIn' in body ? { callOpptIn: validate.flag(body, 'callOptIn') } : {}),
    })
    return ok
  })

  app.post<IdParams>('/api/notifications/:id/read', async (request) => {
    service.readNotification(me(request), request.params.id)
    return ok
  })

  app.put('/api/settings', async (request) => {
    legacy()
    const body = validate.asBody(request.body)
    const values: Partial<Record<SettingKey, string>> = {}
    for (const [key, value] of Object.entries(body)) {
      if (!SETTING_KEYS.includes(key as SettingKey)) throw badRequest('Unknown setting')
      if (typeof value !== 'string' || value.length > 400) throw badRequest('Invalid setting')
      values[key as SettingKey] = value.trim()
    }
    service.saveSettings(me(request), values)
    return ok
  })

  // Group admins set the group's own Sarvam key. Rate-limited because each attempt is a credential write.
  app.put('/api/voice-settings', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request) => {
    const member = me(request)
    const key = validate.sarvamKey(validate.asBody(request.body))
    return { ok: true, voiceSetup: service.saveVoiceKey(member, key) }
  })

  app.post<IdParams>('/api/calls/:id/answer', async (request) => {
    service.answer(service.simulatedCall(me(request), request.params.id))
    return ok
  })

  app.post<IdParams>('/api/calls/:id/decline', async (request) => {
    service.hangUp(service.simulatedCall(me(request), request.params.id))
    return ok
  })

  app.post<IdParams>('/api/calls/:id/digit', async (request) => {
    const body = validate.asBody(request.body)
    const digit = validate.text(body, 'digit', 1)
    service.press(service.simulatedCall(me(request), request.params.id), digit)
    return ok
  })

  const vobizCall = (request: FastifyRequest<IdParams>): CallRow => {
    const call = service.store.call(request.params.id)
    const config = call && service.vobizConfig(call.groupId)
    if (!call || call.provider !== 'vobiz' || !config) throw forbidden('Unknown call')
    const signature = request.headers['x-vobiz-signature']
    const valid = verifyVobizSignature({
      authToken: config.authToken,
      url: `${config.baseUrl}${request.url.split('?')[0]}`,
      params: (request.body ?? {}) as Record<string, string>,
      signature: typeof signature === 'string' ? signature : '',
    })
    if (!valid) throw forbidden('Invalid signature')
    return call
  }

  const digitUrl = (call: CallRow) =>
    `${service.vobizConfig(call.groupId)?.baseUrl}/api/vobiz/${call.id}/digit`

  const xml = (reply: FastifyReply, body: string) => reply.type('application/xml').send(body)

  app.post<IdParams>('/api/vobiz/:id/answer', async (request, reply) => {
    const call = vobizCall(request)
    const text = service.answer(call)
    const language = service.callContext(call).member.language
    return xml(reply, gatherXml({ action: digitUrl(call), text, language }))
  })

  app.post<IdParams>('/api/vobiz/:id/digit', async (request, reply) => {
    const call = vobizCall(request)
    const language = service.callContext(call).member.language
    const digit = String((request.body as Record<string, string> | null)?.Digits ?? '')
    const result = service.press(call, digit)
    if (result.step === 'done') {
      return xml(reply, sayAndHangupXml({ text: service.goodbye(call, result), language }))
    }
    return xml(reply, gatherXml({ action: digitUrl(call), text: result.say, language }))
  })

  app.post<IdParams>('/api/vobiz/:id/hangup', async (request) => {
    service.hangUp(vobizCall(request))
    return ok
  })

  app.get('/api/socket', { websocket: true }, (socket, request) => {
    socketTokens.set(socket, tokenOf(request))
    const token = tokenOf(request)
    const member = token ? service.store.memberByToken(token) : undefined
    if (!member) {
      socket.close(4401, 'Please join the group again')
      return
    }
    const open = sockets.get(member.id) ?? new Set<WebSocket>()
    sockets.set(member.id, open)
    open.add(socket)
    const remove = () => {
      open.delete(socket)
      if (open.size === 0) sockets.delete(member.id)
      broadcast(member.groupId)
    }
    socket.on('close', remove)
    socket.on('error', () => socket.close())
    broadcast(member.groupId)
  })

  const webDir = options.webDir && resolve(options.webDir)
  if (webDir && existsSync(webDir)) {
    await app.register(fastifyStatic, { root: webDir })
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api')) {
        return reply.sendFile('index.html')
      }
      return reply.status(404).send({ error: 'Not found' })
    })
  }

  return { app, service }
}
