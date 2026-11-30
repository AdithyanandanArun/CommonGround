import { describe, expect, it } from 'vitest'
import { interpret, interpretWithRules, type InterpretInput } from './interpreter'
import { validateSuggestion, validateTranslations } from './llm'
import { DEFAULT_MODEL, validateSuggestion as validateOpenRouterSuggestion, validateTranslations as validateOpenRouterTranslations } from './openrouter'
import { speakWithSarvam } from './sarvam'
import { translate } from './translate'
import { transcribeWithWispr } from './wispr'

const baseInput: InterpretInput = {
  text: '',
  language: 'en',
  speakerId: 'son',
  members: [
    { id: 'daughter', name: 'Meera' },
    { id: 'son', name: 'Arjun' },
    { id: 'grandmother', name: 'Ammini' },
  ],
  decisions: [
    {
      id: 'transport',
      text: "I'll bring the car on Monday.",
      translations: {
        en: "I'll bring the car on Monday.",
        ml: 'തിങ്കളാഴ്ച ഞാൻ കാർ കൊണ്ടുവരാം.',
        hi: 'मैं सोमवार को कार लेकर आऊँगा।',
        ta: 'திங்கட்கிழமை நான் காரை கொண்டு வருகிறேன்.',
      },
      status: 'agreed',
      affectedMemberIds: ['son', 'grandmother'],
    },
    {
      id: 'pickup',
      text: "Let's pick her up at 9 AM.",
      translations: {},
      status: 'open',
      affectedMemberIds: ['son', 'grandmother'],
    },
  ],
}

describe('rule interpreter', () => {
  it.each([
    ['en', "I can't bring the car."],
    ['ml', 'എനിക്ക് കാർ കൊണ്ടുവരാൻ കഴിയില്ല.'],
    ['hi', 'मैं कार नहीं ला पाऊँगा।'],
    ['ta', 'என்னால் காரை கொண்டு வர முடியாது.'],
  ] as const)('recognizes a %s transport change', (language, text) => {
    const result = interpretWithRules({ ...baseInput, language, text })
    expect(result.kind).toBe('change')
    expect(result.targetDecisionId).toBe('transport')
  })

  it.each([
    ['en', "I'll bring the car on Monday.", 'commitment'],
    ['en', 'I will bring the car on Monday.', 'commitment'],
    ['ml', 'ഞാൻ അവളുടെ കൂടെ പോകാം.', 'commitment'],
    ['hi', 'मैं उसके साथ जाऊँगा।', 'commitment'],
    ['ta', 'நான் அவளுடன் வருகிறேன்.', 'commitment'],
    ['en', 'Who will stay with her?', 'question'],
    ['ml', 'അവളുടെ കൂടെ ആരായിരിക്കും?', 'question'],
    ['hi', 'उसके साथ कौन रहेगा?', 'question'],
    ['ta', 'அவளுடன் யார் இருப்பார்கள்?', 'question'],
  ] as const)('classifies %s speech', (language, text, kind) => {
    expect(interpretWithRules({ ...baseInput, language, text }).kind).toBe(kind)
  })

  it.each([
    ['en', 'I agree.', 'agree'],
    ['ml', 'ഞാൻ യോജിക്കുന്നു.', 'agree'],
    ['hi', 'मैं सहमत हूँ।', 'agree'],
    ['ta', 'நான் ஒப்புக்கொள்கிறேன்.', 'agree'],
    ['en', 'I object.', 'object'],
    ['ml', 'ഞാൻ എതിർക്കുന്നു.', 'object'],
    ['hi', 'मुझे आपत्ति है।', 'object'],
    ['ta', 'நான் எதிர்க்கிறேன்.', 'object'],
    ['en', 'She needs a wheelchair.', 'constraint'],
    ['ml', 'അവൾക്ക് വീൽചെയർ ആവശ്യമാണ്.', 'constraint'],
    ['hi', 'उसे व्हीलचेयर की ज़रूरत है।', 'constraint'],
    ['ta', 'அவளுக்கு சக்கர நாற்காலி தேவை.', 'constraint'],
    ['en', "Let's book a taxi for Monday.", 'proposal'],
    ['ml', 'തിങ്കളാഴ്ചത്തേക്ക് ഒരു ടാക്സി ബുക്ക് ചെയ്യാം.', 'proposal'],
    ['hi', 'चलो सोमवार के लिए टैक्सी बुक करें।', 'proposal'],
    ['ta', 'திங்கட்கிழமைக்கு ஒரு டாக்ஸி பதிவு செய்யலாம்.', 'proposal'],
  ] as const)('recognizes %s %s speech', (language, text, kind) => {
    expect(interpretWithRules({ ...baseInput, language, text }).kind).toBe(kind)
  })

  it('treats an unmatched inability to come as a constraint', () => {
    const result = interpretWithRules({ ...baseInput, decisions: [], text: "I can't come." })
    expect(result.kind).toBe('constraint')
    expect(result.targetDecisionId).toBeUndefined()
  })

  it('does not target a withdrawn decision', () => {
    const decisions = baseInput.decisions.map((decision) => ({ ...decision, status: 'withdrawn' as const }))
    expect(interpretWithRules({ ...baseInput, decisions, text: "I can't bring the car." }).targetDecisionId).toBeUndefined()
  })

  it('infers pickup dependency on transport and keeps IDs valid', () => {
    const result = interpretWithRules({ ...baseInput, text: "Let's pick her up at 9 AM." })
    expect(result.dependsOn).toContain('transport')
    expect(result.affectedMemberIds.every((id) => baseInput.members.some((member) => member.id === id))).toBe(true)
  })
})

