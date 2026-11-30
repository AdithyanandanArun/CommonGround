import { Mic, Send, Square, Trash2, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { DraftResult } from '../../shared/api'
import { samplePhrases } from '../../demo/family'
import { useGroup } from '../lib/context'
import { dictationReady } from '../lib/voiceSetup'
import { AudioButton } from './AudioButton'
import { ConfirmSheet } from './ConfirmSheet'
import { useRecorder } from './useRecorder'
import { VoiceSetup } from './VoiceSetup'
import './voice.css'

type Props = {
  /** Opens the create-group form; demo people cannot hold keys, so the demo sends people here. */
  onCreateGroup: () => void
  /** Opens the Group settings tab, where the group's voice status and admin controls live. */
  onOpenSettings: () => void
}

function formatSeconds(total: number): string {
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function Composer({ onCreateGroup, onOpenSettings }: Props) {
  const { state, api, t, run, busy } = useGroup()
  const recorder = useRecorder()
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [preparing, setPreparing] = useState(false)
  const preparingRef = useRef(false)
  const [text, setText] = useState('')
  const pendingClip = useRef<Promise<string | undefined>>(Promise.resolve(undefined))
  const [clip, setClip] = useState<string | undefined>(undefined)
  const recordingClip = clip ?? recorder.clip
  const [preview, setPreview] = useState<{ clip: string; url: string }>()
  useEffect(() => {
    if (!recordingClip) { setPreview(undefined); return }
    const bytes = Uint8Array.from(atob(recordingClip), (character) => character.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
    setPreview({ clip: recordingClip, url })
    return () => URL.revokeObjectURL(url)
  }, [recordingClip])
  const [draft, setDraft] = useState<DraftResult | undefined>(undefined)

  const starting = recorder.status === 'starting'
  const recording = recorder.status === 'recording'
  const transcriptionReady = dictationReady(state)
  const hasText = text.trim().length > 0
  const canSend = !starting && !busy && !preparing && (hasText || (transcriptionReady && (recording || recordingClip !== undefined)))

  function toggleMic() {
    if (recording) {
      if (transcriptionReady && !hasText) { void send(); return }
      const pending = recorder.stop()
      pendingClip.current = pending
      void pending.then(setClip)
      return
    }
    setClip(undefined)
    pendingClip.current = Promise.resolve(undefined)
    textareaRef.current?.focus()
    void recorder.start()
  }

  async function send() {
    if (preparingRef.current || busy) return
    preparingRef.current = true
    setPreparing(true)
    try {
      const audio = (await recorder.stop()) ?? (await pendingClip.current) ?? recordingClip
      setClip(audio)
      if (!hasText && !(transcriptionReady && audio !== undefined)) return
      const outcome: { result?: DraftResult } = {}
      const ok = await run(async () => {
        outcome.result = await api.draft({ text: text.trim(), language: state.me.language, audioBase64: audio })
      })
      if (ok && outcome.result) setDraft(outcome.result)
    } finally {
      preparingRef.current = false
      setPreparing(false)
    }
  }

  function finish() {
    recorder.cancel()
    setDraft(undefined)
    setText('')
    setClip(undefined)
    pendingClip.current = Promise.resolve(undefined)
  }

  const samples = samplePhrases
    .map((phrase) => phrase[state.me.language] ?? phrase.en ?? '')
    .filter((value) => value.length > 0)

  return (
    <section className={`voice-composer ${recording ? 'is-recording' : ''} ${preparing ? 'is-preparing' : ''}`} aria-label={t('conversation')}>
      {recorder.status === 'unavailable' && (
        <p className="voice-note" role="status">
          {t('microphoneBlocked')}
        </p>
      )}

      {recorder.error && <p className="voice-note" role="alert">{t(recorder.error)}</p>}
      {transcriptionReady && !preparing && <p className="recording-help">{t('recordingHint')}</p>}
      {preparing && <p role="status" className="recording-help">{t(hasText ? 'preparingAudio' : 'transcribing')}</p>}
      {recordingClip && preview?.clip === recordingClip && !preparing && <div className="recording-preview"><AudioButton src={preview.url} /><button type="button" className="icon-button" aria-label={t('discardRecording')} title={t('discardRecording')} onClick={() => { recorder.cancel(); setClip(undefined); pendingClip.current = Promise.resolve(undefined) }}><Trash2 aria-hidden="true" /></button></div>}
      <textarea
        ref={textareaRef}
        className="voice-field voice-textarea"
        aria-label={t('dictateHint')}
        placeholder={t('dictateHint')}
        rows={2}
        value={text}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          // Typed fallback: Ctrl or Cmd+Enter sends, so keyboard users never need the mouse.
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && canSend) {
            event.preventDefault()
            void send()
          }
        }}
      />

      {state.group.isDemo && samples.length > 0 && (
        <div className="voice-samples">
          <ul aria-label={t('samples')}>
            {samples.map((sample) => (
              <li key={sample}>
                <button type="button" className="voice-chip" onClick={() => setText(sample)}>
                  {sample}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="voice-actions">
      <button
        type="button"
        className={recording ? 'voice-mic voice-mic-on' : 'voice-mic'}
        disabled={busy || preparing || starting}
        aria-pressed={recording}
        onClick={toggleMic}
      >
        {starting ? <LoaderCircle className="spin" aria-hidden="true" size={28} /> : recording ? <Square aria-hidden="true" size={28} /> : <Mic aria-hidden="true" size={28} />}
        {recording && <span className="rec-wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>}
        <span>{starting ? t('startingMicrophone') : recording ? `${t('recording')} ${formatSeconds(recorder.seconds)} · ${t('stop')}` : t('tapToSpeak')}</span>
      </button>
        <button type="button" className="voice-button voice-primary" disabled={!canSend} onClick={() => void send()}>
          <Send aria-hidden="true" size={22} />
          <span>{t('send')}</span>
        </button>
      </div>

      {/* Mic and typing stay primary; this prompt only adds the one action that turns on spoken voice for the group. */}
      {!transcriptionReady && <VoiceSetup variant="composer" onCreateGroup={onCreateGroup} onOpenSettings={onOpenSettings} />}

      {draft && <ConfirmSheet draft={draft} onDone={finish} />}
    </section>
  )
}
