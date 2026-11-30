import { describe, expect, it, vi } from 'vitest'
import { encodeWav } from '../web/voice/wav'
import { splitRecording, synthesizeWithSarvam, transcribeWithSarvam, translateWithSarvam, sarvamJson, transliterateWithSarvam } from './sarvam'
const wav = (seconds = 1) => Buffer.from(encodeWav(new Float32Array(seconds * 16000), 16000))

describe('Sarvam transcription', () => {
  it.each([['en', 'en-IN'], ['ml', 'ml-IN'], ['hi', 'hi-IN'], ['ta', 'ta-IN']] as const)('uploads %s as original-language WAV audio', async (language, locale) => {
    // Use a stable buffer for comparison; provider receives the original WAV container.
    const input = wav()
    const actualFetch: typeof fetch = async (url, init) => {
      expect(String(url)).toBe('https://api.sarvam.ai/speech-to-text')
      expect(init?.headers).toEqual({ 'api-subscription-key': 'team-key' })
      const form = init?.body as FormData
      expect(form.get('language_code')).toBe('unknown')
      expect(form.get('model')).toBe('saaras:v4')
      expect(form.get('mode')).toBe('transcribe')
      expect(Buffer.from(await (form.get('file') as Blob).arrayBuffer())).toEqual(input)
      return new Response(JSON.stringify({ transcript: ' hello ', language_code: locale }))
    }
    await expect(transcribeWithSarvam({ audio: input, language, apiKey: 'team-key', fetchImpl: actualFetch })).resolves.toEqual({ text: 'hello', language })
  })

  it('splits longer notes into valid sub-30-second WAVs, preserving all samples', async () => {
    const audio = wav(51)
    const chunks = splitRecording(audio)
    expect(chunks.map((chunk) => (chunk.length - 44) / 32000)).toEqual([25, 25, 1])
    expect(Buffer.concat(chunks.map((chunk) => chunk.subarray(44)))).toEqual(audio.subarray(44))
    for (const chunk of chunks) {
      expect(chunk.readUInt32LE(4)).toBe(chunk.length - 8)
      expect(chunk.readUInt32LE(40)).toBe(chunk.length - 44)
    }
    let calls = 0
    const fetchImpl: typeof fetch = async () => new Response(JSON.stringify({ transcript: `part ${++calls}` }))
    expect((await transcribeWithSarvam({ audio, language: 'ml', apiKey: 'key', fetchImpl })).text).toBe('part 1 part 2 part 3')
  })

  it('rejects silence, malformed audio, credentials errors, and rate limits without leaking secrets', async () => {
    const base = { audio: wav(), language: 'en' as const, apiKey: 'never-show-this' }
    await expect(transcribeWithSarvam({ ...base, audio: Buffer.from('junk') })).rejects.toThrow('Invalid recording')
    await expect(transcribeWithSarvam({ ...base, fetchImpl: async () => new Response('{"transcript":" "}') })).rejects.toThrow('No speech was detected')
    for (const status of [403, 429, 500]) {
      try { await transcribeWithSarvam({ ...base, fetchImpl: async () => new Response('secret provider details', { status }) }); throw new Error('Expected failure') }
      catch (error) { expect(String(error)).not.toMatch(/never-show-this|secret provider details|Expected failure/) }
    }
  })
})

describe('Sarvam spoken audio', () => {
  it.each([['en', 'ishita'], ['ml', 'pooja'], ['hi', 'priya'], ['ta', 'ishita']] as const)('uses a documented %s voice and returns playable WAVs', async (language, speaker) => {
    const audio = wav().toString('base64')
    const fetchImpl: typeof fetch = async (url, init) => {
      expect(String(url)).toBe('https://api.sarvam.ai/text-to-speech')
      expect(JSON.parse(String(init?.body))).toMatchObject({ text: 'Current plan.', language_code: `${language}-IN`, model: 'bulbul:v3', speaker, pace: .9, output_audio_codec: 'wav' })
      return new Response(JSON.stringify({ audios: [audio, audio] }))
    }
    expect(await synthesizeWithSarvam({ text: 'Current plan.', language, rate: .9, apiKey: 'key', fetchImpl })).toEqual({ audios: [audio, audio] })
  })

  it('rejects invalid provider audio and bounds text and pace before spending credits', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"audios":["not-a-wav"]}'))
    const input = { text: 'Plan.', language: 'en' as const, rate: .9, apiKey: 'key', fetchImpl }
    await expect(synthesizeWithSarvam(input)).rejects.toThrow('invalid response')
    fetchImpl.mockClear()
    await expect(synthesizeWithSarvam({ ...input, text: 'x'.repeat(2001) })).rejects.toThrow('Invalid speech')
    await expect(synthesizeWithSarvam({ ...input, rate: 99 })).rejects.toThrow('Invalid speech')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('Sarvam language delivery and reasoning', () => {
  it.each(['en', 'ml', 'hi', 'ta'] as const)('translates into %s before speech generation', async (to) => {
    const from = to === 'en' ? 'ml' : 'en'
    const fetchImpl: typeof fetch = async (url, init) => {
      expect(String(url)).toBe('https://api.sarvam.ai/translate')
      expect(JSON.parse(String(init?.body))).toMatchObject({ source_language_code: `${from}-IN`, target_language_code: `${to}-IN`, model: 'sarvam-translate:v1' })
      return new Response(JSON.stringify({ translated_text: 'translated message' }))
    }
    expect(await translateWithSarvam({ apiKey: 'key', text: 'original', from, to, fetchImpl })).toBe('translated message')
  })
  it('uses schema-constrained reasoning and rejects malformed responses', async () => {
    const fetchImpl: typeof fetch = async (_url, init) => {
      expect(JSON.parse(String(init?.body)).response_format.type).toBe('json_schema')
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"text":"Summary"}' } }] }))
    }
    expect(await sarvamJson({ apiKey: 'key', fetchImpl }, 'Summarize', {}, { type: 'object' })).toEqual({ text: 'Summary' })
    await expect(sarvamJson({ apiKey: 'key', fetchImpl: async () => new Response('{}') }, '', {}, {})).rejects.toThrow('invalid response')
  })
})

it('normalizes romanised Malayalam into native script before translation and rejects unconverted output', async () => {
  const fetchImpl: typeof fetch = async (url, init) => {
    expect(String(url)).toBe('https://api.sarvam.ai/transliterate')
    expect(JSON.parse(String(init?.body))).toMatchObject({ source_language_code: 'ml-IN', target_language_code: 'ml-IN' })
    return new Response(JSON.stringify({ transliterated_text: 'എന്നാൽ കുഴപ്പമില്ല, ഞാനും ഇർഹ കൂടെ പോകാം.' }))
  }
  const input = { apiKey: 'key', text: 'Ennal kuzhappamilla, njanum irha koode pokkolam.', language: 'ml' as const, fetchImpl }
  expect(await transliterateWithSarvam(input)).toContain('ഞാനും')
  await expect(transliterateWithSarvam({ ...input, fetchImpl: async () => new Response('{"transliterated_text":"unchanged latin"}') })).rejects.toThrow('invalid response')
})
