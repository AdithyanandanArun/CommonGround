import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Check, CircleStop, LoaderCircle, Mic, Play, Send, Square, X } from 'lucide-react'
import type { SpokenPart } from '../lib/plan'
import { useGroup } from '../lib/context'
import {
  isTargetCurrent,
  parseCommand,
  remainingAcknowledgements,
  respond,
  submitAcknowledgement,
  type Command,
  type Target,
  type TargetKey,
} from '../lib/voiceConsole'
import { useRecorder } from './useRecorder'
import { stopActiveSpeech, useSpeech } from './useSpeech'
import './voice.css'
import './voiceConsole.css'

const MAX_SECONDS = 15
const PHRASES: { command: Command; phrase: string }[] = [
  { command: 'plan', phrase: 'What is the plan' },
  { command: 'changes', phrase: 'What changed' },
  { command: 'attention', phrase: 'What needs my attention' },
]

const say = (text: string): SpokenPart => ({ text, language: 'en' })
const snapshot = (target: Target | undefined): TargetKey | undefined => (target ? { decisionId: target.decisionId, version: target.version } : undefined)

/** Launcher row shown in the conversation view. Opening the console starts nothing by itself. */
export function VoiceConsole() {
  const { t } = useGroup()
  const [open, setOpen] = useState(false)
  const launcherRef = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open) {
      wasOpen.current = true
      return
    }
    // Return focus to the launcher once the modal dialog has been removed.
    if (wasOpen.current) {
      wasOpen.current = false
      launcherRef.current?.focus()
    }
  }, [open])
  return (
    <>
      <div className="voice-console-launch">
        <button ref={launcherRef} type="button" className="voice-console-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <Mic aria-hidden="true" size={20} />
          <span className="vc-launch-title">{t('voiceConsole')}</span>
          <span className="vc-launch-hint">{t('voiceConsoleHint')}</span>
        </button>
      </div>
      {open && <VoiceConsolePanel onClose={() => setOpen(false)} />}
    </>
  )
}

