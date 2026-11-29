import { useEffect, useMemo, useRef } from 'react'
import { CircleStop, Play } from 'lucide-react'
import { useSpeech } from '../voice/useSpeech'
import { useGroup } from '../lib/context'
import { localizedDecision } from '../lib/text'

export function ListenLatest() {
  const { state, t } = useGroup()
  const speech = useSpeech()
  const latest = useMemo(() => [...state.decisions].reverse().filter((decision) => decision.status === 'agreed' && decision.waitingOn.length === 0 && decision.versions.length)
    .sort((a, b) => new Date(b.versions.at(-1)?.createdAt ?? 0).getTime() - new Date(a.versions.at(-1)?.createdAt ?? 0).getTime())[0], [state.decisions])
  const latestVersion = latest?.versions.at(-1)
  const localized = latest && localizedDecision(latest, state.me.language)
  const text = localized?.text ?? ''
  const language = localized?.language ?? state.me.language
  const spoken = useRef('')

  useEffect(() => {
    if (!latest || !latestVersion || !text) return
    const key = `${latest.id}:${latestVersion.number}`
    if (spoken.current === key) return
    spoken.current = key
    speech.speak(text, language)
  }, [latest?.id, latestVersion?.number, text, language])

  if (!latest || !latestVersion || !text) return null
  return <section className="listen-latest" aria-label={t('listenLatest')}>
    <div><strong>{t('listenLatest')}</strong>
    <p>{text}</p></div>
    <button className="button button-primary" onClick={() => speech.speaking ? speech.stop() : speech.speak(text, language)}>{speech.speaking ? <CircleStop aria-hidden="true" /> : <Play aria-hidden="true" />}{speech.speaking ? t('stop') : t('listen')}</button>
  </section>
}
