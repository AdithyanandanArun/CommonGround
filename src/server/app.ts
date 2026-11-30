import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import fastifyRateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import fastifyWebsocket from '@fastify/websocket'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import type { WebSocket } from 'ws'
import { inboundFallbackXml, inboundResponseXml, type InboundTurn } from '../calls/inbound'
import { canSpeak, gatherXml, hangupXml, sayAndHangupXml, verifyVobizCallback, verifyVobizSignature } from '../calls/vobiz'
import { SETTING_KEYS, type SettingKey, type SocketEvent } from '../shared/api'
import { HttpError, badRequest, forbidden } from './errors'
import { assertSameSite, createAccess, createCookies, normalizeCode, normalizeDestination, type Channel, type PublicAuthOptions } from './access'
import { createService, type ServiceOptions } from './service'
import type { CallRow, MemberRow } from './store'
import * as validate from './validate'

export type AppOptions = Omit<ServiceOptions, 'onChange' | 'isOnline' | 'publicMode'> & {
  webDir?: string
  trustProxy?: boolean
  // Public sign-up. Absent means the private/local behaviour, unchanged.
  publicAuth?: PublicAuthOptions
}

type IdParams = { Params: { id: string } }

const MAX_AUDIO_BYTES = 6 * 1024 * 1024
const MAX_TRANSCRIPTION_BYTES = 1024 * 1024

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

function readAudio(value: unknown, maxBytes = MAX_AUDIO_BYTES): Buffer | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') throw badRequest('Invalid recording')
  const audio = Buffer.from(value, 'base64')
  const isWav =
    audio.length > 44 &&
    audio.toString('latin1', 0, 4) === 'RIFF' &&
    audio.toString('latin1', 8, 12) === 'WAVE'
  if (!isWav || audio.length > maxBytes) throw badRequest('Invalid recording')
  return audio
}

