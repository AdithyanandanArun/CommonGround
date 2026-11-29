import type { Language } from '../engine/types'

const endpoint = 'https://platform-api.wisprflow.ai/api/v1/dash/api'
const maxAudioBytes = 25 * 1024 * 1024

export async function transcribeWithWispr({
  audioBase64,
  language,
  apiKey,
  names = [],
  fetchImpl = fetch,
}: {
  audioBase64: string
  language: Language
  apiKey: string
  names?: string[]
  fetchImpl?: typeof fetch
}): Promise<{ text: string; detectedLanguage?: string }> {
  if (!apiKey.trim()) throw new Error('Wispr API key is required')
  if (!audioBase64 || !/^[A-Za-z0-9+/]*={0,2}$/.test(audioBase64)) throw new Error('Invalid audio data')
  const audioBytes = Math.floor((audioBase64.length * 3) / 4) - (audioBase64.endsWith('==') ? 2 : audioBase64.endsWith('=') ? 1 : 0)
  if (audioBytes > maxAudioBytes) throw new Error('Audio exceeds the 25 MB limit')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 30_000)
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        audio: audioBase64,
        language: [language],
        context: { app: { type: 'other' }, dictionary_context: names },
      }),
      signal: controller.signal,
    })
    if (!response.ok) throw new Error('Wispr transcription request failed')
    const body: unknown = await response.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Wispr returned an invalid response')
    const result = body as Record<string, unknown>
    if (typeof result.text !== 'string') throw new Error('Wispr returned an invalid response')
    return {
      text: result.text.trim(),
      ...(typeof result.detected_language === 'string' ? { detectedLanguage: result.detected_language } : {}),
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Wispr ')) throw error
    if (controller.signal.aborted) throw new Error('Wispr transcription timed out')
    throw new Error('Wispr transcription request failed')
  } finally {
    clearTimeout(timeout)
  }
}
