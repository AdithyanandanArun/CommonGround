import { Square, Volume2 } from 'lucide-react'
import type { Language } from '../../shared/api'
import { useGroup } from '../lib/context'
import { useSpeech } from './useSpeech'

type Props = { text: string; language: Language; prominent?: boolean }

export function ListenButton({ text, language, prominent }: Props) {
  const { t } = useGroup()
  const { speak, stop, speaking } = useSpeech()
  const Icon = speaking ? Square : Volume2

  return (
    <button
      type="button"
      className={prominent ? 'btn btn-primary' : 'btn btn-ghost'}
      aria-pressed={speaking}
      onClick={() => (speaking ? stop() : speak(text, language))}
    >
      <Icon aria-hidden="true" />
      <span>{speaking ? t('stop') : t('listen')}</span>
    </button>
  )
}
