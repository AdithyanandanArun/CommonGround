import { useCallback, useEffect, useRef, useState } from 'react'
import type { Language } from '../../shared/api'
import type { SpokenPart } from '../lib/plan'
import { useGroup } from '../lib/context'
import { speechLocales } from '../i18n'

export type SpeechError = 'voiceUnavailable' | 'speechFailed' | 'speechServiceFailed' | 'englishTranslationMissing'
export type Speech = {
  speak: (text: string, language: Language) => void
  speakParts: (parts: SpokenPart[]) => void
  stop: () => void
  speaking: boolean
  loading: boolean
  available: boolean
  error?: SpeechError
  cloud: boolean
  voices: SpeechSynthesisVoice[]
}
let activeStop: (() => void) | undefined
/** Stops whichever speech hook instance is currently speaking, if any. */
export function stopActiveSpeech(): void {
  activeStop?.()
}

const voiceKey = (language: Language) => `common-ground.voice:${language}`
export function setPreferredVoice(language: Language, name: string) {
  try { localStorage.setItem(voiceKey(language), name) } catch { /* Use automatic selection. */ }
}
export function preferredVoice(language: Language): string {
  try { return localStorage.getItem(voiceKey(language)) ?? '' } catch { return '' }
}
export function speechRate(): number {
  try { const value = Number(localStorage.getItem('common-ground.speech-rate') ?? '.9'); return Number.isFinite(value) && value >= .7 && value <= 1.2 ? value : .9 } catch { return .9 }
}
export function setSpeechRate(rate: number) {
  try { localStorage.setItem('common-ground.speech-rate', String(rate)) } catch { /* Keep default rate. */ }
}
function synthesis(): SpeechSynthesis | undefined {
  return typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : undefined
}
export function matchingVoices(voices: SpeechSynthesisVoice[], language: Language) {
  return voices.filter((voice) => voice.lang.toLowerCase().split('-')[0] === language)
}
function pickVoice(voices: SpeechSynthesisVoice[], language: Language) {
  const matches = matchingVoices(voices, language)
  const preferred = preferredVoice(language)
  return matches.find((voice) => voice.name === preferred)
    ?? matches.find((voice) => voice.lang.toLowerCase() === speechLocales[language].toLowerCase() && voice.default)
    ?? matches.find((voice) => voice.lang.toLowerCase() === speechLocales[language].toLowerCase())
    ?? matches[0]
}

