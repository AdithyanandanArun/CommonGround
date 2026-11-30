import { Check, X } from 'lucide-react'
import type { MessageView } from '../../shared/api'
import { useGroup } from '../lib/context'

export function MessageResponses({ message }: { message: MessageView }) {
  const { state, api, run, busy, t } = useGroup()
  if (!['question', 'proposal', 'commitment', 'constraint', 'change'].includes(message.kind)) return null
  const decision = state.decisions.find((entry) => entry.id === message.decisionId)
  const version = decision?.versions.at(-1)
  const stale = Boolean(decision && (decision.status === 'withdrawn' || version?.text !== message.text))
  const votes = decision ? stale ? [] : version?.votes ?? [] : message.responses ?? []
  const own = votes.find((vote) => vote.memberId === state.me.id)?.choice
  const eligible = !decision || Boolean(version?.eligibleMemberIds.includes(state.me.id))
  const name = (id: string) => state.members.find((member) => member.id === id)?.name ?? ''
  const agree = votes.filter((vote) => vote.choice === 'agree')
  const disagree = votes.filter((vote) => vote.choice === 'object')
  const respond = (choice: 'agree' | 'object') => void run(() => api.respondToMessage(message.id, choice, decision?.id, version?.number))
  return <section className="message-responses" aria-label="Responses">
    <div className="message-response-actions">
      <button className={`button ${own === 'agree' ? 'selected' : ''}`} aria-pressed={own === 'agree'} disabled={busy || stale || !eligible || own === 'agree'} onClick={() => respond('agree')}><Check size={16} />{t('agree')} <span>{agree.length}</span></button>
      <button className={`button ${own === 'object' ? 'selected' : ''}`} aria-pressed={own === 'object'} disabled={busy || stale || !eligible || own === 'object'} onClick={() => respond('object')}><X size={16} />{t('object')} <span>{disagree.length}</span></button>
    </div>
    {(agree.length > 0 || disagree.length > 0) && <p className="panel-note">{agree.length > 0 && `${t('agree')}: ${agree.map((vote) => name(vote.memberId)).join(', ')}`}{agree.length > 0 && disagree.length > 0 && ' · '}{disagree.length > 0 && `${t('object')}: ${disagree.map((vote) => name(vote.memberId)).join(', ')}`}</p>}
    {stale ? <p className="panel-note">This arrangement changed. Respond to the latest plan in Decisions.</p> : !decision ? <p className="panel-note">Your reply appears in Decisions. Replies to questions do not confirm a plan.</p> : null}
  </section>
}
