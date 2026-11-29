import { Check, Ear, Hourglass, ThumbsDown, ThumbsUp } from 'lucide-react'
import { useId } from 'react'
import type { DecisionView } from '../../shared/api'
import type { StringKey } from '../i18n/en'
import { useGroup } from '../lib/context'
import { localizedDecision } from '../lib/text'
import { AudioButton } from '../voice/AudioButton'
import { ListenButton } from '../voice/ListenButton'
import { Avatar } from './Avatar'

const STATUS: Record<DecisionView['status'], StringKey> = {
  open: 'statusOpen',
  agreed: 'statusAgreed',
  reopened: 'statusReopened',
  withdrawn: 'statusWithdrawn',
}

export function DecisionCard({ decision }: { decision: DecisionView }) {
  const { state, api, run, t, busy } = useGroup()
  const titleId = useId()
  const version = decision.versions.at(-1)
  if (!version) return null

  const { text, language, translated } = localizedDecision(decision, state.me.language)
  const person = (id: string) => state.members.find((member) => member.id === id)?.name ?? '?'
  const name = (id: string) => {
    const item = state.decisions.find((entry) => entry.id === id)
    return item ? localizedDecision(item, state.me.language).text : ''
  }
  const voteOf = (id: string) => version.votes.find((vote) => vote.memberId === id)?.choice
  const eligible = version.eligibleMemberIds
  const agreed = version.votes.filter((vote) => vote.choice === 'agree').length
  const heard = version.acknowledgements.length
  const myVote = voteOf(state.me.id)
  const canVote = decision.status !== 'withdrawn' && eligible.includes(state.me.id)
  const undecided = decision.status === 'open' || decision.status === 'reopened'
  const unheard = decision.status === 'agreed' && decision.unacknowledged.includes(state.me.id)
  const recordings = state.messages.filter(
    (message) => message.hasAudio && decision.messageIds.includes(message.id),
  )
  const reason = (value: string) =>
    value === 'objection'
      ? t('kindObject')
      : value === 'withdrawn'
        ? t('statusWithdrawn')
        : value

  const vote = (choice: 'agree' | 'object') =>
    void run(() => api.vote(decision.id, choice, version.number))

  const voteButtons = (
    <div className="row">
      <button
        type="button"
        className={myVote === 'agree' ? 'btn btn-quiet is-chosen' : 'btn btn-primary'}
        aria-pressed={myVote === 'agree'}
        disabled={busy || myVote === 'agree'}
        onClick={() => vote('agree')}
      >
        <ThumbsUp aria-hidden="true" />
        <span>{t('agree')}</span>
      </button>
      <button
        type="button"
        className={myVote === 'object' ? 'btn btn-quiet is-chosen' : 'btn btn-danger'}
        aria-pressed={myVote === 'object'}
        disabled={busy || myVote === 'object'}
        onClick={() => vote('object')}
      >
        <ThumbsDown aria-hidden="true" />
        <span>{t('object')}</span>
      </button>
    </div>
  )

  return (
    <article className={`decision is-${decision.status}`} aria-labelledby={titleId}>
      <div className="decision-top">
        <span className={`status is-${decision.status}`}>{t(STATUS[decision.status])}</span>
        <ListenButton text={text} language={language} />
      </div>
      <h3 id={titleId} className="decision-title" lang={language}>
        {text}
      </h3>
      {!translated && <span className="tag">{t('untranslated')}</span>}

      <div className="decision-progress">
        <div className="avatars">
          {eligible.map((id) => (
            <Avatar
              key={id}
              id={id}
              name={person(id)}
              state={voteOf(id) ?? 'silent'}
            />
          ))}
        </div>
        <span className="count">
          {agreed}/{eligible.length} {t('agreeCount')}
        </span>
        {decision.status === 'agreed' && (
          <span className="count">
            <Ear aria-hidden="true" /> {heard}/{eligible.length} {t('heardCount')}
          </span>
        )}
      </div>

      {decision.waitingOn.length > 0 && (
        <p className="waiting">
          <Hourglass aria-hidden="true" />
          <span>
            {t('waitingOn')}: {decision.waitingOn.map(name).join('; ')}
          </span>
        </p>
      )}

      {undecided && canVote && voteButtons}
      {unheard && (
        <button
          type="button"
          className="btn btn-primary btn-wide"
          disabled={busy}
          onClick={() => void run(() => api.acknowledge(decision.id, version.number))}
        >
          <Check aria-hidden="true" />
          <span>{t('acknowledge')}</span>
        </button>
      )}

      <details className="decision-details">
        <summary>{t('moreDetails')}</summary>
        <dl>
          {(
            [
              ['agreeCount', eligible.filter((id) => voteOf(id) === 'agree').map(person)],
              ['objectCount', eligible.filter((id) => voteOf(id) === 'object').map(person)],
              ['silentCount', eligible.filter((id) => !voteOf(id)).map(person)],
              [
                'heardBy',
                decision.status === 'agreed'
                  ? version.acknowledgements.map((entry) => person(entry.memberId))
                  : [],
              ],
              [
                'notHeardBy',
                decision.status === 'agreed' ? decision.unacknowledged.map(person) : [],
              ],
              ['affects', version.affectedMemberIds.map(person)],
              ['dependsOn', decision.dependsOn.map(name)],
            ] as [StringKey, string[]][]
          )
            .filter(([, values]) => values.length > 0)
            .map(([label, values]) => (
              <div key={label}>
                <dt>{t(label)}</dt>
                <dd>{values.join(', ')}</dd>
              </div>
            ))}
        </dl>
        {recordings.map((message) => (
          <AudioButton key={message.id} src={api.audioUrl(message.id)} />
        ))}
        {decision.versions.length > 1 && (
          <>
            <h4>{t('history')}</h4>
            <ol className="history">
              {decision.versions.map((item) => (
                <li key={item.number}>
                  {item.text}
                  {item.reason && <span className="muted"> {reason(item.reason)}</span>}
                </li>
              ))}
            </ol>
          </>
        )}
        {!undecided && canVote && voteButtons}
        {(state.me.id === decision.authorId || state.me.isAdmin) &&
          decision.status !== 'withdrawn' && (
            <button
              type="button"
              className="btn btn-danger btn-wide"
              disabled={busy}
              onClick={() => void run(() => api.withdraw(decision.id, 'withdrawn'))}
            >
              {t('withdraw')}
            </button>
          )}
      </details>
    </article>
  )
}
