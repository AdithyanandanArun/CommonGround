import { DecisionList } from '../components/DecisionList'
import { useGroup } from '../lib/context'
import { buildPlan } from '../lib/plan'

export function DecisionsPanel() {
  const { state, t } = useGroup()
  const plan = buildPlan(state)
  return <section className="panel-root center-decisions">
    <h2>{t('commonDecisions')}</h2>
    <section className="panel-section current-plan-details" aria-label={t('readPlan')}>
      <h3>{t('readPlan')}</h3>
      <p className="panel-note">{t('planFor')} {state.group.name}</p>
      {plan.sections.length ? plan.sections.map((section) => <div className="recap-section" key={section.title}>
        <h4>{section.title}</h4>
        <ul>{section.items.map((item) => <li key={item.id}>{item.text}</li>)}</ul>
      </div>) : <p>{t('noDecisions')}</p>}
    </section>
    <DecisionList />
  </section>
}
