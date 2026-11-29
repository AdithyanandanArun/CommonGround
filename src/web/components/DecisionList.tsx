import { CircleCheck } from 'lucide-react'
import { useGroup } from '../lib/context'
import { needsAnswer } from '../lib/text'
import { DecisionCard } from './DecisionCard'

const ORDER = ['reopened', 'open', 'agreed', 'withdrawn']

export function DecisionList() {
  const { state, t } = useGroup()
  const sorted = [...state.decisions].sort(
    (a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status),
  )
  const mine = sorted.filter((decision) => needsAnswer(decision, state.me.id))
  const rest = sorted.filter((decision) => !mine.includes(decision))

  if (sorted.length === 0) return <p className="empty">{t('noDecisions')}</p>

  return (
    <div className="decision-list">
      {mine.length > 0 ? (
        <h2 className="list-title">
          {t('needsYou')} <span className="badge">{mine.length}</span>
        </h2>
      ) : (
        <p className="up-to-date">
          <CircleCheck aria-hidden="true" /> {t('upToDate')}
        </p>
      )}
      {mine.map((decision) => (
        <DecisionCard key={decision.id} decision={decision} />
      ))}
      {rest.length > 0 && <h2 className="list-title">{t('otherDecisions')}</h2>}
      {rest.map((decision) => (
        <DecisionCard key={decision.id} decision={decision} />
      ))}
    </div>
  )
}
