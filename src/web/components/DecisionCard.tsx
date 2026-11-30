import { Check, ChevronDown, ChevronUp, Headphones } from 'lucide-react'
import { useState } from 'react'
import type { DecisionView } from '../../shared/api'
import { AudioButton } from '../voice/AudioButton'
import { ListenButton } from '../voice/ListenButton'
import { useGroup } from '../lib/context'
import { currentDecisionText, localizedDecision } from '../lib/text'
import { isPlanConfirmed } from '../lib/planNarrative'

export function DecisionCard({ decision }: { decision: DecisionView }) {
  const { state, api, run, t, busy } = useGroup()
  const [historyOpen, setHistoryOpen] = useState(false)
  const version = decision.versions.at(-1)
  const { text, language, translated, authorName } = currentDecisionText(decision, state.me.language, state)
  const confirmed = isPlanConfirmed(state, decision)
  const name = (id: string) => [...state.members,...(state.formerMembers ?? [])].find((member) => member.id === id)?.name ?? id
  const votes = version?.votes ?? []
  const agreed = votes.filter((vote) => vote.choice === 'agree').map((vote) => vote.memberId)
  const objected = votes.filter((vote) => vote.choice === 'object').map((vote) => vote.memberId)
  const silent = (version?.eligibleMemberIds ?? []).filter((id) => !votes.some((vote) => vote.memberId === id))
  const ownVote = votes.find((vote) => vote.memberId === state.me.id)?.choice
  const canVote = version?.eligibleMemberIds.includes(state.me.id) ?? false
  const recordings = state.messages.filter((message) => message.hasAudio && decision.messageIds.includes(message.id))
  const oldArrangement = decision.status === 'reopened' && version?.reason !== version?.text
  const statusKey = confirmed ? 'statusAgreed' : decision.status === 'withdrawn' ? 'statusWithdrawn' : decision.status === 'reopened' || decision.status === 'agreed' ? 'statusReopened' : 'statusOpen'
  const reason = (value: string) => value === 'objection' ? t('kindObject') : value === 'withdrawn' ? t('statusWithdrawn') : value
  return <article className={`decision-card simple-decision status-${decision.status}`}>
    <div className="decision-heading"><span className={`status-badge badge-${confirmed ? 'agreed' : decision.status === 'agreed' ? 'reopened' : decision.status}`}>{confirmed && <Check size={14} aria-hidden="true" />}{t(statusKey)}</span>{authorName && <span className="decision-byline">{authorName}</span>}</div>
    {oldArrangement && <p className="decision-context-label">{t('previousArrangement')}</p>}
    <h3 className={`decision-text ${oldArrangement ? 'superseded-text' : ''}`} lang={language}>{text}</h3>
    {oldArrangement && version?.reason && <p className="decision-change-note">{reason(version.reason)}</p>}
    <div className="decision-consensus"><strong>{agreed.length}/{version?.eligibleMemberIds.length ?? 0} {t('agreeCount')}</strong>{agreed.length > 0 && <span>{agreed.map(name).join(', ')}</span>}</div>
    {objected.length > 0 && <p className="decision-objections">{t('object')}: {objected.map(name).join(', ')}</p>}
    {silent.length > 0 && <p className="decision-waiting">{t('silentCount')}: {silent.map(name).join(', ')}</p>}
    {!translated && <p className="panel-note">{t('untranslated')}</p>}
    <div className="decision-main-actions">
      {text && translated && !oldArrangement && <ListenButton text={confirmed ? `${t('statusAgreed')}. ${text}` : `${t('notDecidedYet')}. ${text}`} language={language} />}
      {decision.status !== 'withdrawn' && <div className="decision-actions">
        <button type="button" className={`button vote-button ${ownVote === 'agree' ? 'selected' : ''}`} aria-pressed={ownVote === 'agree'} disabled={busy || !canVote || ownVote === 'agree'} onClick={() => void run(() => api.vote(decision.id, 'agree', version?.number ?? 1))}>{ownVote === 'agree' && <Check size={16} aria-hidden="true" />}{t('agree')}</button>
        <button type="button" className={`button vote-button ${ownVote === 'object' ? 'selected' : ''}`} aria-pressed={ownVote === 'object'} disabled={busy || !canVote || ownVote === 'object'} onClick={() => void run(() => api.vote(decision.id, 'object', version?.number ?? 1))}>{t('object')}</button>
      </div>}
    </div>
    {confirmed && decision.unacknowledged.includes(state.me.id) && version && <button type="button" className="text-button acknowledge-plan" disabled={busy} onClick={() => void run(() => api.acknowledge(decision.id, version.number))}><Headphones size={16} aria-hidden="true" />{t('acknowledge')}</button>}
    <details className="decision-more"><summary>{t('detailsRecordings')}</summary>
      <dl className="decision-metadata">
        <div><dt>{t('version')}</dt><dd>{version?.number ?? 1}</dd></div>
        {!!version?.affectedMemberIds.length && <div><dt>{t('affects')}</dt><dd>{version.affectedMemberIds.map(name).join(', ')}</dd></div>}
        {!!decision.dependsOn.length && <div><dt>{t('dependsOn')}</dt><dd>{decision.dependsOn.map((id) => { const item = state.decisions.find((entry) => entry.id === id); return item ? localizedDecision(item, state.me.language).text : '' }).join('; ')}</dd></div>}
        {confirmed && <div><dt>{t('acknowledgedBy')}</dt><dd>{version?.acknowledgements.map((entry) => name(entry.memberId)).join(', ') || t('nobodyYet')}</dd></div>}
      </dl>
      {recordings.length > 0 && <div className="decision-recordings">{recordings.map((message) => <AudioButton key={message.id} src={api.audioUrl(message.id)} label={`${name(message.memberId)}’s recording`} />)}</div>}
      <button type="button" className="history-toggle" aria-expanded={historyOpen} onClick={() => setHistoryOpen(!historyOpen)}>{historyOpen ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}{t('history')}</button>
      {historyOpen && <ol className="history-list">{decision.versions.map((item) => <li key={item.number}><strong>{t('version')} {item.number}:</strong> {item.text}{item.reason && <span className="history-reason">{reason(item.reason)}</span>}</li>)}</ol>}
      {state.me.id === decision.authorId && decision.status !== 'withdrawn' && <button type="button" className="text-button withdraw-plan" disabled={busy} onClick={() => void run(() => api.withdraw(decision.id, 'withdrawn'))}>{t('withdraw')}</button>}
    </details>
  </article>
}
