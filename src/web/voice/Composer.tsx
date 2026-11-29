import { Mic, Send, Square } from 'lucide-react'
import { useRef, useState } from 'react'
import type { DraftResult } from '../../shared/api'
import { samplePhrases } from '../../demo/family'
import { useGroup } from '../lib/context'
import { ConfirmSheet } from './ConfirmSheet'
import { useRecorder } from './useRecorder'
import './voice.css'

function formatSeconds(total: number): string {
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function Composer() {
  const { state, api, t, run, busy } = useGroup()
  const recorder = useRecorder()
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState('')
  const pendingClip = useRef<Promise<string | undefined>>(Promise.resolve(undefined))
  const [clip, setClip] = useState<string | undefined>(undefined)
  const [draft, setDraft] = useState<DraftResult | undefined>(undefined)

  const recording = recorder.status === 'recording'
  const wisprReady = state.integrations.some((integration) => integration.id === 'wispr' && integration.ready)
  const hasText = text.trim().length > 0
  const canSend = !busy && (hasText || (wisprReady && (recording || clip !== undefined)))

  function toggleMic() {
    if (recording) {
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
    const audio = (await recorder.stop()) ?? (await pendingClip.current) ?? clip
    if (!hasText && !(wisprReady && audio !== undefined)) return
    const outcome: { result?: DraftResult } = {}
    const ok = await run(async () => {
      outcome.result = await api.draft({ text: text.trim(), language: state.me.language, audioBase64: audio })
    })
    if (ok && outcome.result) setDraft(outcome.result)
    else setClip(audio)
  }

  function finish() {
    setDraft(undefined)
    setText('')
    setClip(undefined)
    pendingClip.current = Promise.resolve(undefined)
  }

  const samples = samplePhrases
    .map((phrase) => phrase[state.me.language] ?? phrase.en ?? '')
    .filter((value) => value.length > 0)

  return (
    <section className="voice-composer">
      {recorder.status === 'unavailable' && (
        <p className="voice-note" role="status">
          {t('microphoneBlocked')}
        </p>
      )}

      <textarea
        ref={textareaRef}
        className="voice-field voice-textarea"
        aria-label={t('dictateHint')}
        placeholder={t('dictateHint')}
        rows={2}
        value={text}
        onChange={(event) => setText(event.target.value)}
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
        aria-pressed={recording}
        onClick={toggleMic}
      >
        {recording ? <Square aria-hidden="true" size={28} /> : <Mic aria-hidden="true" size={28} />}
        <span>{recording ? `${t('recording')} ${formatSeconds(recorder.seconds)}` : t('tapToSpeak')}</span>
      </button>
        <button type="button" className="voice-button voice-primary" disabled={!canSend} onClick={() => void send()}>
          <Send aria-hidden="true" size={22} />
          <span>{t('send')}</span>
        </button>
      </div>

      {draft && <ConfirmSheet draft={draft} onDone={finish} />}
    </section>
  )
}
