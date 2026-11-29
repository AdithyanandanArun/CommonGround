import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { canSpeak, escapeXml, gatherXml, isE164, sayAndHangupXml, startVobizCall, verifyVobizSignature } from './vobiz'

describe('Vobiz language and XML helpers', () => {
  it('supports only Hindi and English speech', () => {
    expect(canSpeak('hi')).toBe(true)
    expect(canSpeak('en')).toBe(true)
    expect(canSpeak('ml')).toBe(false)
    expect(canSpeak('ta')).toBe(false)
  })

  it('escapes XML and produces the documented Hindi or English response shapes', () => {
    expect(escapeXml(`<a x="'&">`)).toBe('&lt;a x=&quot;&apos;&amp;&quot;&gt;')
    expect(gatherXml({ action: 'https://example.test/a?x=1&y=2', text: 'A < B', language: 'hi' })).toBe(
      '<Response><Gather action="https://example.test/a?x=1&amp;y=2" method="POST" inputType="dtmf" numDigits="1" executionTimeout="10"><Speak language="hi-IN" voice="WOMAN">A &lt; B</Speak></Gather></Response>',
    )
    expect(sayAndHangupXml({ text: 'Hello', language: 'en' })).toBe('<Response><Speak language="en-US" voice="WOMAN">Hello</Speak><Hangup/></Response>')
    expect(() => gatherXml({ action: '/answer', text: 'hello', language: 'ml' })).toThrow('Unsupported Vobiz language')
  })

  it('validates E.164 numbers', () => {
    expect(isE164('+919876543210')).toBe(true)
    expect(isE164('+123456789012345')).toBe(true)
    expect(isE164('919876543210')).toBe(false)
    expect(isE164('+0123')).toBe(false)
    expect(isE164('+1234567890123456')).toBe(false)
  })
})

describe('startVobizCall', () => {
  const request = { authId: 'account/with space', authToken: 'secret-token', from: '+919876543210', to: '+919123456789', answerUrl: 'https://example.test/answer', hangupUrl: 'https://example.test/hangup' }

  it('sends the documented call request and returns its request UUID', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ api_id: 'api', request_uuid: 'uuid-1', message: 'queued' }), { status: 200 }))
    await expect(startVobizCall({ ...request, fetchImpl })).resolves.toEqual({ requestId: 'uuid-1' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0]!
    expect(url).toBe('https://api.vobiz.ai/api/v1/Account/account%2Fwith%20space/Call/')
    expect(init?.headers).toEqual({ 'X-Auth-ID': request.authId, 'X-Auth-Token': request.authToken, 'Content-Type': 'application/json' })
    expect(JSON.parse(String(init?.body))).toEqual({ from: request.from, to: request.to, answer_url: request.answerUrl, answer_method: 'POST', hangup_url: request.hangupUrl, hangup_method: 'POST', time_limit: 180 })
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('treats a 200 response as queued and accepts api_id when request_uuid is absent', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ api_id: 'api-only' }), { status: 200 }))
    await expect(startVobizCall({ ...request, fetchImpl })).resolves.toEqual({ requestId: 'api-only' })
  })

  it('throws generic messages without leaking credentials on invalid numbers or provider errors', async () => {
    await expect(startVobizCall({ ...request, to: 'bad' })).rejects.toThrow('E.164')
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error(`${request.authToken} ${request.authId}`))
    await expect(startVobizCall({ ...request, fetchImpl })).rejects.toThrow('Vobiz call request failed')
    await expect(startVobizCall({ ...request, fetchImpl })).rejects.not.toThrow(request.authToken)
    const failed = vi.fn<typeof fetch>().mockResolvedValue(new Response('secret', { status: 401 }))
    await expect(startVobizCall({ ...request, fetchImpl: failed })).rejects.toThrow('Vobiz call request failed')
  })
})

describe('verifyVobizSignature', () => {
  const authToken = 'token'
  const url = 'https://example.test/callback?ignored=1'
  const params = { Digits: '1', CallUUID: 'abc' }

  function signature(): string {
    return createHmac('sha1', authToken).update('https://example.test/callbackCallUUID=abc&Digits=1').digest('base64')
  }

  it('validates the sorted decoded form parameters and ignores query params in the base URL', () => {
    expect(verifyVobizSignature({ authToken, url, params, signature: signature() })).toBe(true)
    expect(verifyVobizSignature({ authToken, url, params: { ...params, Digits: '2' }, signature: signature() })).toBe(false)
  })

  it.each(['', '%%%bad', 'AAAA'])('returns false for missing or malformed signatures %j', (sig) => {
    expect(verifyVobizSignature({ authToken, url, params, signature: sig })).toBe(false)
  })

  it('returns false for an invalid URL or missing token', () => {
    expect(verifyVobizSignature({ authToken, url: 'invalid', params, signature: signature() })).toBe(false)
    expect(verifyVobizSignature({ authToken: '', url, params, signature: signature() })).toBe(false)
  })
})