describe('model response validation', () => {
  const valid = {
    kind: 'change',
    text: 'I need to change the transport plan.',
    affectedMemberIds: ['son'],
    dependsOn: ['transport'],
    targetDecisionId: 'transport',
  }

  it('accepts only suggestions with known ids and kinds', () => {
    expect(validateSuggestion(valid, baseInput)?.source).toBe('llm')
    expect(validateSuggestion({ ...valid, dependsOn: ['missing'] }, baseInput)).toBeNull()
    expect(validateSuggestion({ ...valid, targetDecisionId: 'missing' }, baseInput)).toBeNull()
    expect(validateSuggestion({ ...valid, affectedMemberIds: ['missing'] }, baseInput)).toBeNull()
    expect(validateSuggestion({ ...valid, kind: 'execute' }, baseInput)).toBeNull()
    expect(validateSuggestion({ ...valid, targetDecisionId: 'pickup' }, { ...baseInput, decisions: baseInput.decisions.map((decision) => ({ ...decision, status: 'withdrawn' as const })) })).toBeNull()
    expect(validateSuggestion({ ...valid, text: 'Model changed the speech.' }, baseInput)?.text).toBe(baseInput.text)
  })

  it('rejects oversized text and prototype junk', () => {
    expect(validateSuggestion({ ...valid, text: 'x'.repeat(2001) }, baseInput)).toBeNull()
    expect(validateSuggestion({ ...valid, ['__proto__']: { polluted: true } }, baseInput)).toBeNull()
  })

  it('validates requested translation keys and text', () => {
    expect(validateTranslations({ ml: 'വിവർത്തനം' }, ['ml'])).toEqual({ ml: 'വിവർത്തനം' })
    expect(validateTranslations({ en: 'unexpected' }, ['ml'])).toBeNull()
    expect(validateTranslations({ ml: 'x'.repeat(2001) }, ['ml'])).toBeNull()
  })
})

describe('translation fallback', () => {
  it('uses phrasebook translations and omits unknown languages without a key', async () => {
    await expect(translate("Let's book the appointment for Monday.", 'en', ['ml', 'hi'])).resolves.toEqual({
      ml: 'തിങ്കളാഴ്ചത്തേക്ക് അപ്പോയിന്റ്മെന്റ് ബുക്ക് ചെയ്യാം.',
      hi: 'चलो सोमवार के लिए अपॉइंटमेंट बुक करें।',
    })
    await expect(translate('An unlisted sentence.', 'en', ['ml'])).resolves.toEqual({})
    await expect(translate('I agree.', 'en', ['en'])).resolves.toEqual({})
  })
})

