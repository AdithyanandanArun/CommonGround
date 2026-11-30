import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Language } from '../engine/types'

type VobizLanguage = 'hi-IN' | 'en-US'

function voiceLanguage(language: Language): VobizLanguage | undefined {
  if (language === 'hi') return 'hi-IN'
  if (language === 'en') return 'en-US'
  return undefined
}

export function canSpeak(language: Language): boolean {
  return voiceLanguage(language) !== undefined
}

export function isE164(phone: string): boolean {
  return /^\+[1-9]\d{1,14}$/.test(phone)
}

export function escapeXml(text: string): string {
  return text.replace(/[<>&'\"]/g, (character) => {
    switch (character) {
      case '<': return '&lt;'
      case '>': return '&gt;'
      case '&': return '&amp;'
      case "'": return '&apos;'
      default: return '&quot;'
    }
  })
}

function speak(text: string, language: Language, audioUrl?: string): string {
  if (audioUrl) return `<Play>${escapeXml(audioUrl)}</Play>`
  const providerLanguage = voiceLanguage(language)
  if (!providerLanguage) throw new Error('Unsupported Vobiz language')
  return `<Speak language="${providerLanguage}" voice="WOMAN">${escapeXml(text)}</Speak>`
}

export function gatherXml(input: {
  action: string
  text: string
  language: Language
  audioUrl?: string
  numDigits?: number
  executionTimeout?: number
}): string {
  const numDigits = input.numDigits ?? 1
  const executionTimeout = input.executionTimeout ?? 10
  return `<Response><Gather action="${escapeXml(input.action)}" method="POST" inputType="dtmf" numDigits="${numDigits}" executionTimeout="${executionTimeout}">${speak(input.text, input.language, input.audioUrl)}</Gather></Response>`
}

// Speech Gather: the transcript arrives in the action callback's `Speech` field.
// The recognition language is a provider code (for example en-IN), not a Language.
export function gatherSpeechXml(input: {
  action: string
  text: string
  language: Language
  speechLanguage: string
  audioUrl?: string
  executionTimeout?: number
}): string {
  const executionTimeout = input.executionTimeout ?? 20
  return `<Response><Gather action="${escapeXml(input.action)}" method="POST" inputType="speech" language="${escapeXml(input.speechLanguage)}" speechEndTimeout="auto" executionTimeout="${executionTimeout}">${speak(input.text, input.language, input.audioUrl)}</Gather></Response>`
}

export function sayAndHangupXml(input: {
  text: string
  language: Language
  audioUrl?: string
}): string {
  return `<Response>${speak(input.text, input.language, input.audioUrl)}<Hangup/></Response>`
}

export function hangupXml(): string {
  return '<Response><Hangup/></Response>'
}

export async function startVobizCall(input: {
  authId: string
  authToken: string
  from: string
  to: string
  answerUrl: string
  hangupUrl: string
  fetchImpl?: typeof fetch
}): Promise<{ requestId: string }> {
  if (!isE164(input.from) || !isE164(input.to)) throw new Error('Vobiz phone numbers must use E.164 format')
  const fetchImpl = input.fetchImpl ?? fetch
  let response: Response
  try {
    response = await fetchImpl(`https://api.vobiz.ai/api/v1/Account/${encodeURIComponent(input.authId)}/Call/`, {
      method: 'POST',
      headers: {
        'X-Auth-ID': input.authId,
        'X-Auth-Token': input.authToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: input.from,
        to: input.to,
        answer_url: input.answerUrl,
        answer_method: 'POST',
        hangup_url: input.hangupUrl,
        hangup_method: 'POST',
        time_limit: 180,
      }),
      signal: AbortSignal.timeout(15000),
    })
  } catch {
    throw new Error('Vobiz call request failed')
  }
  if (!response.ok) throw new Error('Vobiz call request failed')
  let body: { request_uuid?: unknown; api_id?: unknown }
  try {
    body = await response.json() as { request_uuid?: unknown; api_id?: unknown }
  } catch {
    throw new Error('Vobiz returned an invalid response')
  }
  const requestId = typeof body.request_uuid === 'string' ? body.request_uuid : body.api_id
  if (typeof requestId !== 'string' || requestId.length === 0) throw new Error('Vobiz returned an invalid response')
  return { requestId }
}

// Vobiz signs callback URLs without the query string: scheme, host and path only.
function callbackBaseUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return undefined
  }
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
const NONCE = /^[A-Za-z0-9._-]{1,128}$/

function digestMatches(algorithm: 'sha1' | 'sha256', key: string, message: string, signature: string): boolean {
  if (!key || !signature || !BASE64.test(signature)) return false
  const expected = createHmac(algorithm, key).update(message).digest()
  const provided = Buffer.from(signature, 'base64')
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

// V1 covers every decoded form field, sorted by name: baseURL + "k1=v1&k2=v2".
function v1Message(baseUrl: string, params: Record<string, string>): string {
  const paramString = Object.keys(params).sort().map((key) => `${key}=${params[key]}`).join('&')
  return baseUrl + paramString
}

export function verifyVobizSignature(input: {
  authToken: string
  url: string
  params: Record<string, string>
  signature: string
}): boolean {
  const baseUrl = callbackBaseUrl(input.url)
  if (!baseUrl) return false
  return digestMatches('sha1', input.authToken, v1Message(baseUrl, input.params), input.signature)
}

export type VobizCallbackHeaders = {
  signature?: string
  signatureV2?: string
  nonceV2?: string
  signatureV3?: string
  nonceV3?: string
}

// Accepts a callback only when the V1 form-parameter signature is valid AND a nonce-based
// V3 or V2 signature proves the origin. The V1 check is required because the handler acts on
// Digits and Speech. Nonce replay is not tracked here; the call state machine makes every
// step single-use, so a replayed callback cannot advance or repeat a decision change.
export function verifyVobizCallback(input: {
  authToken: string
  url: string
  params: Record<string, string>
  headers: VobizCallbackHeaders
}): boolean {
  const baseUrl = callbackBaseUrl(input.url)
  if (!baseUrl || !input.authToken) return false
  if (!digestMatches('sha1', input.authToken, v1Message(baseUrl, input.params), input.headers.signature ?? '')) return false
  const v3 = input.headers.nonceV3 && NONCE.test(input.headers.nonceV3)
    ? digestMatches('sha256', input.authToken, `${baseUrl}.${input.headers.nonceV3}`, input.headers.signatureV3 ?? '')
    : false
  const v2 = input.headers.nonceV2 && NONCE.test(input.headers.nonceV2)
    ? digestMatches('sha256', input.authToken, `${baseUrl}${input.headers.nonceV2}`, input.headers.signatureV2 ?? '')
    : false
  return v3 || v2
}

// Produces the headers Vobiz would send for a callback. Used by tests and for driving
// signed callbacks against a local or Docker instance.
export function signVobizCallback(input: {
  authToken: string
  url: string
  params: Record<string, string>
  nonce: string
}): Record<string, string> {
  const baseUrl = callbackBaseUrl(input.url)
  if (!baseUrl) throw new Error('Callback URL must be absolute')
  if (!NONCE.test(input.nonce)) throw new Error('Invalid nonce')
  return {
    'x-vobiz-signature': createHmac('sha1', input.authToken).update(v1Message(baseUrl, input.params)).digest('base64'),
    'x-vobiz-signature-v3': createHmac('sha256', input.authToken).update(`${baseUrl}.${input.nonce}`).digest('base64'),
    'x-vobiz-signature-v3-nonce': input.nonce,
  }
}