export function useSpeech(): Speech {
  const { state, api } = useGroup()
  const cloud = state.integrations.some((integration) => integration.id === 'sarvam' && integration.ready)
  const available = cloud || synthesis() !== undefined
  const [loading, setLoading] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [error, setError] = useState<SpeechError>()
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null)
  const tokenRef = useRef(0)
  const startedRef = useRef(false)
  const cloudAudio = useRef<HTMLAudioElement | null>(null)
  const cloudUrl = useRef<string | undefined>(undefined)
  const requestRef = useRef<AbortController | undefined>(undefined)
  const clearCloud = useCallback(() => {
    requestRef.current?.abort()
    requestRef.current = undefined
    if (cloudAudio.current) {
      cloudAudio.current.onended = null
      cloudAudio.current.onerror = null
      cloudAudio.current.pause()
      cloudAudio.current = null
    }
    if (cloudUrl.current) { URL.revokeObjectURL(cloudUrl.current); cloudUrl.current = undefined }
  }, [])
  useEffect(() => () => { tokenRef.current += 1; clearCloud() }, [clearCloud])

  useEffect(() => {
    const synth = synthesis()
    if (!synth) return
    const refresh = () => setVoices(synth.getVoices())
    refresh()
    synth.addEventListener('voiceschanged', refresh)
    return () => {
      tokenRef.current += 1
      synth.removeEventListener('voiceschanged', refresh)
      if (startedRef.current) synth.cancel()
    }
  }, [])

  const stop = useCallback(() => {
    tokenRef.current += 1
    startedRef.current = false
    utteranceRef.current = null
    setSpeaking(false)
    setLoading(false)
    synthesis()?.cancel()
    clearCloud()
    if (activeStop === stop) activeStop = undefined
  }, [clearCloud])

  useEffect(() => () => { if (activeStop === stop) activeStop = undefined }, [stop])

  const speakParts = useCallback((parts: SpokenPart[]) => {
    const synth = synthesis()
    if (!synth && !cloud) return
    if (activeStop && activeStop !== stop) activeStop()
    const token = ++tokenRef.current
    synth?.cancel()
    clearCloud()
    activeStop = stop
    setError(undefined)
    const queue = parts.filter((part) => part.text.trim()).map((part) => part.language === 'en' ? part : { text: 'An English translation is not available for this detail.', language: 'en' as const })
    if (parts.some((part) => part.language !== 'en')) setError('englishTranslationMissing')
    const finish = (failure?: SpeechError) => {
      if (token !== tokenRef.current) return
      utteranceRef.current = null
      startedRef.current = false
      setSpeaking(false)
      setLoading(false)
      if (activeStop === stop) activeStop = undefined
      if (failure) setError(failure)
    }
    if (cloud) {
      // Merge adjacent same-language sentences to avoid an API call for each line.
      const combined: SpokenPart[] = []
      for (const part of queue) {
        const chunks = part.text.match(/[\s\S]{1,1800}(?:\s|$)|[\s\S]{1,1800}/gu) ?? []
        for (const text of chunks) {
          const previous = combined.at(-1)
          if (previous && previous.language === part.language && previous.text.length + text.length < 1950) previous.text += `\n${text}`
          else combined.push({ text, language: part.language })
        }
      }
      const controller = new AbortController()
      requestRef.current = controller
      const run = async () => {
        try {
          for (const part of combined) {
            setLoading(true)
            const result = await api.speech(part.text, part.language, speechRate(), controller.signal)
            if (token !== tokenRef.current) return
            setLoading(false)
            for (const encoded of result.audios) {
              if (token !== tokenRef.current) return
              const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0))
              const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
              cloudUrl.current = url
              const audio = new Audio(url)
              cloudAudio.current = audio
              await new Promise<void>((resolve, reject) => {
                const aborted = () => reject(new Error('Playback cancelled'))
                controller.signal.addEventListener('abort', aborted, { once: true })
                audio.onended = () => { controller.signal.removeEventListener('abort', aborted); resolve() }
                audio.onerror = () => { controller.signal.removeEventListener('abort', aborted); reject(new Error('Playback failed')) }
                audio.play().catch((error) => { controller.signal.removeEventListener('abort', aborted); reject(error) })
              })
              URL.revokeObjectURL(url)
              cloudUrl.current = undefined
              cloudAudio.current = null
            }
          }
          finish()
        } catch {
          if (token === tokenRef.current) { clearCloud(); finish('speechServiceFailed') }
        }
      }
      if (combined.length) { setSpeaking(true); void run() }
      return
    }
    if (!synth) return
    const play = (index: number) => {
      if (token !== tokenRef.current) return
      const part = queue[index]
      if (!part) { finish(); return }
      const voice = pickVoice(synth.getVoices(), part.language)
      if (!voice) { finish('voiceUnavailable'); return }
      try {
        const utterance = new SpeechSynthesisUtterance(part.text)
        utterance.lang = speechLocales[part.language]
        utterance.voice = voice
        utterance.rate = speechRate()
        utterance.pitch = 1
        utterance.volume = 1
        utterance.onend = () => play(index + 1)
        utterance.onerror = () => finish('speechFailed')
        utteranceRef.current = utterance
        startedRef.current = true
        synth.speak(utterance)
      } catch { finish('speechFailed') }
    }
    if (!queue.length) return
    setSpeaking(true)
    // Some browsers populate their installed voice list after the first render.
    if (synth.getVoices().length) play(0)
    else {
      let timeout: ReturnType<typeof setTimeout>
      const ready = () => { clearTimeout(timeout); synth.removeEventListener('voiceschanged', ready); play(0) }
      synth.addEventListener('voiceschanged', ready)
      timeout = setTimeout(ready, 1000)
    }
  }, [api, cloud, clearCloud, stop])
  const speak = useCallback((text: string, language: Language) => speakParts([{ text, language }]), [speakParts])
  return { speak, speakParts, stop, speaking, loading, available, error, voices, cloud }
}
