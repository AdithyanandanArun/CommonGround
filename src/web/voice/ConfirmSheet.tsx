import { useEffect, useId, useRef, useState } from 'react'
import type { DraftResult, IntentKind, SendResult } from '../../shared/api'
import type { StringKey } from '../i18n/en'
import { useGroup } from '../lib/context'
import { localizedDecision } from '../lib/text'

const KINDS: IntentKind[] = ['proposal', 'commitment', 'question', 'constraint', 'agree', 'object', 'change', 'chat']

const KIND_LABELS: Record<IntentKind, StringKey> = {
  proposal: 'kindProposal',
  commitment: 'kindCommitment',
  question: 'kindQuestion',
  constraint: 'kindConstraint',
  agree: 'kindAgree',
  object: 'kindObject',
  change: 'kindChange',
  chat: 'kindChat',
}

const NEEDS_TARGET: IntentKind[] = ['agree', 'object', 'change']
const HAS_DEPENDENCIES: IntentKind[] = ['proposal', 'commitment']

export function ConfirmSheet({ draft, onDone }: { draft: DraftResult; onDone: () => void }) {
  const { state, api, t, run, busy } = useGroup()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [clarification, setClarification] = useState<SendResult['clarification']>()
  const [replyTargets, setTargets] = useState<Record<string,{decisionId:string;version:number}>>({})
  const [manual, setManual] = useState(false)
  const [text, setText] = useState(draft.suggestion.text)
  const [kind, setKind] = useState<IntentKind>(draft.suggestion.kind)
  const [affectedIds, setAffectedIds] = useState<string[]>(draft.suggestion.affectedMemberIds)
  const [dependsOn, setDependsOn] = useState<string[]>(draft.suggestion.dependsOn)
  const [targetId, setTargetId] = useState(draft.suggestion.targetDecisionId ?? '')

  const openDecisions = state.decisions.filter((decision) => decision.status !== 'withdrawn')
  const needsTarget = NEEDS_TARGET.includes(kind)
  const showsDependencies = HAS_DEPENDENCIES.includes(kind)
  const reopened = openDecisions.filter((decision) => decision.status === 'reopened')
  const replaces = showsDependencies && reopened.length > 0
  const replacing = replaces && reopened.some((decision) => decision.id === targetId)
  const targets = needsTarget ? openDecisions.filter((decision) => kind !== 'agree' || (decision.status === 'open' || decision.status === 'reopened') && decision.versions.at(-1)?.eligibleMemberIds.includes(state.me.id)) : reopened
  const canConfirm = text.trim().length > 0 && (!manual || !needsTarget || targets.some((decision) => decision.id === targetId)) && !busy

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => {
      if (dialog?.open) dialog.close()
    }
  }, [])

  function decisionLabel(decisionId: string): string {
    const decision = state.decisions.find((item) => item.id === decisionId)
    if (!decision) return decisionId
    return localizedDecision(decision, state.me.language).text
  }

  function toggle(list: string[], id: string, checked: boolean): string[] {
    return checked ? [...list.filter((item) => item !== id), id] : list.filter((item) => item !== id)
  }

  async function confirm() {
    if (!canConfirm) return
    let sent = false
    const ok = await run(async () => {
      if (!manual) {
        const result = await api.sendAutomatically(draft.message.id,text.trim(),replyTargets)
        sent = result.sent
        setClarification(result.clarification)
      } else {
        await api.confirm(draft.message.id,{kind,text:text.trim(),affectedMemberIds:showsDependencies ? affectedIds : [],dependsOn:showsDependencies && !replacing ? dependsOn : [],...((needsTarget || replacing) && targetId ? {targetDecisionId:targetId} : {})})
        sent = true
      }
    })
    if (ok && sent) onDone()
  }
  async function sendAsChat() {
    const ok = await run(() => api.sendAutomatically(draft.message.id,text.trim(),{},true))
    if (ok) onDone()
  }

  async function discard() {
    if (busy) return
    const ok = await run(() => api.discard(draft.message.id))
    if (ok) onDone()
  }

  return (
    <dialog
      ref={dialogRef}
      className="voice-sheet"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        void discard()
      }}
    >
      <form
        className="voice-sheet-form"
        onSubmit={(event) => {
          event.preventDefault()
          void confirm()
        }}
      >
        <h2 id={titleId}>{t('confirmTitle')}</h2>

        <textarea
          className="voice-field voice-textarea"
          aria-label={t('messageText')}
          value={text}
          rows={4}
          onChange={(event) => { setText(event.target.value); setClarification(undefined); setTargets({}) }}
        />

        {clarification && <section className="panel-section" aria-live="polite"><h3>{t('clarifyReply')}</h3>{clarification.map((item) => <label className="panel-field" key={item.index}>{item.text}<select className="voice-field" value={replyTargets[String(item.index)]?.decisionId ?? ''} onChange={(event) => { const candidate = item.candidates.find((entry) => entry.id === event.target.value); setTargets((current) => ({...current,[item.index]:{decisionId:candidate?.id ?? '',version:candidate?.version ?? 0}})) }}><option value="">{t('chooseDecision')}</option>{item.candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.text}</option>)}</select></label>)}<button type="button" className="text-button" onClick={() => void sendAsChat()}>{t('sendAsChat')}</button></section>}
        <p className="voice-note">{t('reviewWords')}</p>
        <details className="interpretation-options"><summary>{t('adjustInterpretation')}</summary>
        <label className="voice-check"><input type="checkbox" checked={manual} onChange={(event) => setManual(event.target.checked)} />{t('manualControls')}</label>
        {manual && <>
        <select
          className="voice-field"
          aria-label={t('messageKind')}
          value={kind}
          onChange={(event) => setKind(event.target.value as IntentKind)}
        >
          {KINDS.map((item) => (
            <option key={item} value={item}>
              {t(KIND_LABELS[item])}
            </option>
          ))}
        </select>

        {(needsTarget || replaces) && (
          <label className="voice-field-group">
            <span>{t(needsTarget ? 'whichDecision' : 'replacesDecision')}</span>
            <select
              className="voice-field"
              required={needsTarget}
              value={targets.some((decision) => decision.id === targetId) ? targetId : ''}
              onChange={(event) => setTargetId(event.target.value)}
            >
              <option value="">{t(needsTarget ? 'chooseDecision' : 'newDecision')}</option>
              {targets.map((decision) => (
                <option key={decision.id} value={decision.id}>
                  {decisionLabel(decision.id)}
                </option>
              ))}
            </select>
            {needsTarget && targets.length === 0 && <p className="voice-note">There are no eligible plans for this response. Send normally to let the app handle it as conversation, or choose a different message type.</p>}
          </label>
        )}

        {showsDependencies && <fieldset className="voice-fieldset">
          <legend>{t('affects')}</legend>
          {state.members.map((member) => (
            <label key={member.id} className="voice-check">
              <input
                type="checkbox"
                checked={affectedIds.includes(member.id)}
                onChange={(event) => setAffectedIds(toggle(affectedIds, member.id, event.target.checked))}
              />
              <span>{member.name}</span>
            </label>
          ))}
        </fieldset>}

        {showsDependencies && !replacing && openDecisions.length > 0 && (
          <fieldset className="voice-fieldset">
            <legend>{t('dependsOn')}</legend>
            {openDecisions.map((decision) => (
              <label key={decision.id} className="voice-check">
                <input
                  type="checkbox"
                  checked={dependsOn.includes(decision.id)}
                  onChange={(event) => setDependsOn(toggle(dependsOn, decision.id, event.target.checked))}
                />
                <span>{decisionLabel(decision.id)}</span>
              </label>
            ))}
          </fieldset>
        )}

        </>}
        </details>
        <div className="voice-actions">
          <button type="button" className="voice-button" disabled={busy} onClick={() => void discard()}>
            {t('discard')}
          </button>
          <button type="submit" className="voice-button voice-primary" disabled={!canConfirm}>
            {t(manual ? 'confirm' : 'send')}
          </button>
        </div>
      </form>
    </dialog>
  )
}