describe('Wispr adapter', () => {
  it('sends the audio and requested language and returns the transcript', async () => {
    let sent: RequestInit | undefined
    const fetchImpl: typeof fetch = async (_input, init) => {
      sent = init
      return new Response(JSON.stringify({ id: 'request-1', text: ' hello ', detected_language: 'en' }), { status: 200 })
    }
    await expect(transcribeWithWispr({ audioBase64: 'YQ==', language: 'en', apiKey: 'private-key', fetchImpl })).resolves.toEqual({
      text: 'hello',
      detectedLanguage: 'en',
    })
    expect(sent?.headers).toEqual({ Authorization: 'Bearer private-key', 'Content-Type': 'application/json' })
    expect(JSON.parse(String(sent?.body))).toEqual({ audio: 'YQ==', language: ['en'], context: { app: { type: 'other' }, dictionary_context: [] } })
  })

  it('does not expose response body or API key in errors', async () => {
    const fetchImpl: typeof fetch = async () => new Response('secret response', { status: 500 })
    await expect(transcribeWithWispr({ audioBase64: 'YQ==', language: 'en', apiKey: 'private-key', fetchImpl })).rejects.toThrow('Wispr transcription request failed')
    await expect(transcribeWithWispr({ audioBase64: 'YQ==', language: 'en', apiKey: 'private-key', fetchImpl })).rejects.not.toThrow('private-key')
    await expect(transcribeWithWispr({ audioBase64: 'YQ==', language: 'en', apiKey: 'private-key', fetchImpl })).rejects.not.toThrow('secret response')
  })
})

const routerInput: InterpretInput = {
  text: 'The plan will not work for me',
  language: 'en',
  speakerId: 'b',
  members: [
    { id: 'a', name: 'Asha' },
    { id: 'b', name: 'Ben' },
  ],
  decisions: [
    { id: 'one', text: 'First', translations: {}, status: 'agreed', affectedMemberIds: ['a'] },
    { id: 'two', text: 'Second', translations: {}, status: 'reopened', affectedMemberIds: ['b'] },
    { id: 'gone', text: 'Third', translations: {}, status: 'withdrawn', affectedMemberIds: [] },
  ],
}

const routerRaw = {
  kind: 'change',
  affectedMemberIds: [] as string[],
  dependsOn: [] as string[],
  targetDecisionId: 'one' as string | null,
}

function provider(body: unknown, status = 200) {
  const requests: { url: string; init: RequestInit; body: any }[] = []
  const fetchImpl: typeof fetch = async (url, init) => {
    requests.push({ url: String(url), init: init!, body: JSON.parse(String(init?.body)) })
    return new Response(JSON.stringify(body), { status })
  }
  return { fetchImpl, requests }
}

const completion = (content: unknown, finish = 'stop') => ({
  choices: [{ finish_reason: finish, message: { content: JSON.stringify(content) } }],
})

