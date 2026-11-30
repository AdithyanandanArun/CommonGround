import { Mic, Send, Square, Trash2, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { DraftResult, Language } from '../../shared/api'
import { samplePhrases } from '../../demo/family'
import { useGroup } from '../lib/context'
import { AudioButton } from './AudioButton'
import { ConfirmSheet } from './ConfirmSheet'
import { FlowSheet } from './FlowSheet'
import { useRecorder } from './useRecorder'
import { stopActiveSpeech } from './useSpeech'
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
  const [flowOpen, setFlowOpen] = useState(false)
  // Language chosen in the Wispr Flow sheet; applies to this message only.
  const [flowLanguage, setFlowLanguage] = useState<Language>()

  const starting = recorder.status === 'starting'
  const recording = recorder.status === 'recording'
  const transcriptionReady = state.integrations.some((integration) => (integration.id === 'sarvam' || integration.id === 'wispr') && integration.ready)
  const hasText = text.trim().length > 0
  const canSend = !starting && !busy && !preparing && (hasText || (transcriptionReady && (recording || recordingClip !== undefined)))

  function toggleMic() {
    // Without a transcription service, dictation goes through the Wispr Flow app.
    if (!transcriptionReady && !recording) {
      stopActiveSpeech()
      setFlowOpen(true)
      return
    }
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

  async function send(flowText?: string, flowAudio?: string) {
    if (preparingRef.current || busy) return
    preparingRef.current = true
    setPreparing(true)
    try {
      const typed = flowText ?? text.trim()
      const audio = flowText ? flowAudio : ((await recorder.stop()) ?? (await pendingClip.current) ?? recordingClip)
      setClip(audio)
      if (!typed && !(transcriptionReady && audio !== undefined)) return
      const outcome: { result?: DraftResult } = {}
      const ok = await run(async () => {
        outcome.result = await api.draft({ text: typed, language: flowLanguage ?? state.me.language, audioBase64: audio })
      })
      if (ok && outcome.result) setDraft(outcome.result)
    } finally {
      preparingRef.current = false
      setPreparing(false)
    }
  }

  function finishFlow(spoken: string, audio: string | undefined) {
    setFlowOpen(false)
    setText(spoken)
    setClip(audio)
    pendingClip.current = Promise.resolve(audio)
    void send(spoken, audio)
  }

  function finish() {
    recorder.cancel()
    setFlowLanguage(undefined)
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
      {!transcriptionReady && <p className="recording-help">{t('recordingHelp')}</p>}
      {preparing && <p role="status" className="recording-help">{t(hasText ? 'preparingAudio' : 'transcribing')}</p>}
      {recordingClip && preview?.clip === recordingClip && !preparing && <div className="recording-preview"><AudioButton src={preview.url} /><button type="button" className="icon-button" aria-label={t('discardRecording')} title={t('discardRecording')} onClick={() => { recorder.cancel(); setClip(undefined); pendingClip.current = Promise.resolve(undefined) }}><Trash2 aria-hidden="true" /></button></div>}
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

      {flowOpen && (
        <FlowSheet
          language={flowLanguage ?? state.me.language}
          onLanguage={setFlowLanguage}
          onCancel={() => setFlowOpen(false)}
          onDone={finishFlow}
        />
      )}
      {draft && <ConfirmSheet draft={draft} onDone={finish} />}
    </section>
  )
}
