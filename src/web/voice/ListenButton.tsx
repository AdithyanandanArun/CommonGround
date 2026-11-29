import { Square, Volume2 } from 'lucide-react'
import type { Language } from '../../shared/api'
import { useGroup } from '../lib/context'
import { useSpeech } from './useSpeech'

export function ListenButton({ text, language }: { text: string; language: Language }) {
  const { t } = useGroup()
  const { speak, stop, speaking, available, error, loading } = useSpeech()

  if (!available) {
    return (
      <button type="button" className="voice-button" disabled>
        <Volume2 aria-hidden="true" size={22} />
        <span>{t('listen')}</span>
      </button>
    )
  }

  return (
    <span className="voice-listen-control"><button
      type="button"
      className="voice-button"
      aria-pressed={speaking}
      onClick={speaking ? stop : () => speak(text, language)}
    >
      {speaking ? <Square aria-hidden="true" size={22} /> : <Volume2 aria-hidden="true" size={22} />}
      <span>{speaking ? t('stop') : t('listen')}</span>
    </button>{loading && <span className="playback-status" role="status">{t('generatingAudio')}</span>}{error && <span className="speech-note" role="status">{t(error)}</span>}</span>
  )
}
