import { Check, Mic, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react'
import { LANGUAGES, type Language } from '../../shared/api'
import { languageNames } from '../i18n'
import { useGroup } from '../lib/context'
import { flowDevice, flowShortcuts, isDictated } from '../lib/flow'
import { useRecorder } from './useRecorder'
import { stopSpeech } from './useSpeech'

type Props = {
  language: Language
  onLanguage: (language: Language) => void
  onDone: (text: string, audio: string | undefined) => void
  onCancel: () => void
}

const saveVoiceKey = 'common-ground.save-voice'
const settleMs = 1500

export function FlowSheet({ language, onLanguage, onDone, onCancel }: Props) {
  const { t } = useGroup()
  const titleId = useId()
  const device = flowDevice(navigator.userAgent, navigator.maxTouchPoints)
  const shortcut = flowShortcuts[device]
  const dialogRef = useRef<HTMLDialogElement>(null)
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  const textRef = useRef('')
  const settleRef = useRef<number | undefined>(undefined)
  const finishingRef = useRef(false)
  const savedAudioRef = useRef<Promise<string | undefined> | undefined>(undefined)
  const [text, setText] = useState('')
  const [settling, setSettling] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [saveVoice, setSaveVoice] = useState(() => {
    const saved = localStorage.getItem(saveVoiceKey)
    return saved ? saved === 'yes' : device !== 'mobile'
  })
  const recorder = useRecorder(() => {
    savedAudioRef.current = recorderRef.current.stop()
  })
  const recorderRef = useRef(recorder)
  recorderRef.current = recorder

  useEffect(() => {
    stopSpeech()
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    fieldRef.current?.focus()
    return () => {
      window.clearTimeout(settleRef.current)
      dialog?.close()
    }
  }, [])

  useEffect(() => {
    localStorage.setItem(saveVoiceKey, saveVoice ? 'yes' : 'no')
    savedAudioRef.current = undefined
    if (saveVoice) void recorderRef.current.start()
    else recorderRef.current.cancel()
    fieldRef.current?.focus()
  }, [saveVoice])

  async function finish() {
    const spoken = textRef.current.trim()
    if (!spoken || finishingRef.current) return
    finishingRef.current = true
    setFinishing(true)
    window.clearTimeout(settleRef.current)
    onDone(spoken, await (savedAudioRef.current ?? recorder.stop()))
  }
  const finishRef = useRef(finish)
  finishRef.current = finish

  function onChange(event: ChangeEvent<HTMLTextAreaElement>) {
    const next = event.target.value
    const inputType = (event.nativeEvent as InputEvent).inputType ?? ''
    const dictated = isDictated(textRef.current, next, inputType)
    textRef.current = next
    setText(next)
    window.clearTimeout(settleRef.current)
    setSettling(dictated)
    if (dictated) settleRef.current = window.setTimeout(() => void finishRef.current(), settleMs)
  }

  return (
    <dialog
      ref={dialogRef}
      className="sheet"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void finish()
        }}
      >
        <header className="flow-head">
          <span className="flow-mic" aria-hidden="true">
            <Mic />
          </span>
          <div>
            <h2 id={titleId}>{t('flowTitle')}</h2>
            {shortcut.length > 0 && (
              <p className="flow-keys">
                {shortcut.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </p>
            )}
            <p className="muted">{t(device === 'mobile' ? 'flowMobile' : 'flowDesktop')}</p>
          </div>
        </header>

        <textarea
          ref={fieldRef}
          className="field flow-field"
          aria-label={t('messageText')}
          placeholder={t('flowWaiting')}
          lang={language}
          rows={4}
          maxLength={2000}
          disabled={finishing}
          value={text}
          onChange={onChange}
        />

        <div className="flow-options">
          <label className="labelled">
            {t('speakingLanguage')}
            <select
              className="field"
              value={language}
              disabled={finishing}
              onChange={(event) => {
                onLanguage(event.target.value as Language)
                fieldRef.current?.focus()
              }}
            >
              {LANGUAGES.map((item) => (
                <option key={item} value={item}>
                  {languageNames[item]}
                </option>
              ))}
            </select>
          </label>
          <p className="muted">{t('flowLanguage')}</p>
          <label className="choice">
            <input
              type="checkbox"
              checked={saveVoice}
              disabled={finishing}
              onChange={(event) => setSaveVoice(event.target.checked)}
            />
            <span>{t('flowSaveVoice')}</span>
            {recorder.status === 'recording' && (
              <span className="recording-meter flow-meter" aria-hidden="true">
                <span style={{ width: `${Math.round(recorder.level * 100)}%` }} />
              </span>
            )}
          </label>
          {saveVoice && recorder.status === 'unavailable' && (
            <p className="muted" role="status">
              {t('flowNoRecording')}
            </p>
          )}
        </div>

        <footer className="sheet-actions">
          <button type="button" className="btn btn-quiet" disabled={finishing} onClick={onCancel}>
            <X aria-hidden="true" />
            <span>{t('cancel')}</span>
          </button>
          <button type="submit" className="btn btn-primary" disabled={!text.trim() || finishing}>
            {settling || finishing ? <span className="spinner" aria-hidden="true" /> : <Check aria-hidden="true" />}
            <span>{t('done')}</span>
          </button>
        </footer>
      </form>
    </dialog>
  )
}
