import { Check, LoaderCircle, Mic, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react'
import { LANGUAGES, type Language } from '../../shared/api'
import { languageNames } from '../i18n'
import { useGroup } from '../lib/context'
import { flowDevice, flowShortcuts, isDictated } from '../lib/flow'
import { useRecorder } from './useRecorder'
import { stopActiveSpeech } from './useSpeech'
import './voice.css'

type Props = {
  language: Language
  onLanguage: (language: Language) => void
  onDone: (text: string, audio: string | undefined) => void
  onCancel: () => void
}

const saveVoiceKey = 'common-ground.save-voice'
const settleMs = 1500

/**
 * Dictation with the Wispr Flow app. Flow types into the field, we wait for the text to settle,
 * then hand the words (and, if the person agreed, the retained recording, up to two minutes) back.
 * The recording only ever rides along as the message audio; the draft is still confirmed by the person.
 */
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
  const [text, setText] = useState('')
  const [settling, setSettling] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [saveVoice, setSaveVoice] = useState(() => {
    const saved = localStorage.getItem(saveVoiceKey)
    return saved ? saved === 'yes' : device !== 'mobile'
  })
  // The recorder stops itself at its two-minute limit and hands that clip to the next stop().
  const recorder = useRecorder()
  const recorderRef = useRef(recorder)
  recorderRef.current = recorder

  useEffect(() => {
    stopActiveSpeech()
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    fieldRef.current?.focus()
    return () => {
      window.clearTimeout(settleRef.current)
      if (dialog?.open) dialog.close()
    }
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(saveVoiceKey, saveVoice ? 'yes' : 'no')
    } catch {
      /* The choice only lasts for this sheet. */
    }
    // Deferred so React's double-invoked effects in development start the microphone once.
    const timer = window.setTimeout(() => {
      if (saveVoice) void recorderRef.current.start()
      else recorderRef.current.cancel()
      fieldRef.current?.focus()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [saveVoice])

  async function finish() {
    const spoken = textRef.current.trim()
    if (!spoken || finishingRef.current) return
    finishingRef.current = true
    setFinishing(true)
    window.clearTimeout(settleRef.current)
    const audio = saveVoice ? await recorderRef.current.stop() : undefined
    onDone(spoken, audio)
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

  const recording = recorder.status === 'recording'

  return (
    <dialog
      ref={dialogRef}
      className="voice-sheet"
      aria-labelledby={titleId}
      onCancel={(event) => {
        // Flow may use Escape itself, so only the Cancel button closes the sheet.
        event.preventDefault()
      }}
    >
      <form
        className="voice-sheet-form"
        onSubmit={(event) => {
          event.preventDefault()
          void finish()
        }}
      >
        <header className="flow-head">
          <span className="flow-mic" aria-hidden="true">
            <Mic size={28} />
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
            <p className="recording-help">{t(device === 'mobile' ? 'flowMobile' : 'flowDesktop')}</p>
          </div>
        </header>

        <textarea
          ref={fieldRef}
          className="voice-field voice-textarea flow-field"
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
          <label className="voice-field-group">
            <span>{t('speakingLanguage')}</span>
            <select
              className="voice-field"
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
          <p className="recording-help">{t('flowLanguage')}</p>
          <label className="voice-check">
            <input type="checkbox" checked={saveVoice} disabled={finishing} onChange={(event) => setSaveVoice(event.target.checked)} />
            <span>{t('flowSaveVoice')}</span>
            {recording && (
              <span className="rec-wave" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
                <i />
              </span>
            )}
          </label>
          {saveVoice && recorder.status === 'unavailable' && (
            <p className="voice-note" role="status">
              {t('flowNoRecording')}
            </p>
          )}
          {saveVoice && recorder.error && (
            <p className="voice-note" role="status">
              {t(recorder.error)}
            </p>
          )}
        </div>

        <div className="voice-actions">
          <button type="button" className="voice-button" disabled={finishing} onClick={onCancel}>
            <X aria-hidden="true" size={22} />
            <span>{t('cancel')}</span>
          </button>
          <button type="submit" className="voice-button voice-primary" disabled={!text.trim() || finishing}>
            {settling || finishing ? <LoaderCircle className="spin" aria-hidden="true" size={22} /> : <Check aria-hidden="true" size={22} />}
            <span>{t('done')}</span>
          </button>
        </div>
      </form>
    </dialog>
  )
}
