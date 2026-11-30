import { useEffect, useId, useRef, useState } from 'react'
import type { DraftResult, IntentKind } from '../../shared/api'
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
    const ok = await run(() => !manual ? api.sendAutomatically(draft.message.id, text.trim()) :
      api.confirm(draft.message.id, {
        kind,
        text: text.trim(),
        affectedMemberIds: showsDependencies ? affectedIds : [],
        dependsOn: showsDependencies && !replacing ? dependsOn : [],
        ...((needsTarget || replacing) && targetId ? { targetDecisionId: targetId } : {}),
      }),
    )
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
          onChange={(event) => setText(event.target.value)}
        />

        <p className="voice-note">Review your words and send. The conversation context determines plans, changes and replies automatically.</p>
        <details className="interpretation-options"><summary>Adjust interpretation (optional)</summary>
        <label className="voice-check"><input type="checkbox" checked={manual} onChange={(event) => setManual(event.target.checked)} />Use manual controls</label>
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
