import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { HttpError, badRequest } from './errors'

// Public sign-in: a server-side exchange of a 6-digit one-time code with Supabase Auth. The browser only
// ever talks to this server. Provider credentials and provider tokens never reach the client; the only
// thing a client holds is an opaque application session in an HttpOnly cookie.

export type Channel = 'email' | 'sms'

export type PublicAuthOptions = {
  supabaseUrl: string
  publishableKey: string
  smsEnabled: boolean
  // 32 raw bytes. Required: it seals every provider key a group saves.
  groupKeysEncryptionKey: Buffer
  // Server-only test switch: allow an http loopback provider URL and non-Secure cookies on loopback hosts.
  allowLoopbackHttp?: boolean
  sessionTtlMs?: number
  fetchImpl?: typeof fetch
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000
const PROVIDER_TIMEOUT_MS = 8000
const MAX_PROVIDER_BYTES = 64 * 1024

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.toLowerCase())
}

function isLoopbackAddress(ip: string): boolean {
  return ip === '::1' || ip.startsWith('127.') || ip.startsWith('::ffff:127.')
}

// Public mode is on only for PUBLIC_SIGNUP=true. Then a missing or unsafe setting stops startup
// instead of quietly running a half-configured public service.
export function publicAuthFromEnv(env: NodeJS.ProcessEnv): PublicAuthOptions | undefined {
  if (env.PUBLIC_SIGNUP?.trim() !== 'true') return undefined
  const supabaseUrl = env.SUPABASE_URL?.trim().replace(/\/+$/, '') ?? ''
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY?.trim() ?? ''
  if (!supabaseUrl || !publishableKey) {
    throw new Error('PUBLIC_SIGNUP=true needs SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY')
  }
  const allowLoopbackHttp = env.PUBLIC_ALLOW_LOOPBACK_HTTP?.trim() === 'true'
  let url: URL
  try {
    url = new URL(supabaseUrl)
  } catch {
    throw new Error('SUPABASE_URL is not a valid URL')
  }
  const secure = url.protocol === 'https:'
  const loopbackTest = allowLoopbackHttp && url.protocol === 'http:' && isLoopbackHost(url.hostname)
  if (!secure && !loopbackTest) {
    throw new Error('SUPABASE_URL must be https (http is allowed only for a loopback test with PUBLIC_ALLOW_LOOPBACK_HTTP=true)')
  }
  const raw = env.GROUP_KEYS_ENCRYPTION_KEY?.trim() ?? ''
  const key = /^[A-Za-z0-9+/_-]+={0,2}$/.test(raw) ? Buffer.from(raw, 'base64') : Buffer.alloc(0)
  if (key.length !== 32) {
    throw new Error('PUBLIC_SIGNUP=true needs GROUP_KEYS_ENCRYPTION_KEY, 32 random bytes encoded as base64')
  }
  return {
    supabaseUrl,
    publishableKey,
    smsEnabled: env.SUPABASE_SMS_ENABLED?.trim() === 'true',
    groupKeysEncryptionKey: key,
    allowLoopbackHttp,
  }
}

// ---- Sealed group keys -------------------------------------------------------------------------

const SEALED = 'enc:v1:'

export const isSealed = (value: string) => value.startsWith(SEALED)

// AES-256-GCM with a fresh IV per value. The group and setting name are authenticated, so a sealed value
// copied to another group or setting does not open.
export function createSecretBox(key: Buffer) {
  if (key.length !== 32) throw new Error('The group key encryption key must be 32 bytes')
  const aad = (groupId: string, setting: string) => Buffer.from(`common-ground:group-key:v1:${groupId}:${setting}`)
  return {
    seal(groupId: string, setting: string, value: string): string {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(aad(groupId, setting))
      const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return `${SEALED}${[iv, cipher.getAuthTag(), body].map((part) => part.toString('base64url')).join('.')}`
    },
    // Returns undefined for anything that does not open; callers treat that as "no key saved".
    open(groupId: string, setting: string, stored: string): string | undefined {
      if (!isSealed(stored)) return undefined
      try {
        const [iv, tag, body] = stored.slice(SEALED.length).split('.').map((part) => Buffer.from(part, 'base64url'))
        if (!iv || !tag || !body || iv.length !== 12 || tag.length !== 16) return undefined
        const decipher = createDecipheriv('aes-256-gcm', key, iv)
        decipher.setAAD(aad(groupId, setting))
        decipher.setAuthTag(tag)
        return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
      } catch {
        return undefined
      }
    },
  }
}

