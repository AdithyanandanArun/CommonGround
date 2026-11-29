import { Phone, PhoneIncoming, PhoneOff, Volume2 } from 'lucide-react'
import { useEffect, type KeyboardEvent } from 'react'
import type { CallStatus, CallView } from '../../shared/api'
import { Avatar } from '../components/Avatar'
import { speechLocales } from '../i18n'
import type { StringKey } from '../i18n/en'
import { useGroup } from '../lib/context'
import { localizedDecision } from '../lib/text'
import { useSpeech } from '../voice/useSpeech'

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#']

const STATUS: Record<CallStatus, StringKey> = {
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
  const { speak, stop } = useSpeech()
  const me = state.me
  const mine = state.calls.filter(
    (call) =>
      call.provider === 'simulated' &&
      (state.group.isDemo || me.isAdmin || call.memberId === me.id),
  )
  const answered = mine.find((call) => call.status === 'answered')
  const ringing = mine
    .filter((call) => call.status === 'ringing')
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))[0]
  const call = answered ?? ringing
  const person = (id: string) => state.members.find((member) => member.id === id)
  const language = (answered && person(answered.memberId)?.language) ?? me.language
  const prompt = answered?.prompt ?? ''

  useEffect(() => {
    if (prompt) speak(prompt, language)
    else stop()
  }, [answered?.id, prompt, language])

  function press(digit: string) {
    if (answered && !busy) void run(() => api.pressDigit(answered.id, digit))
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!KEYS.includes(event.key)) return
    event.preventDefault()
    press(event.key)
  }

  function decisionText(item: CallView): string {
    const decision = state.decisions.find((entry) => entry.id === item.decisionId)
    if (!decision) return ''
    if (decision.versions.at(-1)?.number === item.version) {
      return localizedDecision(decision, me.language).text
    }
    const original = decision.versions.find((entry) => entry.number === item.version)?.text ?? ''
    const message = state.messages.find((entry) => entry.text === original)
    return message?.translations[me.language] ?? original
  }

  const history = [...state.calls].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  return (
    <div className="stack">
      <section className="handset" aria-live="polite">
        {call ? (
          <>
            <Avatar id={call.memberId} name={person(call.memberId)?.name ?? '?'} />
            <p className="handset-name">{person(call.memberId)?.name}</p>
            <p className="handset-state">
              {answered ? <Phone aria-hidden="true" /> : <PhoneIncoming aria-hidden="true" />}
              {t(answered ? 'callAnswered' : 'incomingCall')}
            </p>
            {answered ? (
              <>
                <p className="handset-prompt" lang={language}>
                  {prompt}
                </p>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => speak(prompt, language)}
                >
                  <Volume2 aria-hidden="true" />
                  <span>{t('listen')}</span>
                </button>
                <div
                  className="keypad"
                  role="group"
                  aria-label={t('phone')}
                  onKeyDown={onKeyDown}
                >
                  {KEYS.map((digit) => (
                    <button
                      key={digit}
                      type="button"
                      disabled={busy}
                      onClick={() => press(digit)}
                    >
                      {digit}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            <div className="row">
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={() => void run(() => api.declineCall(call.id))}
              >
                <PhoneOff aria-hidden="true" />
                <span>{t('decline')}</span>
              </button>
              {!answered && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => void run(() => api.answerCall(call.id))}
                >
                  <Phone aria-hidden="true" />
                  <span>{t('answer')}</span>
                </button>
              )}
            </div>
          </>
        ) : (
          <p className="handset-state">
            <Phone aria-hidden="true" /> {t('noCalls')}
          </p>
        )}
      </section>

      {history.length > 0 && (
        <>
          <h3>{t('callHistory')}</h3>
          <ol className="stack plain">
            {history.map((item) => (
              <li key={item.id} className="card">
                <strong>{person(item.memberId)?.name}</strong>
                <p>{decisionText(item)}</p>
                <span className="muted">
                  {t(STATUS[item.status])} · {t('attempt')} {item.attempt} ·{' '}
                  {new Date(item.updatedAt).toLocaleTimeString(speechLocales[me.language], {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
      <p className="muted">{t('noProviderNote')}</p>
    </div>
  )
}
