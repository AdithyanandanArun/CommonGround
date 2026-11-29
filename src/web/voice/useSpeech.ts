import { useCallback, useEffect, useRef, useState } from 'react'
import type { Language } from '../../shared/api'
import { speechLocales } from '../i18n'

export type Speech = {
  speak: (text: string, language: Language) => void
  stop: () => void
  speaking: boolean
  available: boolean
}

function synthesis(): SpeechSynthesis | undefined {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return undefined
  return window.speechSynthesis
}

function pickVoice(voices: SpeechSynthesisVoice[], locale: string): SpeechSynthesisVoice | undefined {
  const wanted = locale.toLowerCase()
  const prefix = wanted.split('-')[0] ?? wanted
  return (
    voices.find((voice) => voice.lang.toLowerCase() === wanted) ??
    voices.find((voice) => voice.lang.toLowerCase().split('-')[0] === prefix)
  )
}

export function useSpeech(): Speech {
  const [available] = useState(() => synthesis() !== undefined)
  const [speaking, setSpeaking] = useState(false)
  const voicesRef = useRef<SpeechSynthesisVoice[]>([])
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null)
  const tokenRef = useRef(0)
  const startedRef = useRef(false)

  useEffect(() => {
    const synth = synthesis()
    if (!synth) return
    const refresh = () => {
      voicesRef.current = synth.getVoices()
    }
    refresh()
    synth.addEventListener('voiceschanged', refresh)
    return () => {
      synth.removeEventListener('voiceschanged', refresh)
      if (startedRef.current) {
        tokenRef.current += 1
        synth.cancel()
        startedRef.current = false
      }
    }
  }, [])

  const stop = useCallback(() => {
    const synth = synthesis()
    tokenRef.current += 1
    startedRef.current = false
    utteranceRef.current = null
    setSpeaking(false)
    synth?.cancel()
  }, [])

  const speak = useCallback((text: string, language: Language) => {
    const synth = synthesis()
    if (!synth || !text.trim()) return
    try {
      synth.cancel()
      const token = ++tokenRef.current
      const locale = speechLocales[language]
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = locale
      const voices = voicesRef.current.length > 0 ? voicesRef.current : synth.getVoices()
      const voice = pickVoice(voices, locale)
      if (voice) utterance.voice = voice
      utterance.onstart = () => {
        if (token === tokenRef.current) setSpeaking(true)
      }
      const finish = () => {
        if (token !== tokenRef.current) return
        utteranceRef.current = null
        startedRef.current = false
        setSpeaking(false)
      }
      utterance.onend = finish
      utterance.onerror = finish
      utteranceRef.current = utterance
      startedRef.current = true
      setSpeaking(true)
      synth.speak(utterance)
    } catch {
      startedRef.current = false
      setSpeaking(false)
    }
  }, [])

  return { speak, stop, speaking, available }
}
