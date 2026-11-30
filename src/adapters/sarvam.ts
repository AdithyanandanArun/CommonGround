import type { Language } from '../engine/types'

export const sarvamLocales: Record<Language, string> = { en: 'en-IN', ml: 'ml-IN', hi: 'hi-IN', ta: 'ta-IN' }
// Bulbul v3's documented neutral voices for our demo languages.
const speakers: Record<Language, string> = { en: 'ishita', ml: 'pooja', hi: 'priya', ta: 'ishita' }
export class SarvamError extends Error {
  constructor(readonly kind: 'credentials' | 'limit' | 'timeout' | 'empty' | 'invalid' | 'unavailable') {
    super({ credentials: 'Voice service credentials need attention. Please contact the team.', limit: 'Voice service is busy or out of credits. Please try again later.', timeout: 'Voice service timed out. Please try again.', empty: 'No speech was detected. Please record again or type your message.', invalid: 'Voice service returned an invalid response.', unavailable: 'Voice service is unavailable. Please try again or type your message.' }[kind])
  }
}
type Config = { apiKey: string; fetchImpl?: typeof fetch }
async function call(path: string, init: RequestInit, { apiKey, fetchImpl = fetch }: Config): Promise<Record<string, unknown>> {
  if (!apiKey.trim()) throw new SarvamError('credentials')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30_000)
  try {
    const response = await fetchImpl(`https://api.sarvam.ai/${path}`, { ...init, headers: { ...init.headers, 'api-subscription-key': apiKey }, signal: controller.signal })
    if (!response.ok) throw new SarvamError(response.status === 401 || response.status === 403 ? 'credentials' : response.status === 429 ? 'limit' : 'unavailable')
    const body: unknown = await response.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new SarvamError('invalid')
    return body as Record<string, unknown>
  } catch (error) {
    if (error instanceof SarvamError) throw error
    throw new SarvamError(controller.signal.aborted ? 'timeout' : 'unavailable')
  } finally { clearTimeout(timer) }
}

// Our recorder produces canonical 16 kHz mono PCM WAV. Split long notes into
// 25-second WAV files to stay below the REST transcription duration limit.
export function splitRecording(audio: Buffer): Buffer[] {
  if (audio.length <= 44 || audio.length > 6 * 1024 * 1024 || audio.toString('ascii', 0, 4) !== 'RIFF' || audio.toString('ascii', 8, 16) !== 'WAVEfmt ' || audio.readUInt32LE(16) !== 16 || audio.readUInt16LE(20) !== 1 || audio.readUInt16LE(22) !== 1 || audio.readUInt32LE(24) !== 16000 || audio.readUInt16LE(34) !== 16 || audio.toString('ascii', 36, 40) !== 'data' || audio.readUInt32LE(40) !== audio.length - 44 || (audio.length - 44) % 2) throw new Error('Invalid recording format')
  const chunkBytes = 25 * 16000 * 2
  const chunks: Buffer[] = []
  for (let offset = 44; offset < audio.length; offset += chunkBytes) {
    const data = audio.subarray(offset, Math.min(offset + chunkBytes, audio.length))
    const chunk = Buffer.concat([audio.subarray(0, 44), data])
    chunk.writeUInt32LE(chunk.length - 8, 4)
    chunk.writeUInt32LE(data.length, 40)
    chunks.push(chunk)
  }
  return chunks
}

export async function transcribeWithSarvam(input: Config & { audio: Buffer; language: Language }): Promise<{ text: string }> {
  const chunks = splitRecording(input.audio)
  const transcripts: string[] = []
  for (const chunk of chunks) {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(chunk)], { type: 'audio/wav' }), 'recording.wav')
    form.append('model', 'saaras:v4')
    form.append('mode', 'transcribe')
    form.append('language_code', sarvamLocales[input.language])
    const body = await call('speech-to-text', { method: 'POST', body: form }, input)
    if (typeof body.transcript !== 'string' || body.transcript.length > 4000) throw new SarvamError('invalid')
    if (body.transcript.trim()) transcripts.push(body.transcript.trim())
  }
  if (!transcripts.length) throw new SarvamError('empty')
  return { text: transcripts.join(' ') }
}

export async function synthesizeWithSarvam(input: Config & { text: string; language: Language; rate: number }): Promise<{ audios: string[] }> {
  if (!input.text.trim() || input.text.length > 2000 || !Number.isFinite(input.rate) || input.rate < .7 || input.rate > 1.2) throw new Error('Invalid speech request')
  const body = await call('text-to-speech', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: input.text.trim(), language_code: sarvamLocales[input.language], model: 'bulbul:v3', speaker: speakers[input.language], pace: input.rate, speech_sample_rate: 24000, output_audio_codec: 'wav', enable_preprocessing: true }) }, input)
  if (!Array.isArray(body.audios) || !body.audios.length || body.audios.length > 20) throw new SarvamError('invalid')
  let bytes = 0
  const audios = body.audios.map((value: unknown) => {
    if (typeof value !== 'string' || value.length > 14_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new SarvamError('invalid')
    const buffer = Buffer.from(value, 'base64')
    bytes += buffer.length
    if (buffer.length <= 44 || bytes > 10 * 1024 * 1024 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') throw new SarvamError('invalid')
    return value
  })
  return { audios }
}

// Outbound phone calls: short Bulbul v3 clips at telephony or playback sample rates.
const ttsEndpoint = 'https://api.sarvam.ai/text-to-speech'
const callModel = 'bulbul:v3'
const callSpeaker = 'priya'
const callPace = 0.9

export const MAX_SPEECH_LENGTH = 2500
export const SPEECH_VOICE = `${callModel}/${callSpeaker}/${callPace}`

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
    const response = await fetchImpl(ttsEndpoint, {
      method: 'POST',
      headers: { 'api-subscription-key': input.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        language_code: sarvamLocales[input.language],
        model: callModel,
        speaker: callSpeaker,
        pace: callPace,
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
