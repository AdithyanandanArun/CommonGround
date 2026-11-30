import { MessageResponses } from '../components/MessageResponses'
import { DecisionList } from '../components/DecisionList'
import { useGroup } from '../lib/context'
import { buildPlan } from '../lib/plan'

export function DecisionsPanel() {
  const { state, t } = useGroup()
  const plan = buildPlan(state)
  const discussions = state.messages.filter((message) => message.status === 'posted' && !message.decisionId && (message.responses?.length ?? 0) > 0)
  const constraints = state.messages.flatMap((message) => message.actions?.length ? message.actions.map((action) => ({...message,...action,translations:action.translations ?? {}})) : [message]).filter((message) => message.status === 'posted' && message.kind === 'constraint' && !message.decisionId)
  return <section className="panel-root center-decisions">
    <h2>{t('commonDecisions')}</h2>
    <details className="panel-section current-plan-details" aria-label={t('readPlan')}>
      <summary>{t('readPlan')}</summary>
      <p className="panel-note">{t('planFor')} {state.group.name}</p>
      {plan.sections.length ? plan.sections.map((section) => <div className="recap-section" key={section.title}>
        <h4>{section.title}</h4>
        <ul>{section.items.map((item) => <li key={item.id}>{item.text}</li>)}</ul>
      </div>) : <p>{t('noDecisions')}</p>}
    </details>
    {state.decisions.length > 0 && <DecisionList />}
    {constraints.length > 0 && <section className="panel-section"><h3>{t('constraints')}</h3>{constraints.map((message) => <p key={`${message.id}-${message.text}`}><strong>{state.members.find((member) => member.id === message.memberId)?.name}:</strong> {message.translations[state.me.language] ?? message.text}</p>)}</section>}
    {discussions.length > 0 && <section className="panel-section question-responses"><h3>{t('questionResponses')}</h3><p className="panel-note">{t('responsesHelp')}</p>{discussions.map((message) => <article className="panel-item" key={message.id}><p><strong>{state.members.find((member) => member.id === message.memberId)?.name}:</strong> {message.translations[state.me.language] ?? message.text}</p><MessageResponses message={message} /></article>)}</section>}
  </section>
}
