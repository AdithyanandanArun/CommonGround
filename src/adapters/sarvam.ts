import type { Language } from '../engine/types'

const endpoint = 'https://api.sarvam.ai/text-to-speech'
const model = 'bulbul:v3'
const speaker = 'priya'
const pace = 0.9

export const MAX_SPEECH_LENGTH = 2500
export const SPEECH_VOICE = `${model}/${speaker}/${pace}`

const languageCodes: Record<Language, string> = {
  ml: 'ml-IN',
  hi: 'hi-IN',
  ta: 'ta-IN',
  en: 'en-IN',
}

export async function speakWithSarvam(input: {
  text: string
  language: Language
  apiKey: string
  sampleRate: 8000 | 24000
  fetchImpl?: typeof fetch
}): Promise<Buffer> {
  const text = input.text.trim()
  if (!text || text.length > MAX_SPEECH_LENGTH) throw new Error('Text is too long to speak')
  const fetchImpl = input.fetchImpl ?? fetch
  let body: unknown
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'api-subscription-key': input.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        language_code: languageCodes[input.language],
        model,
        speaker,
        pace,
        speech_sample_rate: input.sampleRate,
        output_audio_codec: 'wav',
      }),
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) throw new Error()
    body = await response.json()
  } catch {
    throw new Error('Sarvam request failed')
  }
  const audios = (body as { audios?: unknown } | null)?.audios
  const first = Array.isArray(audios) ? audios[0] : undefined
  const audio = typeof first === 'string' ? Buffer.from(first, 'base64') : Buffer.alloc(0)
  if (audio.toString('latin1', 0, 4) !== 'RIFF') throw new Error('Sarvam returned invalid audio')
  return audio
}