export type SecretBox = ReturnType<typeof createSecretBox>

// ---- Destination checks and rate limits --------------------------------------------------------

export function normalizeDestination(channel: Channel, value: unknown): string {
  if (typeof value !== 'string') throw badRequest('Invalid destination')
  const text = value.trim()
  if (channel === 'email') {
    const email = text.toLowerCase()
    if (email.length > 254 || !/^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]{2,}$/.test(email)) {
      throw badRequest('Enter a valid email address')
    }
    return email
  }
  const phone = text.replace(/[\s()-]/g, '')
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw badRequest('Use a phone number with its country code, such as +91')
  return phone
}

export function normalizeCode(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{6}$/.test(value)) throw badRequest('Enter the 6-digit code')
  return value
}

function createWindowLimiter(now: () => number) {
  const hits = new Map<string, number[]>()
  const prune = (key: string, windowMs: number): number[] => {
    const cutoff = now() - windowMs
    const live = (hits.get(key) ?? []).filter((at) => at > cutoff)
    if (live.length) hits.set(key, live)
    else hits.delete(key)
    return live
  }
  return {
    // Records a hit unless the key is already at its limit. Returns whether it was allowed.
    take(key: string, limit: number, windowMs: number): boolean {
      const live = prune(key, windowMs)
      if (live.length >= limit) return false
      if (hits.size > 20_000) hits.clear()
      hits.set(key, [...live, now()])
      return true
    },
    count: (key: string, windowMs: number) => prune(key, windowMs).length,
    record(key: string, windowMs: number) {
      prune(key, windowMs)
      hits.set(key, [...(hits.get(key) ?? []), now()])
    },
    clear: (key: string) => hits.delete(key),
  }
}

const digest = (value: string) => createHash('sha256').update(value).digest('hex')

// ---- Supabase Auth exchange ----------------------------------------------------------------------

class ProviderError extends Error {
  constructor(readonly status: number) {
    super('provider')
  }
}

