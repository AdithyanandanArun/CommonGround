import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { DIAL_IN_PIN_DIGITS, generatePin, isPinShape, newPinSalt, pinDigest, pinMatches } from './pin'
import { INBOUND_SPEECH_LANGUAGE, OBJECTION_REASON_MAX, inboundFallbackXml, inboundResponseXml, inboundTurnUrl, normalizeReason } from './inbound'
import { escapeXml, signVobizCallback, verifyVobizCallback } from './vobiz'

const authToken = 'vobiz-unit-token'
const url = 'https://public.example.test/api/vobiz/inbound/answer?ignored=1'
const base = 'https://public.example.test/api/vobiz/inbound/answer'
const params = { CallUUID: 'call-unit-1', From: '+919876500000', To: '+918012345678', Digits: '1' }
const baseUrl = 'https://public.example.test'

describe('verifyVobizCallback', () => {
  const signed = signVobizCallback({ authToken, url, params, nonce: 'nonce-1' })
  const headersFrom = (values: Record<string, string>) => ({
    signature: values['x-vobiz-signature'],
    signatureV3: values['x-vobiz-signature-v3'],
    nonceV3: values['x-vobiz-signature-v3-nonce'],
  })

  it('accepts a V1 form signature together with a V3 nonce signature', () => {
    expect(verifyVobizCallback({ authToken, url, params, headers: headersFrom(signed) })).toBe(true)
  })

  it('accepts a V1 signature together with a V2 nonce signature', () => {
    const v2 = createHmac('sha256', authToken).update(`${base}nonce-2`).digest('base64')
    expect(verifyVobizCallback({
      authToken,
      url,
      params,
      headers: { signature: signed['x-vobiz-signature'], signatureV2: v2, nonceV2: 'nonce-2' },
    })).toBe(true)
  })

  it('rejects a callback whose form parameters were changed after signing', () => {
    expect(verifyVobizCallback({ authToken, url, params: { ...params, Digits: '2' }, headers: headersFrom(signed) })).toBe(false)
  })

  it('requires the V1 form signature even when a nonce signature is valid', () => {
    expect(verifyVobizCallback({ authToken, url, params, headers: { ...headersFrom(signed), signature: undefined } })).toBe(false)
  })

  it('requires a nonce signature, not only the V1 signature', () => {
    expect(verifyVobizCallback({ authToken, url, params, headers: { signature: signed['x-vobiz-signature'] } })).toBe(false)
  })

  it('rejects a wrong token, a bad nonce format, and a nonce that was not signed', () => {
    expect(verifyVobizCallback({ authToken: 'other', url, params, headers: headersFrom(signed) })).toBe(false)
    expect(verifyVobizCallback({ authToken, url, params, headers: { ...headersFrom(signed), nonceV3: 'bad nonce!' } })).toBe(false)
    expect(verifyVobizCallback({ authToken, url, params, headers: { ...headersFrom(signed), nonceV3: 'nonce-9' } })).toBe(false)
  })

  it('does not treat the V3 signature as the V1 form signature', () => {
    expect(verifyVobizCallback({
      authToken,
      url,
      params,
      headers: { signature: signed['x-vobiz-signature-v3'], signatureV3: signed['x-vobiz-signature-v3'], nonceV3: 'nonce-1' },
    })).toBe(false)
  })
})

describe('reason and speech helpers', () => {
  it('collapses whitespace, removes control characters and caps the stored reason', () => {
    expect(normalizeReason('  Friday\u0000\u0007   works\nbetter  ')).toBe('Friday works better')
    expect(normalizeReason('x'.repeat(OBJECTION_REASON_MAX + 50))).toHaveLength(OBJECTION_REASON_MAX)
  })

  it('keeps spoken reasons out of XML markup', () => {
    const xml = inboundResponseXml({ kind: 'dtmf', digits: 1, language: 'en', turn: 4, say: `You said: ${normalizeReason('<Hangup/> & "x"')}` }, baseUrl)
    expect(xml).not.toContain('<Hangup/>')
    expect(xml).toContain(escapeXml('<Hangup/> & "x"'))
  })
})

describe('inbound XML', () => {
  it('asks for the PIN with DTMF digits on the path of its own turn', () => {
    expect(inboundResponseXml({ kind: 'pin', say: 'Enter your PIN.', turn: 1 }, baseUrl)).toBe(
      `<Response><Gather action="${baseUrl}/api/vobiz/inbound/turn/1" method="POST" inputType="dtmf" numDigits="${DIAL_IN_PIN_DIGITS}" executionTimeout="15"><Speak language="en-US" voice="WOMAN">Enter your PIN.</Speak></Gather></Response>`,
    )
  })

  it('gives every Gather a distinct signed turn path, never the answer URL', () => {
    expect(inboundTurnUrl(baseUrl, 2)).toBe(`${baseUrl}/api/vobiz/inbound/turn/2`)
    const plan = inboundResponseXml({ kind: 'dtmf', digits: 1, language: 'en', say: 'Plan', turn: 2 }, baseUrl)
    const confirm = inboundResponseXml({ kind: 'dtmf', digits: 1, language: 'en', say: 'Read back', turn: 4 }, baseUrl)
    expect(plan).toContain(`action="${baseUrl}/api/vobiz/inbound/turn/2"`)
    expect(confirm).toContain(`action="${baseUrl}/api/vobiz/inbound/turn/4"`)
    expect(plan).not.toContain('/api/vobiz/inbound/answer')
  })

  it('uses speech input with the en-IN recognition language for the objection', () => {
    const xml = inboundResponseXml({ kind: 'speech', language: 'hi', say: 'बोलें', turn: 3 }, baseUrl)
    expect(INBOUND_SPEECH_LANGUAGE).toBe('en-IN')
    expect(xml).toContain('inputType="speech"')
    expect(xml).toContain('language="en-IN"')
    expect(xml).toContain('<Speak language="hi-IN" voice="WOMAN">बोलें</Speak>')
    expect(xml).not.toContain('numDigits')
  })

  it('hangs up with a spoken goodbye', () => {
    expect(inboundFallbackXml()).toBe('<Response><Speak language="en-US" voice="WOMAN">Sorry, something went wrong. Please try again later. Goodbye.</Speak><Hangup/></Response>')
  })
})

describe('PIN helpers', () => {
  it('generates eight digit numeric PINs that match only their own salt', () => {
    const pin = generatePin()
    expect(isPinShape(pin)).toBe(true)
    expect(pin).toMatch(/^\d{8}$/)
    const salt = newPinSalt()
    const stored = { salt, digest: pinDigest(salt, pin) }
    expect(stored.digest).not.toContain(pin)
    expect(pinMatches(stored, pin)).toBe(true)
    expect(pinMatches(stored, pin === '00000000' ? '00000001' : '00000000')).toBe(false)
    expect(pinMatches({ salt: newPinSalt(), digest: stored.digest }, pin)).toBe(false)
    expect(pinMatches(stored, '1234')).toBe(false)
  })
})
