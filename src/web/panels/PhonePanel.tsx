import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { Phone, PhoneIncoming, Volume2, VolumeX } from 'lucide-react'
import type { CallStatus, CallView } from '../../shared/api'
import { speechLocales } from '../i18n'
import type { StringKey } from '../i18n/en'
import { useGroup } from '../lib/context'
import { isPlanConfirmed } from '../lib/planNarrative'
import { localizedDecision } from '../lib/text'
import { useSpeech } from '../voice/useSpeech'
import './panels.css'

const KEYPAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#']
const KEYBOARD = new Set(KEYPAD)

const CALL_LABELS: Record<CallStatus, StringKey> = {
  queued: 'callQueued',
  ringing: 'callRinging',
  answered: 'callAnswered',
  acknowledged: 'callAcknowledged',
  objected: 'callObjected',
  no_answer: 'callNoAnswer',
  failed: 'callFailed',
  cancelled: 'callCancelled',
}

export function PhonePanel() {
  const { state, t, api, run, busy } = useGroup()
  const { speak, stop, speaking, available } = useSpeech()
  const spokeRef = useRef(false)
  const speechRef = useRef({ speak, stop })
  speechRef.current = { speak, stop }
  const headingId = useId()
  const me = state.me

  const people = [me, ...state.members.filter((m) => m.id !== me.id)]
  const personOf = (memberId: string) => people.find((p) => p.id === memberId)
  const nameOf = (memberId: string) => personOf(memberId)?.name ?? ''
  const languageOf = (memberId: string) => personOf(memberId)?.language ?? me.language

  const simulated = state.calls.filter(
    (c) =>
      c.provider === 'simulated' &&
      (state.group.isDemo || me.isAdmin || c.memberId === me.id),
  )
  const answered = simulated.find((c) => c.status === 'answered')
  const ringing = simulated
    .filter((c) => c.status === 'ringing')
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))[0]

  const answeredId = answered?.id
  const answeredPrompt = answered?.prompt ?? ''
  const answeredLanguage = answered ? languageOf(answered.memberId) : me.language

  useEffect(() => {
    if (!answeredId) {
      if (spokeRef.current) speechRef.current.stop()
      spokeRef.current = false
      return
    }
    spokeRef.current = true
    speechRef.current.speak(answeredPrompt, answeredLanguage)
  }, [answeredId, answeredPrompt, answeredLanguage])

  const decisionText = (decisionId: string, version: number, language: typeof me.language) => {
    const decision = state.decisions.find((d) => d.id === decisionId)
    if (!decision) return ''
    if (decision.versions.at(-1)?.number === version) return localizedDecision(decision, language).text
    const original = decision.versions.find((item) => item.number === version)?.text ?? ''
    const message = state.messages.find((item) => item.text === original)
    return message?.translations[language] ?? original
  }

  const formatTime = (iso: string) =>
    new Date(iso).toLocaleTimeString(speechLocales[me.language], { hour: '2-digit', minute: '2-digit' })

  const pressDigit = (callId: string, digit: string) => {
    void run(() => api.pressDigit(callId, digit))
  }

  const onKeypadKey = (event: KeyboardEvent<HTMLDivElement>, callId: string) => {
    if (!KEYBOARD.has(event.key)) return
    event.preventDefault()
    if (busy) return
    pressDigit(callId, event.key)
  }

  const history: CallView[] = [...state.calls].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  return (
    <section className="panel-root panel-phone" aria-labelledby={headingId}>
      <h2 id={headingId}>{t('phone')}</h2>
      <p className="panel-note">Up to date means the member has opened the latest messages. Listening, agreement and plan acknowledgement are separate. Calls below are simulated; no real phone call is placed.</p>
      <ul className="panel-list member-readiness">{state.members.map((member) => {
        const unread = member.unreadCount ?? 0
        const pending = state.decisions.filter((decision) => isPlanConfirmed(state, decision) && decision.unacknowledged.includes(member.id))
        const activeCall = state.calls.find((call) => call.memberId === member.id && ['queued', 'ringing', 'answered'].includes(call.status))
        const disabled = busy || member.id === me.id || !member.hasPhone || !member.callOpptIn || !pending.length || Boolean(activeCall)
        const reason = member.id === me.id ? 'This is you' : !member.hasPhone || !member.callOpptIn ? 'Calls not enabled by this member' : activeCall ? 'Call already in progress' : !pending.length ? 'No confirmed plan awaiting acknowledgement' : 'Start a simulated plan confirmation call'
        return <li className="panel-item member-readiness-row" key={member.id}><div><strong>{member.name}</strong><p className="panel-note">{member.online ? t('online') : 'Offline'} · {unread ? `${unread} unread` : 'Up to date'}</p><p className="panel-note">{pending.length ? `${pending.length} plan acknowledgement${pending.length === 1 ? '' : 's'} pending` : 'No plan acknowledgements pending'}</p><small>{reason}</small></div><button className="panel-button panel-button-quiet" title={reason} disabled={disabled} onClick={() => void run(() => api.callMember(member.id))}><Phone size={18} />{activeCall ? 'Calling…' : 'Call (demo)'}</button></li>
      })}</ul>
      <h3>{t('simulatedPhone')}</h3>

      <div className="panel-screen" aria-live="polite">
        {answered ? (
          <div className="panel-call-card panel-answered">
            <p className="panel-kicker">{t('callAnswered')}</p>
            <p className="panel-name">{nameOf(answered.memberId)}</p>
            <p className="panel-prompt" lang={speechLocales[answeredLanguage]}>
              {answered.prompt}
            </p>
            {available && (
              <div className="panel-actions">
                <button
                  type="button"
                  className="panel-button panel-button-quiet"
                  onClick={() => (speaking ? stop() : speak(answered.prompt, answeredLanguage))}
                >
                  {speaking ? <VolumeX size={22} aria-hidden="true" /> : <Volume2 size={22} aria-hidden="true" />}
                  <span>{speaking ? t('stop') : t('listen')}</span>
                </button>
              </div>
            )}
            <div
              className="panel-keypad"
              role="group"
              aria-label={t('simulatedPhone')}
              tabIndex={0}
              onKeyDown={(event) => onKeypadKey(event, answered.id)}
            >
              {KEYPAD.map((digit) => (
                <button
                  key={digit}
                  type="button"
                  className="panel-key"
                  disabled={busy}
                  onClick={() => pressDigit(answered.id, digit)}
                >
                  {digit}
                </button>
              ))}
            </div>
          </div>
        ) : ringing ? (
          <div className="panel-call-card panel-ringing">
            <PhoneIncoming size={28} aria-hidden="true" />
            <p className="panel-kicker">{t('incomingCall')}</p>
            <p className="panel-name">{nameOf(ringing.memberId)}</p>
            <div className="panel-actions">
              <button
                type="button"
                className="panel-button panel-button-primary"
                disabled={busy}
                onClick={() => void run(() => api.answerCall(ringing.id))}
              >
                {t('answer')}
              </button>
              <button
                type="button"
                className="panel-button panel-button-danger"
                disabled={busy}
                onClick={() => void run(() => api.declineCall(ringing.id))}
              >
                {t('decline')}
              </button>
            </div>
          </div>
        ) : (
          <p className="panel-note">
            <Phone size={20} aria-hidden="true" /> {t('noCalls')}
          </p>
        )}
      </div>

      <h3>{t('callHistory')}</h3>
      {history.length === 0 ? (
        <p className="panel-note">{t('noCalls')}</p>
      ) : (
        <ol className="panel-history">
          {history.map((call) => (
            <li key={call.id} className="panel-history-item">
              <p className="panel-item-name">{nameOf(call.memberId)}</p>
              <p>{decisionText(call.decisionId, call.version, me.language)}</p>
              <p className="panel-history-meta">
                {t('version')} {call.version} · {t(CALL_LABELS[call.status])} · {t('attempt')} {call.attempt} ·{' '}
                <time dateTime={call.updatedAt}>{formatTime(call.updatedAt)}</time>
              </p>
            </li>
          ))}
        </ol>
      )}

      <p className="panel-note">{t('noProviderNote')}</p>
    </section>
  )
}