/** The modal console. Mounted only while open, so previousVisit is frozen for the session and unmounting cleans up. */
export function VoiceConsolePanel({ onClose }: { onClose: () => void }) {
  const { state, api, t, run, busy, previousVisit } = useGroup()
  const [visit] = useState(previousVisit)
  const recorder = useRecorder(MAX_SECONDS)
  const speech = useSpeech()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const latest = useRef(state)
  latest.current = state

  const [pending, setPendingState] = useState<Target>()
  const pendingRef = useRef<Target | undefined>(undefined)
  const [heard, setHeard] = useState<string>()
  const [reply, setReply] = useState<SpokenPart[]>([])
  const [typed, setTyped] = useState('')
  const [transcribing, setTranscribing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [transcriptionError, setTranscriptionError] = useState<string>()
  const [finished, setFinished] = useState(0)
  const finishedRef = useRef<Target | undefined>(undefined)
  const confirmingRef = useRef(false)
  const closedRef = useRef(false)
  const generation = useRef(0)
  const abortRef = useRef<AbortController | undefined>(undefined)
  const recordingExpected = useRef<TargetKey | undefined>(undefined)
  const stoppingRef = useRef(false)
  const previousStatus = useRef(recorder.status)

  const transcriptionReady = state.integrations.some((integration) => (integration.id === 'sarvam' || integration.id === 'wispr') && integration.ready)
  const recording = recorder.status === 'recording'
  const starting = recorder.status === 'starting'
  // Other controls wait while the mic is open, so replies never play into a recording.
  const locked = busy || transcribing || confirming || recording || starting
  const micDisabled = !transcriptionReady || locked

  function setPending(next: Target | undefined) {
    pendingRef.current = next
    setPendingState(next)
  }

  function show(parts: SpokenPart[]) {
    setReply(parts)
    speech.speakParts(parts)
  }

  async function confirmTarget(target: Target) {
    confirmingRef.current = true
    setConfirming(true)
    const outcome = await submitAcknowledgement(api, run, target)
    confirmingRef.current = false
    setConfirming(false)
    if (closedRef.current) return
    if (outcome.acknowledged) {
      finishedRef.current = target
      setFinished((count) => count + 1)
      return
    }
    show([say(`Not confirmed: ${outcome.error}. Ask what needs my attention to check again.`)])
  }

  // Every input (voice, typed, button) goes through this one path.
  function dispatch(command: Command | undefined, said: string, expected?: TargetKey) {
    const result = respond({ command, state: latest.current, previousVisit: visit, pending: pendingRef.current, expected })
    setPending(result.pending)
    setHeard(said)
    setReply(result.reply)
    if (result.acknowledge) {
      void confirmTarget(result.acknowledge)
      return
    }
    speech.speakParts(result.reply)
  }

  async function transcribe(audio: Promise<string | undefined>, expected: TargetKey | undefined) {
    const current = ++generation.current
    const controller = new AbortController()
    abortRef.current?.abort()
    abortRef.current = controller
    setTranscribing(true)
    setTranscriptionError(undefined)
    try {
      const clip = await audio
      if (closedRef.current || current !== generation.current || !clip) return
      const result = await api.transcribe({ language: 'en', audioBase64: clip }, controller.signal)
      if (closedRef.current || current !== generation.current) return
      const text = result.text.trim()
      dispatch(parseCommand(text), text, expected)
    } catch (reason) {
      if (closedRef.current || current !== generation.current || controller.signal.aborted) return
      setTranscriptionError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (abortRef.current === controller) abortRef.current = undefined
      if (current === generation.current) setTranscribing(false)
    }
  }

  function startRecording() {
    if (micDisabled) return
    stopActiveSpeech()
    generation.current += 1
    abortRef.current?.abort()
    setTranscribing(false)
    setTranscriptionError(undefined)
    recordingExpected.current = snapshot(pendingRef.current)
    void recorder.start()
  }

  function stopRecording() {
    if (!recording || stoppingRef.current) return
    stoppingRef.current = true
    void transcribe(recorder.stop(), recordingExpected.current)
  }

  function runTyped(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = typed.trim()
    if (!text || locked) return
    setTyped('')
    dispatch(parseCommand(text), text, snapshot(pendingRef.current))
  }

  function runButton(command: Command, phrase: string) {
    if (locked) return
    dispatch(command, phrase, snapshot(pendingRef.current))
  }

  // Dialog lifecycle: open once; closing or unmounting aborts work, stops speech and discards the recording.
  useEffect(() => {
    closedRef.current = false
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => {
      closedRef.current = true
      generation.current += 1
      abortRef.current?.abort()
      stopActiveSpeech()
      if (dialog?.open) dialog.close()
    }
  }, [])

  // Recording that ends without the member tapping stop (time cap, or a recorder failure) is submitted once.
  useEffect(() => {
    const before = previousStatus.current
    previousStatus.current = recorder.status
    if (before !== 'recording' || recorder.status !== 'idle') return
    if (stoppingRef.current) {
      stoppingRef.current = false
      return
    }
    void transcribe(recorder.stop(), recordingExpected.current)
  }, [recorder.status])

  // Show the fresh remaining count once a successful acknowledgement has reached the state.
  useEffect(() => {
    const target = finishedRef.current
    if (!target) return
    finishedRef.current = undefined
    const remaining = remainingAcknowledgements(state, target.decisionId)
    const tail = remaining === 0
      ? 'Nothing else is waiting for your acknowledgement.'
      : remaining === 1
        ? 'One more decision is waiting for your acknowledgement.'
        : `${remaining} more decisions are waiting for your acknowledgement.`
    show([say('Acknowledged '), { text: `"${target.text}"`, language: target.language }, say(`, version ${target.version}. ${tail}`)])
  }, [finished, state])

  // A pending target that stops being current is cleared, never acknowledged.
  useEffect(() => {
    const target = pendingRef.current
    if (!target || confirmingRef.current || isTargetCurrent(state, target)) return
    setPending(undefined)
    show([say('That decision has changed, so nothing was confirmed. Ask what needs my attention again.')])
  }, [state])

  const micLabel = starting
    ? t('startingMicrophone')
    : recording
      ? `${t('recording')} ${recorder.seconds}s · ${t('stop')}`
      : transcribing
        ? t('vcTranscribing')
        : t('tapToSpeak')
  const micIcon = recording
    ? <Square aria-hidden="true" size={24} />
    : starting || transcribing
      ? <LoaderCircle className="spin" aria-hidden="true" size={24} />
      : <Mic aria-hidden="true" size={24} />

  return (
    <dialog ref={dialogRef} className="voice-console" aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose() }}>
      <div className="vc-body">
        <header className="vc-head">
          <h2 id={titleId}>{t('voiceConsole')}</h2>
          <button type="button" className="icon-button" aria-label={t('voiceConsoleClose')} title={t('voiceConsoleClose')} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </header>
        <p className="vc-intro">{t('voiceConsoleIntro')}</p>

        {!transcriptionReady && <p className="voice-note" role="status">{t('vcVoiceNotSetUp')}</p>}
        {recorder.status === 'unavailable' && <p className="voice-note" role="status">{t('microphoneBlocked')}</p>}
        {recorder.error && <p className="voice-note" role="alert">{t(recorder.error)}</p>}
        {transcriptionError && <p className="voice-note" role="alert">{transcriptionError}</p>}
        {(!speech.available || speech.error) && <p className="voice-note" role="status">{t(!speech.available ? 'voiceUnavailable' : speech.error ?? 'speechFailed')}</p>}

        <div className="voice-actions">
          <button
            type="button"
            className={recording ? 'voice-mic voice-mic-on' : 'voice-mic'}
            disabled={!recording && micDisabled}
            aria-pressed={recording}
            onClick={recording ? stopRecording : startRecording}
          >
            {micIcon}
            {recording && <span className="rec-wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>}
            <span>{micLabel}</span>
          </button>
        </div>

        {heard !== undefined && <p className="vc-said"><strong>{t('vcYouSaid')}</strong> <span>{heard || '…'}</span></p>}

        <section className="vc-reply" aria-label={t('vcReplyLabel')}>
          <p className="vc-reply-text" aria-live="polite">
            {reply.map((part, index) => <span key={index} lang={part.language}>{part.text} </span>)}
          </p>
          <div className="vc-speech-actions">
            <button type="button" className="voice-button" disabled={reply.length === 0 || !speech.available} onClick={() => speech.speakParts(reply)}>
              <Play aria-hidden="true" size={18} />
              <span>{t('vcReplay')}</span>
            </button>
            <button type="button" className="voice-button" disabled={!speech.speaking && !speech.loading} onClick={() => stopActiveSpeech()}>
              <CircleStop aria-hidden="true" size={18} />
              <span>{t('vcStopSpeech')}</span>
            </button>
          </div>
          {speech.loading && <p className="recording-help" role="status">{t('generatingAudio')}</p>}
          {confirming && <p className="recording-help" role="status">{t('vcConfirming')}</p>}
        </section>

        {pending && (
          <section className="vc-target" aria-label={t('vcWaitingTarget')}>
            <p className="vc-target-label">{t('vcWaitingTarget')} · {t('version')} {pending.version}</p>
            <p className="vc-target-text" lang={pending.language}>{pending.text}</p>
            <p className="vc-target-state">{t('vcNotConfirmed')}</p>
            <div className="voice-actions">
              <button type="button" className="voice-button voice-primary" disabled={locked} onClick={() => runButton('confirm', 'confirm')}>
                <Check aria-hidden="true" size={18} />
                <span>{t('vcConfirmTarget')}</span>
              </button>
              <button type="button" className="voice-button" disabled={locked} onClick={() => runButton('cancel', 'cancel')}>
                <X aria-hidden="true" size={18} />
                <span>{t('cancel')}</span>
              </button>
            </div>
          </section>
        )}

        <section className="vc-commands" aria-label={t('vcCommandsLabel')}>
          <p className="vc-label">{t('vcCommandsLabel')}</p>
          <div className="vc-command-list">
            {PHRASES.map(({ command, phrase }) => (
              <button key={command} type="button" className="voice-chip" disabled={locked} onClick={() => runButton(command, phrase)}>{phrase}</button>
            ))}
          </div>
        </section>

        <form className="vc-typed" onSubmit={runTyped}>
          <label className="voice-field-group">
            <span>{t('vcTypedLabel')}</span>
            <input className="voice-field" value={typed} disabled={locked} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(event) => setTyped(event.target.value)} />
          </label>
          <button type="submit" className="voice-button voice-primary" disabled={locked || typed.trim() === ''}>
            <Send aria-hidden="true" size={18} />
            <span>{t('vcTypedSubmit')}</span>
          </button>
        </form>
      </div>
    </dialog>
  )
}
