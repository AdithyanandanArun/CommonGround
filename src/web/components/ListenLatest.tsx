import { Pause, Play } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useGroup } from '../lib/context'
import { localizedDecision } from '../lib/text'
import { useSpeech } from '../voice/useSpeech'

export function ListenLatest() {
  const { state, t } = useGroup()
  const { speak, stop, speaking } = useSpeech()
  const spoken = useRef('')
  const latest = [...state.decisions]
    .reverse()
    .filter((decision) => decision.status === 'agreed' && decision.waitingOn.length === 0)
    .sort((a, b) =>
      (b.versions.at(-1)?.createdAt ?? '').localeCompare(a.versions.at(-1)?.createdAt ?? ''),
    )[0]
  const localized = latest && localizedDecision(latest, state.me.language)
  const key = latest ? `${latest.id}:${latest.versions.length}:${state.me.language}` : ''

  useEffect(() => {
    if (!localized || spoken.current === key) return
    spoken.current = key
    speak(localized.text, localized.language)
  }, [key, localized?.text])

  if (!localized) return null
  const Icon = speaking ? Pause : Play

  return (
    <section className="latest" aria-label={t('latestDecision')}>
      <button
        type="button"
        className="play"
        aria-label={speaking ? t('stop') : t('listenLatest')}
        onClick={() => (speaking ? stop() : speak(localized.text, localized.language))}
      >
        <Icon aria-hidden="true" />
      </button>
      <div>
        <span className="muted">{t('latestDecision')}</span>
        <p lang={localized.language}>{localized.text}</p>
      </div>
    </section>
  )
}
