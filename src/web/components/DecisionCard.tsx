import { useEffect, useId, useState } from 'react'
import { ChevronDown, ChevronUp, History, KeyRound, Link2, PhoneCall } from 'lucide-react'
import type { DecisionView } from '../../shared/api'
import { AudioButton } from '../voice/AudioButton'
import { ListenButton } from '../voice/ListenButton'
import { useGroup } from '../lib/context'
import { localizedDecision } from '../lib/text'
import { canRequestDialInPin, dialInNumber, formatPinExpiry, pinIsCurrent, type IssuedDialInPin } from '../lib/dialIn'
import { speechLocales } from '../i18n'

type Props = { decision: DecisionView }

export function DecisionCard({ decision }: Props) {
  const { state, api, run, t, busy } = useGroup()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [issuedPin, setIssuedPin] = useState<IssuedDialInPin | null>(null)
  const [pinBusy, setPinBusy] = useState(false)
  const [pinError, setPinError] = useState('')
  const dialInHeadingId = useId()
  const dialInHelpId = useId()
  const version = decision.versions.at(-1)
  const number = dialInNumber(state)
  const canDialIn = canRequestDialInPin(decision, state.me.id)
  const showIssuedPin = pinIsCurrent(issuedPin, decision)
  const { text, language, translated } = localizedDecision(decision, state.me.language)
  const decisionName = (id: string) => {
    const item = state.decisions.find((entry) => entry.id === id)
    return item ? localizedDecision(item, state.me.language).text : ''
  }
  const recordings = state.messages.filter((message) => message.hasAudio && decision.messageIds.includes(message.id))
  const reasonText = (reason: string) => reason === 'objection' ? t('kindObject') : reason === 'withdrawn' ? t('statusWithdrawn') : reason
  const reason = version?.reason
  const showReason = Boolean(reason) && reason !== version?.text
  const reasonLabel = reason === 'objection' ? t('kindObject') : reason === 'withdrawn' ? t('statusWithdrawn') : t('reasonGiven')
  const memberName = (id: string) => state.members.find((member) => member.id === id)?.name ?? id
  const votes = version?.votes ?? []
  const agreed = votes.filter((vote) => vote.choice === 'agree')
  const objected = votes.filter((vote) => vote.choice === 'object')
  const silent = (version?.eligibleMemberIds ?? []).filter((id) => !votes.some((vote) => vote.memberId === id))
  const ownVote = votes.find((vote) => vote.memberId === state.me.id)?.choice
  const canVote = version?.eligibleMemberIds.includes(state.me.id) ?? false
  const heardIds = (version?.acknowledgements ?? []).map((item) => item.memberId)
  const heard = (version?.eligibleMemberIds ?? []).filter((id) => heardIds.includes(id))
  const notHeard = decision.unacknowledged
  const dependencies = decision.dependsOn.map((id) => state.decisions.find((item) => item.id === id)).filter((item): item is DecisionView => Boolean(item))
  const previousArrangement = decision.status === 'reopened' && version?.reason !== version?.text
  const statusKey = decision.status === 'agreed' ? 'statusAgreed' : decision.status === 'withdrawn' ? 'statusWithdrawn' : decision.status === 'reopened' ? 'statusReopened' : 'statusOpen'

  useEffect(() => {
    setIssuedPin(null)
    setPinError('')
  }, [decision.id, version?.number, decision.status, number, canDialIn])

  const requestPin = async () => {
    if (!version) return
    setPinBusy(true)
    setPinError('')
    try {
      const result = await api.dialInPin(decision.id)
      setIssuedPin({ ...result, version: version.number })
    } catch (error) {
      setPinError(error instanceof Error ? error.message : t('dialInFailed'))
    } finally {
      setPinBusy(false)
    }
  }

  return <article className={`decision-card status-${decision.status}`}>
    <div className="decision-heading"><span className={`status-badge badge-${decision.status}`}>{t(statusKey)}</span><span className="version-label">{t('version')} {version?.number ?? 1}</span></div>
    {previousArrangement && <p className="decision-context-label">{t('previousArrangement')}</p>}
    <p className={`decision-text ${previousArrangement ? 'superseded-text' : ''}`} lang={language}>{text}</p>
    {showReason && reason && <p className="decision-change-note"><strong>{reasonLabel}</strong>{reason !== 'objection' && reason !== 'withdrawn' ? `: ${reason}` : ''}</p>}
    {!translated && <span className="untranslated-tag">{t('untranslated')}</span>}
    {text && !previousArrangement && <div className="message-actions"><ListenButton text={decision.status === 'agreed' ? text : `${t('notDecidedYet')}. ${text}`} language={language} /></div>}
    <div className="vote-summary" aria-label={`${agreed.length} ${t('agreeCount')}, ${objected.length} ${t('objectCount')}, ${silent.length} ${t('silentCount')}`}>
      <VoterGroup label={t('agreeCount')} ids={agreed.map((vote) => vote.memberId)} memberName={memberName} />
      <VoterGroup label={t('objectCount')} ids={objected.map((vote) => vote.memberId)} memberName={memberName} />
      <VoterGroup label={t('silentCount')} ids={silent} memberName={memberName} />
    </div>
    {decision.status === 'agreed' && <div className="acknowledgement-summary">
      <VoterGroup label={t('heardBy')} ids={heard} memberName={memberName} />
      <VoterGroup label={t('notHeardBy')} ids={notHeard} memberName={memberName} />
    </div>}
    {!!(version?.affectedMemberIds.length) && <p className="detail-line"><strong>{t('affects')}:</strong> {version.affectedMemberIds.map(memberName).join(', ')}</p>}
    {dependencies.length > 0 && <p className="detail-line"><strong>{t('dependsOn')}:</strong> {dependencies.map((item) => decisionName(item.id)).join('; ')}</p>}
    {!!decision.waitingOn.length && <p className="detail-line"><strong>{t('waitingOn')}:</strong> {decision.waitingOn.map(decisionName).join('; ')}</p>}
    <div className="decision-actions">
      {decision.status !== 'withdrawn' && <>
        <button type="button" className={`button vote-button ${ownVote === 'agree' ? 'selected' : ''}`} aria-pressed={ownVote === 'agree'} disabled={busy || !canVote || ownVote === 'agree'} onClick={() => void run(() => api.vote(decision.id, 'agree', version?.number ?? 1))}>{t('agree')}</button>
        <button type="button" className={`button vote-button ${ownVote === 'object' ? 'selected' : ''}`} aria-pressed={ownVote === 'object'} disabled={busy || !canVote || ownVote === 'object'} onClick={() => void run(() => api.vote(decision.id, 'object', version?.number ?? 1))}>{t('object')}</button>
      </>}
      {decision.status === 'agreed' && decision.unacknowledged.includes(state.me.id) && version && <button type="button" className="button button-primary" onClick={() => void run(() => api.acknowledge(decision.id, version.number))}>{t('acknowledge')}</button>}
      {state.me.id === decision.authorId && decision.status !== 'withdrawn' && <button type="button" className="button button-warn" onClick={() => void run(() => api.withdraw(decision.id, 'withdrawn'))}>{t('withdraw')}</button>}
    </div>
    {canDialIn && number && <section className="dial-in" aria-labelledby={dialInHeadingId}>
      <h3 className="dial-in-title" id={dialInHeadingId}><PhoneCall aria-hidden="true" />{t('dialInTitle')}</h3>
      <p className="dial-in-help" id={dialInHelpId}>{t('dialInHelp')}</p>
      <p className="dial-in-row"><span>{t('dialInNumber')}</span><a href={`tel:${number}`}>{number}</a></p>
      {showIssuedPin && issuedPin ? <div className="dial-in-pin">
        <div role="status" aria-live="polite">
          <p className="dial-in-row"><span>{t('dialInPin')}</span><strong className="dial-in-pin-code">{issuedPin.pin}</strong></p>
          <p className="dial-in-row"><span>{t('dialInExpires')}</span><time dateTime={issuedPin.expiresAt}>{formatPinExpiry(issuedPin.expiresAt, speechLocales[state.me.language])}</time></p>
        </div>
        <p className="dial-in-note">{t('dialInPinNote')}</p>
        <button type="button" className="text-button dial-in-again" disabled={pinBusy} onClick={() => void requestPin()}>{pinBusy ? t('dialInRequesting') : t('dialInAgain')}</button>
      </div> : <button type="button" className="button dial-in-button" disabled={pinBusy} aria-describedby={dialInHelpId} onClick={() => void requestPin()}>
        <KeyRound aria-hidden="true" />{pinBusy ? t('dialInRequesting') : t('dialInGetPin')}
      </button>}
      {pinError && <p className="alert-banner dial-in-error" role="alert">{pinError}</p>}
    </section>}
    {recordings.length > 0 && <div className="recording-links"><strong><Link2 aria-hidden="true" />{t('original')}:</strong>{recordings.map((message) => <AudioButton key={message.id} src={api.audioUrl(message.id)} />)}</div>}
    <button type="button" className="history-toggle" aria-expanded={historyOpen} onClick={() => setHistoryOpen((open) => !open)}>{historyOpen ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}<History aria-hidden="true" />{t('history')}</button>
    {historyOpen && <ol className="history-list">{decision.versions.map((item) => <li key={item.number}><strong>{t('version')} {item.number}:</strong> {item.text}{item.reason && <span className="history-reason">{reasonText(item.reason)}</span>}</li>)}</ol>}
  </article>
}

function VoterGroup({ label, ids, memberName }: { label: string; ids: string[]; memberName: (id: string) => string }) {
  return <div className="voter-group"><strong>{label} <span>{ids.length}</span></strong>{ids.length > 0 && <ul className="voter-list">{ids.map((id) => <li key={id}><span className="avatar" aria-hidden="true">{memberName(id).slice(0, 1)}</span><span>{memberName(id)}</span></li>)}</ul>}</div>
}
