import type { DecisionView } from '../../shared/api'
import { useGroup } from '../lib/context'
import { DecisionCard } from './DecisionCard'

export function DecisionList() {
  const { state, t } = useGroup()
  const order: DecisionView['status'][] = ['reopened', 'open', 'agreed', 'withdrawn']
  const decisions = [...state.decisions].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))
  return <div className="decision-list">{decisions.length ? decisions.map((decision) => <DecisionCard key={decision.id} decision={decision} />) : <p className="empty-state">{t('noDecisions')}</p>}</div>
}
