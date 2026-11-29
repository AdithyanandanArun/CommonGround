import { Check, Mic, RotateCcw, Send, Trash2 } from 'lucide-react'
import { useRef, useState, type KeyboardEvent } from 'react'
import { LANGUAGES, type DraftResult, type Language } from '../../shared/api'
import { languageNames } from '../i18n'
import { useGroup } from '../lib/context'
import { ConfirmSheet } from './ConfirmSheet'
import { useRecorder } from './useRecorder'

function clock(total: number): string {
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export function Composer({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { state, api, t, run, busy } = useGroup()
  const [text, setText] = useState('')
  const [language, setLanguage] = useState<Language>(state.me.language)
  const [clip, setClip] = useState<string>()
  const [working, setWorking] = useState(false)
  const [draft, setDraft] = useState<DraftResult>()
  const [notice, setNotice] = useState(false)
  const finishRef = useRef<() => void>(() => undefined)
  const recorder = useRecorder(() => finishRef.current())

  const voiceReady = state.integrations.some((item) => item.id === 'wispr' && item.ready)
  const recording = recorder.status === 'recording'

  async function submit(audio: string | undefined, typed: string) {
    setWorking(true)
    let result: DraftResult | undefined
    const ok = await run(async () => {
      result = await api.draft({ text: typed, language, audioBase64: audio })
    })
    setWorking(false)
    if (ok && result) {
      setClip(undefined)
      setDraft(result)
    } else {
      setClip(audio)
    }
  }

  async function finishRecording() {
    setWorking(true)
    const audio = await recorder.stop()
    setWorking(false)
    if (audio) await submit(audio, '')
    else await run(() => Promise.reject(new Error(t('microphoneBlocked'))))
  }
  finishRef.current = () => void finishRecording()

  function startRecording() {
    if (!voiceReady) {
      setNotice(true)
      return
    }
    setNotice(false)
    setClip(undefined)
    void recorder.start()
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (text.trim() && !busy && !working) void submit(undefined, text.trim())
  }

  function finish() {
    setDraft(undefined)
    setText('')
  }

  return (
    <section className="composer">
      {notice && !voiceReady && (
        <div className="composer-note" role="status">
          <p>{t('voiceKeyNeeded')}</p>
          {state.me.isAdmin && (
            <button type="button" className="btn btn-quiet" onClick={onOpenSettings}>
              {t('openSettings')}
            </button>
          )}
        </div>
      )}
      {recorder.status === 'unavailable' && (
        <p className="composer-note" role="status">
          {t('microphoneBlocked')}
        </p>
      )}

      {working ? (
        <div className="composer-working" role="status">
          <span className="spinner" aria-hidden="true" />
          {text.trim() ? t('loading') : t('transcribing')}
        </div>
      ) : recording ? (
        <div className="recording">
          <button type="button" className="btn btn-quiet" onClick={recorder.cancel}>
            <Trash2 aria-hidden="true" />
            <span>{t('cancel')}</span>
          </button>
          <div className="recording-live" role="status" aria-label={t('recording')}>
            <span className="recording-dot" aria-hidden="true" />
            <span className="recording-meter" aria-hidden="true">
              <span style={{ width: `${Math.round(recorder.level * 100)}%` }} />
            </span>
            <span className="recording-time">{clock(recorder.seconds)}</span>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void finishRecording()}
          >
            <Check aria-hidden="true" />
            <span>{t('done')}</span>
          </button>
        </div>
      ) : clip ? (
        <div className="composer-note" role="alert">
          <p>{t('voiceFailed')}</p>
          <div className="row">
            <button type="button" className="btn btn-quiet" onClick={() => setClip(undefined)}>
              <Trash2 aria-hidden="true" />
              <span>{t('discard')}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void submit(clip, '')}
            >
              <RotateCcw aria-hidden="true" />
              <span>{t('tryAgain')}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="composer-bar">
          <select
            className="composer-language"
            aria-label={t('speakingLanguage')}
            value={language}
            onChange={(event) => setLanguage(event.target.value as Language)}
          >
            {LANGUAGES.map((item) => (
              <option key={item} value={item}>
                {languageNames[item]}
              </option>
            ))}
          </select>
          <textarea
            rows={1}
            aria-label={t('dictateHint')}
            placeholder={t('dictateHint')}
            maxLength={2000}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
          />
          {text.trim() ? (
            <button
              type="button"
              className="mic-button"
              disabled={busy}
              onClick={() => void submit(undefined, text.trim())}
            >
              <Send aria-hidden="true" />
              <span>{t('send')}</span>
            </button>
          ) : (
            <button
              type="button"
              className={voiceReady ? 'mic-button' : 'mic-button is-off'}
              onClick={startRecording}
            >
              <Mic aria-hidden="true" />
              <span>{t('tapToSpeak')}</span>
            </button>
          )}
        </div>
      )}

      {draft && <ConfirmSheet draft={draft} onDone={finish} />}
    </section>
  )
}