export async function createApp(options: AppOptions) {
  const app = Fastify({
    logger: false,
    bodyLimit: 256 * 1024,
    trustProxy: options.trustProxy ?? false,
  })
  const sockets = new Map<string, Set<WebSocket>>()
  // Open sockets by application session (public mode), so sign-out and expiry can close them.
  const accessSockets = new Map<string, Set<WebSocket>>()
  const nowMs = () => (options.now ?? (() => new Date()))().getTime()
  const access = options.publicAuth
    ? createAccess({ ...options.publicAuth, fetchImpl: options.publicAuth.fetchImpl ?? options.fetchImpl }, options.now)
    : undefined
  const cookies = options.publicAuth ? createCookies(options.publicAuth) : undefined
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
        for (const socket of open) if (socket.readyState === 1) socket.send(payload)
      }
    })
  }

  const service = createService({
    ...options,
    publicMode: options.publicAuth && { groupKeysEncryptionKey: options.publicAuth.groupKeysEncryptionKey },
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

  const closeAccessSockets = (hash: string) => {
    for (const socket of accessSockets.get(hash) ?? []) socket.close(4401, 'Please sign in again')
    accessSockets.delete(hash)
  }
  // Sessions can also end by expiry; drop their sockets within a minute.
  const sweeper = access
    ? setInterval(() => {
        const at = new Date(nowMs()).toISOString()
        for (const hash of [...accessSockets.keys()]) if (!service.store.isAccessSessionLive(hash, at)) closeAccessSockets(hash)
      }, 30_000)
    : undefined
  sweeper?.unref()

  app.addHook('preClose', async () => {
    closed = true
    if (sweeper) clearInterval(sweeper)
  })

  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-content-type-options', 'nosniff')
    reply.header('referrer-policy', 'no-referrer')
    reply.header('permissions-policy', 'microphone=(self)')
    reply.header('content-security-policy', contentSecurityPolicy)
  })

  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    const status = error instanceof HttpError ? error.status : (error.statusCode ?? 500)
    const known = error instanceof HttpError || status < 500
    if (!known) console.error(error)
    reply.status(status).send({ error: known ? error.message : 'Something went wrong' })
  })

  const tokenOf = (request: FastifyRequest): string => {
    const header = request.headers.authorization
    if (header?.startsWith('Bearer ')) return header.slice(7)
    const query = request.query as { token?: unknown }
    return typeof query.token === 'string' ? query.token : ''
  }

  // The signed-in application session (public mode only), from the HttpOnly cookie.
  const sessionOf = (request: FastifyRequest) => {
    const cookie = cookies?.read(request)
    return cookie ? service.store.accessSession(cookie, new Date(nowMs()).toISOString()) : undefined
  }

  const accountOf = (request: FastifyRequest): string => {
    const session = sessionOf(request)
    if (!session) throw new HttpError(401, 'Please sign in again')
    return session.accountId
  }

  // Public mode: a membership token only works together with a live session of the account it belongs to.
  const me = (request: FastifyRequest): MemberRow => {
    const token = tokenOf(request)
    const member = token ? service.store.memberByToken(token) : undefined
    if (!member) throw new HttpError(401, 'Please join the group again')
    if (access && !service.memberBelongs(member, accountOf(request))) throw new HttpError(401, 'Please sign in again')
    return member
  }

  const ok = { ok: true }
  const strict = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }

  app.get('/api/health', async () => ok)

  const publicAccess = { enabled: Boolean(access), smsEnabled: Boolean(access?.smsEnabled) }

  app.get('/api/access', async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const session = sessionOf(request)
    return session
      ? { ...publicAccess, signedIn: true, accountId: session.accountId }
      : { ...publicAccess, signedIn: false }
  })

  const channelOf = (body: Record<string, unknown>): Channel => {
    if (body.channel !== 'email' && body.channel !== 'sms') throw badRequest('Invalid channel')
    return body.channel
  }
  const unavailable = () => new HttpError(404, 'Not found')

  app.post('/api/access/code', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (!access) throw unavailable()
    assertSameSite(request, options.publicBaseUrl)
    const body = validate.asBody(request.body)
    const channel = channelOf(body)
    reply.header('cache-control', 'no-store')
    await access.requestCode(channel, normalizeDestination(channel, body.destination))
    return ok
  })

  app.post('/api/access/verify', { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (!access || !cookies) throw unavailable()
    assertSameSite(request, options.publicBaseUrl)
    const body = validate.asBody(request.body)
    const channel = channelOf(body)
    const subject = await access.verifyCode(channel, normalizeDestination(channel, body.destination), normalizeCode(body.code))
    const accountId = service.accountFor(subject)
    // A fresh nonce on every sign-in; any session this browser held before is ended.
    const previous = sessionOf(request)
    const at = new Date(nowMs())
    if (previous) {
      service.store.revokeAccessSession(previous.hash, at.toISOString())
      closeAccessSockets(previous.hash)
    }
    const token = service.store.createAccessSession(accountId, at.toISOString(), new Date(at.getTime() + cookies.ttlMs).toISOString())
    cookies.set(request, reply, token)
    reply.header('cache-control', 'no-store')
    return { accountId, sessions: service.accountSessions(accountId) }
  })

  app.post('/api/access/sign-out', async (request, reply) => {
    if (!access || !cookies) return ok
    assertSameSite(request, options.publicBaseUrl)
    const session = sessionOf(request)
    if (session) {
      service.store.revokeAccessSession(session.hash, new Date(nowMs()).toISOString())
      closeAccessSockets(session.hash)
    }
    cookies.clear(request, reply)
    reply.header('cache-control', 'no-store')
    return ok
  })

  app.post('/api/demo', strict, async (request) => ({
    sessions: await service.createDemo(access ? accountOf(request) : undefined),
  }))

  app.post('/api/groups', strict, async (request) => {
    const body = validate.asBody(request.body)
    const accountId = access ? accountOf(request) : undefined
    if (request.headers.authorization) return service.createGroupAs(me(request), validate.text(body, 'groupName', 60))
    return service.createGroup({
      groupName: validate.text(body, 'groupName', 60),
      name: validate.text(body, 'name', 40),
      language: validate.language(body),
      phone: validate.phone(body),
      callOptIn: validate.flag(body, 'callOptIn'),
      profileId: accountId,
    })
  })

  app.get<{ Params: { code: string } }>('/api/invites/:code', strict, async (request) => {
    const group = service.openInvite(request.params.code)
    if (!group) throw new HttpError(404, 'Invite not found')
    return { groupName: group.name }
  })

  app.post('/api/join', strict, async (request) => {
    const body = validate.asBody(request.body)
    const accountId = access ? accountOf(request) : undefined
    return service.join({
      profileId: accountId,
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

  app.get('/api/state', async (request) => service.state(me(request)))

  app.post('/api/speech', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const member = me(request)
    const body = validate.asBody(request.body)
    const rate = body.rate ?? .9
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < .7 || rate > 1.2) throw badRequest('Invalid speaking speed')
    reply.header('cache-control', 'no-store')
    return service.speech(member, validate.text(body, 'text', 2000), validate.language(body), rate)
  })

  app.post(
    '/api/transcriptions',
    { bodyLimit: 1536 * 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const member = me(request)
      const body = validate.asBody(request.body)
      reply.header('cache-control', 'no-store')
      const audio = readAudio(body.audioBase64, MAX_TRANSCRIPTION_BYTES)
      if (!audio) throw badRequest('Invalid recording')
      return service.transcription(member, { audio, language: validate.language(body) })
    },
  )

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

  const ask = async (call: CallRow, text: string): Promise<string> => {
    const language = service.callContext(call).member.language
    const audioUrl = await service.callAudioUrl(call.groupId, text, language)
    if (!audioUrl && !canSpeak(language)) {
      service.failCall(call)
      return hangupXml()
    }
    return gatherXml({ action: digitUrl(call), text, language, audioUrl })
  }

  const xml = (reply: FastifyReply, body: string) => reply.type('application/xml').send(body)

  app.post<IdParams>('/api/vobiz/:id/answer', async (request, reply) => {
    const call = vobizCall(request)
    const text = service.answer(call)
    return xml(reply, await ask(call, text))
  })

  app.post<IdParams>('/api/vobiz/:id/digit', async (request, reply) => {
    const call = vobizCall(request)
    const digit = String((request.body as Record<string, string> | null)?.Digits ?? '')
    const result = service.press(call, digit)
    if (result.step !== 'done') return xml(reply, await ask(call, result.say))
    const text = service.goodbye(call, result)
    const language = service.callContext(call).member.language
    const audioUrl = await service.callAudioUrl(call.groupId, text, language)
    if (!audioUrl && !canSpeak(language)) return xml(reply, hangupXml())
    return xml(reply, sayAndHangupXml({ text, language, audioUrl }))
  })

  app.post<IdParams>('/api/vobiz/:id/hangup', async (request) => {
    service.hangUp(vobizCall(request))
    return ok
  })

  // Authenticated PIN for the member's own dial-in call. Returned once; only a salted digest is stored.
  app.post<IdParams>('/api/decisions/:id/dial-in-pin', strict, async (request, reply) => {
    const member = me(request)
    const body = request.body === undefined ? {} : validate.asBody(request.body)
    const version = body.version === undefined ? undefined : validate.versionNumber(body.version)
    reply.header('cache-control', 'no-store')
    return service.issueDialInPin(member, request.params.id, version)
  })

  // Inbound dial-in callbacks (Vobiz answer_url / hangup_url). Each request must carry a valid
  // X-Vobiz-Signature (V1, form parameters) plus an X-Vobiz-Signature-V3 or -V2 nonce signature.
  // Answer opens the call; each Gather answers on its own signed /turn/<n> path (see inboundTurnUrl).
  const inboundCallback = (request: FastifyRequest) => {
    const config = service.inboundConfig
    if (!config) throw new HttpError(404, 'Not found')
    const params = (request.body ?? {}) as Record<string, string>
    const header = (name: string) => {
      const value = request.headers[name]
      return typeof value === 'string' ? value : undefined
    }
    const valid = verifyVobizCallback({
      authToken: config.authToken,
      url: `${config.baseUrl}${request.url.split('?')[0]}`,
      params,
      headers: {
        signature: header('x-vobiz-signature'),
        signatureV2: header('x-vobiz-signature-v2'),
        nonceV2: header('x-vobiz-signature-v2-nonce'),
        signatureV3: header('x-vobiz-signature-v3'),
        nonceV3: header('x-vobiz-signature-v3-nonce'),
      },
    })
    if (!valid) throw forbidden('Invalid signature')
    return { config, params }
  }
  const inboundField = (params: Record<string, string>, key: string): string => {
    const value = params[key]
    return typeof value === 'string' ? value.trim() : ''
  }

  // `turn` is undefined on the answer URL and the Gather number on a turn URL. A turn URL that does
  // not carry a valid number is treated as unknown, which can only produce a stale re-prompt or a goodbye.
  const inboundStep = (request: FastifyRequest, reply: FastifyReply, turn: number | undefined) => {
    const { config, params } = inboundCallback(request)
    const callUuid = inboundField(params, 'CallUUID')
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(callUuid)) throw badRequest('Invalid call')
    let result: InboundTurn
    try {
      result = service.inboundTurn({
        callUuid,
        event: inboundField(params, 'Event'),
        to: inboundField(params, 'To'),
        digits: inboundField(params, 'Digits'),
        speech: inboundField(params, 'Speech'),
        turn,
      })
    } catch (error) {
      // Never log the caller's digits or speech. Fail to a safe spoken goodbye with a 200 so Vobiz does not retry.
      console.error('Inbound voice turn failed', error instanceof Error ? error.name : 'unknown')
      return xml(reply, inboundFallbackXml())
    }
    return xml(reply, inboundResponseXml(result, config.baseUrl))
  }

  app.post('/api/vobiz/inbound/answer', async (request, reply) => inboundStep(request, reply, undefined))

  app.post<{ Params: { turn: string } }>('/api/vobiz/inbound/turn/:turn', async (request, reply) => {
    const raw = request.params.turn
    return inboundStep(request, reply, /^\d{1,6}$/.test(raw) ? Number(raw) : -1)
  })

  app.post('/api/vobiz/inbound/hangup', async (request) => {
    const { params } = inboundCallback(request)
    const callUuid = inboundField(params, 'CallUUID')
    if (/^[A-Za-z0-9_-]{1,80}$/.test(callUuid)) service.hangUpInbound(callUuid)
    return ok
  })

  app.get<{ Params: { groupId: string; file: string } }>(
    '/api/call-audio/:groupId/:file',
    async (request, reply) => {
      const name = request.params.file.replace(/\.wav$/, '')
      const audio = await service.callAudio(request.params.groupId, name)
      return reply.type('audio/wav').send(audio)
    },
  )

  app.get('/api/socket', { websocket: true }, (socket, request) => {
    const token = tokenOf(request)
    const member = token ? service.store.memberByToken(token) : undefined
    if (!member) {
      socket.close(4401, 'Please join the group again')
      return
    }
    // Public mode: the socket must belong to a live session of the member's own account.
    let sessionHash: string | undefined
    if (access) {
      try {
        assertSameSite(request, options.publicBaseUrl)
      } catch {
        socket.close(4403, 'Request not allowed')
        return
      }
      const session = sessionOf(request)
      if (!session || !service.memberBelongs(member, session.accountId)) {
        socket.close(4401, 'Please sign in again')
        return
      }
      sessionHash = session.hash
      const bound = accessSockets.get(sessionHash) ?? new Set<WebSocket>()
      accessSockets.set(sessionHash, bound)
      bound.add(socket)
    }
    const open = sockets.get(member.id) ?? new Set<WebSocket>()
    sockets.set(member.id, open)
    open.add(socket)
    const remove = () => {
      if (sessionHash) {
        const bound = accessSockets.get(sessionHash)
        bound?.delete(socket)
        if (bound?.size === 0) accessSockets.delete(sessionHash)
      }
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
