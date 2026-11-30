import type { Language } from '../engine/types'

export const sarvamLocales: Record<Language, string> = { en: 'en-IN', ml: 'ml-IN', hi: 'hi-IN', ta: 'ta-IN' }
// Bulbul v3's documented neutral voices for our demo languages.
const speakers: Record<Language, string> = { en: 'ishita', ml: 'pooja', hi: 'priya', ta: 'ishita' }
export class SarvamError extends Error {
  constructor(readonly kind: 'credentials' | 'limit' | 'timeout' | 'empty' | 'invalid' | 'unavailable') {
    super({ credentials: 'Voice service credentials need attention. Please contact the team.', limit: 'Voice service is busy or out of credits. Please try again later.', timeout: 'Voice service timed out. Please try again.', empty: 'No speech was detected. Please record again or type your message.', invalid: 'Voice service returned an invalid response.', unavailable: 'Voice service is unavailable. Please try again or type your message.' }[kind])
  }
}
export type SarvamConfig = { apiKey: string; fetchImpl?: typeof fetch }
async function call(path: string, init: RequestInit, { apiKey, fetchImpl = fetch }: SarvamConfig): Promise<Record<string, unknown>> {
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

export async function transcribeWithSarvam(input: SarvamConfig & { audio: Buffer; language: Language }): Promise<{ text: string; language: Language }> {
  const chunks = splitRecording(input.audio)
  const detected: Language[] = []
  const transcripts: string[] = []
  for (const chunk of chunks) {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(chunk)], { type: 'audio/wav' }), 'recording.wav')
    form.append('model', 'saaras:v4')
    form.append('mode', 'transcribe')
    form.append('language_code', 'unknown')
    const body = await call('speech-to-text', { method: 'POST', body: form }, input)
    if (typeof body.transcript !== 'string' || body.transcript.length > 4000) throw new SarvamError('invalid')
    if (body.transcript.trim()) transcripts.push(body.transcript.trim())
    const language = Object.entries(sarvamLocales).find(([, locale]) => locale === body.language_code)?.[0] as Language | undefined
    if (language) detected.push(language)
  }
  if (!transcripts.length) throw new SarvamError('empty')
  const text = transcripts.join(' ')
  return { text, language: detected[0] ?? detectTextLanguage(text, input.language) }
}

export async function synthesizeWithSarvam(input: SarvamConfig & { text: string; language: Language; rate: number }): Promise<{ audios: string[] }> {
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

export function detectTextLanguage(text: string, fallback: Language): Language {
  if (/[\u0d00-\u0d7f]/u.test(text)) return 'ml'
  if (/[\u0b80-\u0bff]/u.test(text)) return 'ta'
  if (/[\u0900-\u097f]/u.test(text)) return 'hi'
  const words = text.toLowerCase().match(/[a-z]+/g) ?? []
  const romanMalayalam = /^(njan|njanum|enikku|enikk|enikkum|namukku|naale|nale|varaan|varan|pattilla|pattila|kuzhappamilla|koode|pokkolam|pokam|pokaam|athentha|sammathichu|sammathikkunnu|shari|sheri|ennal)$/
  if (words.filter((word) => romanMalayalam.test(word)).length >= 2 || words.some((word) => /^(sammathichu|sammathikkunnu)$/.test(word))) return 'ml'
  if (/[a-zA-Z]/.test(text)) return 'en'
  return fallback
}

export async function translateWithSarvam(input: SarvamConfig & { text: string; from: Language; to: Language }): Promise<string> {
  if (input.from === input.to) return input.text
  const result = await call('translate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: input.text, source_language_code: sarvamLocales[input.from], target_language_code: sarvamLocales[input.to], model: 'sarvam-translate:v1' }) }, input)
  if (typeof result.translated_text !== 'string' || !result.translated_text.trim() || result.translated_text.length > 4000) throw new SarvamError('invalid')
  return result.translated_text.trim()
}

export async function sarvamJson(config: SarvamConfig, system: string, data: unknown, schema: Record<string, unknown>): Promise<unknown> {
  const body = await call('v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'sarvam-105b', reasoning_effort: null, temperature: 0, max_tokens: 1600, messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(data) }], response_format: { type: 'json_schema', json_schema: { name: 'result', strict: true, schema } } }) }, config)
  const choice = (body.choices as { finish_reason?: string; message?: { content?: unknown } }[] | undefined)?.[0]
  if (choice?.finish_reason && choice.finish_reason !== 'stop') throw new SarvamError('invalid')
  const content = choice?.message?.content
  if (typeof content !== 'string') throw new SarvamError('invalid')
  try { return JSON.parse(content) } catch { throw new SarvamError('invalid') }
}

export function hasNativeScript(text: string, language: Language): boolean {
  return language === 'en' || ({ ml: /[\u0d00-\u0d7f]/u, hi: /[\u0900-\u097f]/u, ta: /[\u0b80-\u0bff]/u })[language].test(text)
}

export async function transliterateWithSarvam(input: SarvamConfig & { text: string; language: Language }): Promise<string> {
  if (hasNativeScript(input.text, input.language)) return input.text
  if (input.text.length > 1000) throw new SarvamError('invalid')
  const body = await call('transliterate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: input.text, source_language_code: sarvamLocales[input.language], target_language_code: sarvamLocales[input.language] }) }, input)
  if (typeof body.transliterated_text !== 'string' || !hasNativeScript(body.transliterated_text, input.language) || body.transliterated_text.length > 4000) throw new SarvamError('invalid')
  return body.transliterated_text.trim()
}
