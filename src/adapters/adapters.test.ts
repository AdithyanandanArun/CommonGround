import { describe, expect, it } from 'vitest'
import { interpret, type InterpretInput } from './interpreter'
import { DEFAULT_MODEL, validateSuggestion, validateTranslations } from './openrouter'
import { speakWithSarvam } from './sarvam'
import { translate } from './translate'
import { transcribeWithWispr } from './wispr'

const input: InterpretInput = {
  text: 'The plan will not work for me',
  language: 'en',
  speakerId: 'b',
  members: [
    { id: 'a', name: 'Asha' },
    { id: 'b', name: 'Ben' },
  ],
  decisions: [
    { id: 'one', text: 'First', status: 'agreed', affectedMemberIds: ['a'] },
    { id: 'two', text: 'Second', status: 'reopened', affectedMemberIds: ['b'] },
    { id: 'gone', text: 'Third', status: 'withdrawn', affectedMemberIds: [] },
  ],
}

const raw = {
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

describe('interpretation', () => {
  it('leaves the choice to the speaker without a key', async () => {
    const result = await interpret(input, undefined)
    expect(result).toEqual({
      kind: 'chat',
      text: input.text,
      affectedMemberIds: [],
      dependsOn: [],
      source: 'manual',
    })
  })

  it('asks OpenRouter for strict JSON from providers that do not keep data', async () => {
    const { fetchImpl, requests } = provider(completion(raw))
    const result = await interpret(input, { apiKey: 'secret', fetchImpl })
    expect(result).toMatchObject({ kind: 'change', targetDecisionId: 'one', source: 'ai' })
    const [request] = requests
    expect(request!.url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(request!.body.model).toBe(DEFAULT_MODEL)
    expect(request!.body.provider).toEqual({ require_parameters: true, data_collection: 'deny' })
    expect(request!.body.response_format.json_schema.strict).toBe(true)
  })

  it.each([
    ['an HTTP error', provider({ error: {} }, 500)],
    ['an error inside a 200', provider({ error: { code: 502 } })],
    ['a truncated answer', provider(completion(raw, 'length'))],
    ['an unknown id', provider(completion({ ...raw, targetDecisionId: 'missing' }))],
  ])('falls back to the speaker after %s', async (_name, { fetchImpl }) => {
    const result = await interpret(input, { apiKey: 'secret', fetchImpl })
    expect(result.source).toBe('manual')
  })

  it('keeps the spoken words instead of any text from the model', () => {
    expect(validateSuggestion({ ...raw, text: 'changed' }, input)?.text).toBe(input.text)
  })

  it('rejects unknown kinds, members and withdrawn decisions', () => {
    expect(validateSuggestion({ ...raw, kind: 'execute' }, input)).toBeNull()
    expect(validateSuggestion({ ...raw, affectedMemberIds: ['x'] }, input)).toBeNull()
    expect(validateSuggestion({ ...raw, targetDecisionId: 'gone' }, input)).toBeNull()
    expect(validateSuggestion({ ...raw, dependsOn: ['gone'] }, input)).toBeNull()
    expect(validateSuggestion(null, input)).toBeNull()
  })

  it('lets a proposal replace only a reopened decision', () => {
    const proposal = { ...raw, kind: 'proposal', dependsOn: ['one'] }
    expect(validateSuggestion({ ...proposal, targetDecisionId: 'two' }, input)).toMatchObject({
      targetDecisionId: 'two',
      dependsOn: [],
    })
    const fresh = validateSuggestion(proposal, input)
    expect(fresh?.targetDecisionId).toBeUndefined()
    expect(fresh?.dependsOn).toEqual(['one'])
  })
})

describe('translation', () => {
  it('translates into the requested languages only', async () => {
    const { fetchImpl, requests } = provider(completion({ hi: 'नमस्ते', ta: 'வணக்கம்' }))
    const result = await translate('Hello', 'en', ['hi', 'ta', 'en'], { apiKey: 'k', fetchImpl })
    expect(result).toEqual({ hi: 'नमस्ते', ta: 'வணக்கம்' })
    expect(requests[0]!.body.response_format.json_schema.schema.required).toEqual(['hi', 'ta'])
  })

  it('returns nothing without a key or after a failure', async () => {
    expect(await translate('Hello', 'en', ['hi'], undefined)).toEqual({})
    const { fetchImpl } = provider({}, 500)
    expect(await translate('Hello', 'en', ['hi'], { apiKey: 'k', fetchImpl })).toEqual({})
  })

  it('rejects incomplete translations', () => {
    expect(validateTranslations({ hi: ' ' }, ['hi'])).toBeNull()
    expect(validateTranslations({ hi: 'ठीक' }, ['hi', 'ta'])).toBeNull()
  })
})

describe('Sarvam', () => {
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

describe('Wispr', () => {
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
