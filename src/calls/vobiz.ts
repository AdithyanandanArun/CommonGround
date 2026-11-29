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
}): string {
  return `<Response><Gather action="${escapeXml(input.action)}" method="POST" inputType="dtmf" numDigits="1" executionTimeout="10">${speak(input.text, input.language, input.audioUrl)}</Gather></Response>`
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

export function verifyVobizSignature(input: {
  authToken: string
  url: string
  params: Record<string, string>
  signature: string
}): boolean {
  if (!input.authToken || !input.signature) return false
  let baseUrl: string
  try {
    const parsed = new URL(input.url)
    baseUrl = `${parsed.origin}${parsed.pathname}`
  } catch {
    return false
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(input.signature)) return false
  const paramString = Object.keys(input.params).sort().map((key) => `${key}=${input.params[key]}`).join('&')
  const expected = createHmac('sha1', input.authToken).update(baseUrl + paramString).digest()
  let provided: Buffer
  try {
    provided = Buffer.from(input.signature, 'base64')
  } catch {
    return false
  }
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}
