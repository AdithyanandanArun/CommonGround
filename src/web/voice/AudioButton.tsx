import { Play, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useGroup } from '../lib/context'

export function AudioButton({ src, label }: { src: string; label?: string }) {
  const { t } = useGroup()
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
    return () => {
      const audio = audioRef.current
      audioRef.current = null
      audio?.pause()
      setPlaying(false)
    }
  }, [src])

  function halt(audio: HTMLAudioElement) {
    if (audioRef.current !== audio) return
    audioRef.current = null
    audio.pause()
    setPlaying(false)
  }

  function fail(audio: HTMLAudioElement) {
    if (audioRef.current !== audio) return
    setFailed(true)
    halt(audio)
  }

  function toggle() {
    const current = audioRef.current
    if (current) {
      halt(current)
      return
    }
    setFailed(false)
    const audio = new Audio(src)
    audioRef.current = audio
    audio.onended = () => halt(audio)
    audio.onerror = () => fail(audio)
    setPlaying(true)
    audio.play().catch(() => fail(audio))
  }

  return (
    <span className="voice-audio">
      <button type="button" className="voice-button" aria-pressed={playing} onClick={toggle}>
        {playing ? <Square aria-hidden="true" size={22} /> : <Play aria-hidden="true" size={22} />}
        <span>{label ?? t('original')}</span>
      </button>
      {failed && (
        <span className="voice-error" role="alert">
          {t('somethingWrong')}
        </span>
      )}
    </span>
  )
}