export function createAccess(options: PublicAuthOptions, now: () => Date = () => new Date()) {
  const base = options.supabaseUrl
  const fetchImpl = options.fetchImpl ?? fetch
  const limiter = createWindowLimiter(() => now().getTime())
  const CODE_WINDOW = 10 * 60 * 1000
  const VERIFY_WINDOW = 15 * 60 * 1000

  // Only the publishable key is sent, as the apikey header. Nothing the provider returns except the user
  // id is read, and no provider error text is ever passed on.
  async function call(path: 'otp' | 'verify', body: Record<string, unknown>): Promise<Record<string, any>> {
    let response: Response
    try {
      response = await fetchImpl(`${base}/auth/v1/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', apikey: options.publishableKey },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      })
    } catch {
      throw new ProviderError(0)
    }
    const raw = (await response.text().catch(() => '')).slice(0, MAX_PROVIDER_BYTES)
    if (!response.ok) throw new ProviderError(response.status)
    try {
      const parsed = raw ? JSON.parse(raw) : {}
      return typeof parsed === 'object' && parsed !== null ? parsed : {}
    } catch {
      return {}
    }
  }

  const destinationField = (channel: Channel, destination: string) =>
    channel === 'email' ? { email: destination } : { phone: destination }

  return {
    smsEnabled: options.smsEnabled,

    async requestCode(channel: Channel, destination: string): Promise<void> {
      if (channel === 'sms' && !options.smsEnabled) throw badRequest('Phone sign-in is not available')
      const key = digest(`${channel}:${destination}`)
      if (!limiter.take(`code:${key}`, 3, CODE_WINDOW)) {
        throw new HttpError(429, 'Please wait a few minutes before asking for another code')
      }
      if (channel === 'sms' && !limiter.take('sms:all', 300, 60 * 60 * 1000)) {
        throw new HttpError(429, 'Phone codes are busy. Please try again later')
      }
      try {
        await call('otp', {
          ...destinationField(channel, destination),
          create_user: true,
          ...(channel === 'sms' ? { channel: 'sms' } : {}),
        })
      } catch (error) {
        if (error instanceof ProviderError && error.status === 429) {
          throw new HttpError(429, 'Please wait a few minutes before asking for another code')
        }
        throw new HttpError(502, 'We could not send a code right now. Please try again shortly')
      }
    },

    // Returns the provider's user id. The provider's access and refresh tokens are discarded unread.
    async verifyCode(channel: Channel, destination: string, code: string): Promise<string> {
      if (channel === 'sms' && !options.smsEnabled) throw badRequest('Phone sign-in is not available')
      const key = `verify:${digest(`${channel}:${destination}`)}`
      if (limiter.count(key, VERIFY_WINDOW) >= 5) {
        throw new HttpError(429, 'Too many wrong codes. Ask for a new code in a few minutes')
      }
      let result: Record<string, any>
      try {
        result = await call('verify', { type: channel === 'sms' ? 'sms' : 'email', ...destinationField(channel, destination), token: code })
      } catch (error) {
        if (error instanceof ProviderError && error.status >= 400 && error.status < 500 && error.status !== 429) {
          limiter.record(key, VERIFY_WINDOW)
          throw new HttpError(401, 'That code did not work. Ask for a new one')
        }
        if (error instanceof ProviderError && error.status === 429) {
          throw new HttpError(429, 'Please wait a few minutes and try again')
        }
        throw new HttpError(502, 'We could not check the code right now. Please try again shortly')
      }
      const id = result.user?.id
      if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) {
        throw new HttpError(502, 'We could not check the code right now. Please try again shortly')
      }
      limiter.clear(key)
      return id.toLowerCase()
    },
  }
}

export type Access = ReturnType<typeof createAccess>

// ---- Cookies and request checks ------------------------------------------------------------------

const COOKIE = 'cg_session'
const SECURE_COOKIE = `__Host-${COOKIE}`

export function createCookies(options: Pick<PublicAuthOptions, 'allowLoopbackHttp' | 'sessionTtlMs'>) {
  const ttlSeconds = Math.floor((options.sessionTtlMs ?? SESSION_TTL_MS) / 1000)
  const hostOf = (request: FastifyRequest) =>
    request.hostname.startsWith('[') ? request.hostname.replace(/\]:\d+$/, ']') : request.hostname.replace(/:\d+$/, '')
  const plainAllowed = (request: FastifyRequest) =>
    options.allowLoopbackHttp === true && isLoopbackHost(hostOf(request)) && isLoopbackAddress(request.ip)

  return {
    ttlMs: ttlSeconds * 1000,

    read(request: FastifyRequest): string | undefined {
      const header = request.headers.cookie
      if (!header) return undefined
      const names = options.allowLoopbackHttp ? [SECURE_COOKIE, COOKIE] : [SECURE_COOKIE]
      for (const part of header.split(';')) {
        const index = part.indexOf('=')
        if (index < 0) continue
        if (!names.includes(part.slice(0, index).trim())) continue
        const value = part.slice(index + 1).trim()
        if (/^[A-Za-z0-9_-]{20,100}$/.test(value)) return value
      }
      return undefined
    },

    set(request: FastifyRequest, reply: FastifyReply, token: string): void {
      reply.header('set-cookie', cookie(request, token, ttlSeconds))
    },

    clear(request: FastifyRequest, reply: FastifyReply): void {
      reply.header('set-cookie', cookie(request, '', 0))
    },
  }

  function cookie(request: FastifyRequest, value: string, maxAge: number): string {
    const plain = plainAllowed(request)
    return `${plain ? COOKIE : SECURE_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${plain ? '' : '; Secure'}`
  }
}

export type Cookies = ReturnType<typeof createCookies>

// A browser sending a state-changing sign-in request from another site is refused. Requests without
// browser origin headers (scripts, tests) are not browser-forgeable and pass.
export function assertSameSite(request: FastifyRequest, publicBaseUrl?: string): void {
  if (request.headers['sec-fetch-site'] === 'cross-site') throw new HttpError(403, 'Request not allowed')
  const origin = request.headers.origin
  if (typeof origin !== 'string') return
  try {
    const from = new URL(origin)
    // Default ports are dropped on both sides so "host" and "host:443" compare equal.
    const allowed = [new URL(`${from.protocol}//${request.host}`).host]
    if (publicBaseUrl) allowed.push(new URL(publicBaseUrl).host)
    if (allowed.includes(from.host)) return
  } catch {
    // Fall through to the refusal.
  }
  throw new HttpError(403, 'Request not allowed')
}
