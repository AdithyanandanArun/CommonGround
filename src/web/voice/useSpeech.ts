import { useCallback, useEffect, useRef, useState } from 'react'
import type { Language } from '../../shared/api'
import { speechLocales } from '../i18n'
import { useGroup } from '../lib/context'

export type Speech = {
  speak: (text: string, language: Language) => void
  stop: () => void
  speaking: boolean
}

const clips = new Map<string, Promise<string>>()
let stopCurrent: (() => void) | undefined

export function stopSpeech(): void {
  stopCurrent?.()
}

function remember(key: string, load: () => Promise<Blob>): Promise<string> {
  const known = clips.get(key)
  if (known) return known
  const clip = load().then((blob) => URL.createObjectURL(blob))
  clips.set(key, clip)
  clip.catch(() => clips.delete(key))
  if (clips.size > 40) {
    const [oldest, url] = clips.entries().next().value as [string, Promise<string>]
    clips.delete(oldest)
    url.then(URL.revokeObjectURL).catch(() => undefined)
  }
  return clip
}

function speakWithBrowser(text: string, language: Language, done: () => void): () => void {
  if (!('speechSynthesis' in window)) {
    done()
    return () => undefined
  }
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = speechLocales[language]
  const voice = speechSynthesis.getVoices().find((item) => item.lang.startsWith(language))
  if (voice) utterance.voice = voice
  utterance.onend = done
  utterance.onerror = done
  speechSynthesis.cancel()
  speechSynthesis.speak(utterance)
  return () => {
    utterance.onend = null
    utterance.onerror = null
    speechSynthesis.cancel()
  }
}

export function useSpeech(): Speech {
  const { api, session, state } = useGroup()
  const [speaking, setSpeaking] = useState(false)
  const active = useRef<(() => void) | undefined>(undefined)
  const ready = state.integrations.some((item) => item.id === 'sarvam' && item.ready)

  const stop = useCallback(() => active.current?.(), [])

  const speak = useCallback(
    (text: string, language: Language) => {
      if (!text.trim()) return
      stopCurrent?.()
      let cancelled = false
      let halt: () => void = () => undefined
      const finish = () => {
        if (cancelled) return
        cancelled = true
        halt()
        if (stopCurrent === finish) stopCurrent = undefined
        if (active.current === finish) active.current = undefined
        setSpeaking(false)
      }
      active.current = finish
      stopCurrent = finish
      setSpeaking(true)

      const useBrowser = () => {
        if (!cancelled) halt = speakWithBrowser(text, language, finish)
      }
      if (!ready) {
        useBrowser()
        return
      }
      const key = `${session.groupId}:${language}:${text}`
      remember(key, () => api.speech({ text, language }))
        .then((url) => {
          if (cancelled) return
          const audio = new Audio(url)
          halt = () => audio.pause()
          audio.onended = finish
          audio.onerror = useBrowser
          audio.play().catch(finish)
        })
        .catch(useBrowser)
    },
    [api, ready, session.groupId],
  )

  useEffect(() => stop, [stop])

  return { speak, stop, speaking }
}