describe('OpenRouter interpretation', () => {
  it('falls back to local rules without a provider', async () => {
    const result = await interpret(routerInput, undefined)
    expect(result.source).toBe('rules')
    expect(result.text).toBe(routerInput.text)
  })

  it('asks OpenRouter for strict JSON from providers that do not keep data', async () => {
    const { fetchImpl, requests } = provider(completion(routerRaw))
    const result = await interpret(routerInput, { openrouter: { apiKey: 'secret', fetchImpl } })
    expect(result).toMatchObject({ kind: 'change', targetDecisionId: 'one', source: 'llm' })
    const [request] = requests
    expect(request!.url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(request!.body.model).toBe(DEFAULT_MODEL)
    expect(request!.body.provider).toEqual({ require_parameters: true, data_collection: 'deny' })
    expect(request!.body.response_format.json_schema.strict).toBe(true)
  })

  it.each([
    ['an HTTP error', provider({ error: {} }, 500)],
    ['an error inside a 200', provider({ error: { code: 502 } })],
    ['a truncated answer', provider(completion(routerRaw, 'length'))],
    ['an unknown id', provider(completion({ ...routerRaw, targetDecisionId: 'missing' }))],
  ])('falls back to local rules after %s', async (_name, { fetchImpl }) => {
    const result = await interpret(routerInput, { openrouter: { apiKey: 'secret', fetchImpl } })
    expect(result.source).toBe('rules')
  })

  it('keeps the spoken words instead of any text from the model', () => {
    expect(validateOpenRouterSuggestion({ ...routerRaw, text: 'changed' }, routerInput)?.text).toBe(routerInput.text)
  })

  it('rejects unknown kinds, members and withdrawn decisions', () => {
    expect(validateOpenRouterSuggestion({ ...routerRaw, kind: 'execute' }, routerInput)).toBeNull()
    expect(validateOpenRouterSuggestion({ ...routerRaw, affectedMemberIds: ['x'] }, routerInput)).toBeNull()
    expect(validateOpenRouterSuggestion({ ...routerRaw, targetDecisionId: 'gone' }, routerInput)).toBeNull()
    expect(validateOpenRouterSuggestion({ ...routerRaw, dependsOn: ['gone'] }, routerInput)).toBeNull()
    expect(validateOpenRouterSuggestion(null, routerInput)).toBeNull()
  })

  it('lets a proposal replace only a reopened decision', () => {
    const proposal = { ...routerRaw, kind: 'proposal', dependsOn: ['one'] }
    expect(validateOpenRouterSuggestion({ ...proposal, targetDecisionId: 'two' }, routerInput)).toMatchObject({
      targetDecisionId: 'two',
      dependsOn: [],
    })
    const fresh = validateOpenRouterSuggestion(proposal, routerInput)
    expect(fresh?.targetDecisionId).toBeUndefined()
    expect(fresh?.dependsOn).toEqual(['one'])
  })
})

describe('OpenRouter translation', () => {
  it('translates into the requested languages only', async () => {
    const { fetchImpl, requests } = provider(completion({ hi: 'नमस्ते', ta: 'வணக்கம்' }))
    const result = await translate('Hello', 'en', ['hi', 'ta', 'en'], { openrouter: { apiKey: 'k', fetchImpl } })
    expect(result).toEqual({ hi: 'नमस्ते', ta: 'வணக்கம்' })
    expect(requests[0]!.body.response_format.json_schema.schema.required).toEqual(['hi', 'ta'])
  })

  it('returns nothing without a key or after a failure', async () => {
    expect(await translate('Hello', 'en', ['hi'], undefined)).toEqual({})
    const { fetchImpl } = provider({}, 500)
    expect(await translate('Hello', 'en', ['hi'], { openrouter: { apiKey: 'k', fetchImpl } })).toEqual({})
  })

  it('rejects incomplete translations', () => {
    expect(validateOpenRouterTranslations({ hi: ' ' }, ['hi'])).toBeNull()
    expect(validateOpenRouterTranslations({ hi: 'ठीक' }, ['hi', 'ta'])).toBeNull()
  })
})

describe('Sarvam outbound speech', () => {
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(60)])
  const request = { text: 'Hello', language: 'ml', apiKey: 'secret', sampleRate: 8000 } as const

  it('requests speech in the right language and returns audio', async () => {
    const { fetchImpl, requests } = provider({ audios: [wav.toString('base64')] })
    expect(await speakWithSarvam({ ...request, fetchImpl })).toEqual(wav)
    expect(requests[0]!.body).toMatchObject({
      text: 'Hello',
      language_code: 'ml-IN',
      model: 'bulbul:v3',
      speech_sample_rate: 8000,
      output_audio_codec: 'wav',
    })
    expect(requests[0]!.init.headers).toMatchObject({ 'api-subscription-key': 'secret' })
  })

  it('rejects failures, invalid audio and long text', async () => {
    const failed = provider({}, 429).fetchImpl
    const invalid = provider({ audios: ['AAAA'] }).fetchImpl
    await expect(speakWithSarvam({ ...request, fetchImpl: failed })).rejects.toThrow('failed')
    await expect(speakWithSarvam({ ...request, fetchImpl: invalid })).rejects.toThrow('invalid')
    const text = 'x'.repeat(2501)
    await expect(speakWithSarvam({ ...request, text, fetchImpl: failed })).rejects.toThrow('long')
  })
})

describe('Wispr request context', () => {
  const request = { audioBase64: 'YQ==', language: 'ta', apiKey: 'secret' } as const

  it('sends the recording, language and member names', async () => {
    const { fetchImpl, requests } = provider({ text: ' வணக்கம் ', detected_language: 'ta' })
    const result = await transcribeWithWispr({ ...request, names: ['Asha'], fetchImpl })
    expect(result).toEqual({ text: 'வணக்கம்', detectedLanguage: 'ta' })
    expect(requests[0]!.body).toEqual({
      audio: 'YQ==',
      language: ['ta'],
      context: { app: { type: 'other' }, dictionary_context: ['Asha'] },
    })
  })

  it('does not expose the key or response in errors', async () => {
    const { fetchImpl } = provider({ detail: 'private' }, 500)
    const error = await transcribeWithWispr({ ...request, fetchImpl }).catch((reason) => reason)
    expect(error.message).toBe('Wispr transcription request failed')
  })
})
