import {
  CalendarPlus,
  CircleHelp,
  HandHelping,
  MessageCircle,
  Shuffle,
  ThumbsDown,
  ThumbsUp,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { DraftResult, IntentKind } from '../../shared/api'
import type { StringKey } from '../i18n/en'
import { useGroup } from '../lib/context'
import { localizedDecision } from '../lib/text'

const KINDS: { kind: IntentKind; label: StringKey; icon: LucideIcon }[] = [
  { kind: 'proposal', label: 'kindProposal', icon: CalendarPlus },
  { kind: 'commitment', label: 'kindCommitment', icon: HandHelping },
  { kind: 'change', label: 'kindChange', icon: Shuffle },
  { kind: 'agree', label: 'kindAgree', icon: ThumbsUp },
  { kind: 'object', label: 'kindObject', icon: ThumbsDown },
  { kind: 'question', label: 'kindQuestion', icon: CircleHelp },
  { kind: 'constraint', label: 'kindConstraint', icon: TriangleAlert },
  { kind: 'chat', label: 'kindChat', icon: MessageCircle },
]

function toggled(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id]
}

export function ConfirmSheet({ draft, onDone }: { draft: DraftResult; onDone: () => void }) {
  const { state, api, t, run, busy, error } = useGroup()
  const { suggestion } = draft
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [text, setText] = useState(suggestion.text)
  const [kind, setKind] = useState<IntentKind>(suggestion.kind)
  const [affected, setAffected] = useState(suggestion.affectedMemberIds)
  const [dependsOn, setDependsOn] = useState(suggestion.dependsOn)
  const [targetId, setTargetId] = useState(suggestion.targetDecisionId ?? '')

  const active = state.decisions.filter((decision) => decision.status !== 'withdrawn')
  const needsTarget = kind === 'agree' || kind === 'object' || kind === 'change'
  const creates = kind === 'proposal' || kind === 'commitment'
  const targets = needsTarget
    ? active
    : creates
      ? active.filter((decision) => decision.status === 'reopened')
      : []
  const target = targets.find((decision) => decision.id === targetId)
  const canConfirm = Boolean(text.trim()) && (!needsTarget || Boolean(target)) && !busy
  const name = (id: string) => {
    const decision = active.find((item) => item.id === id)
    return decision ? localizedDecision(decision, state.me.language).text : ''
  }

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => dialog?.close()
  }, [])

  async function confirm() {
    if (!canConfirm) return
    const ok = await run(() =>
      api.confirm(draft.message.id, {
        kind,
        text: text.trim(),
        affectedMemberIds: creates ? affected : [],
        dependsOn: creates && !target ? dependsOn : [],
        ...(target ? { targetDecisionId: target.id } : {}),
      }),
    )
    if (ok) onDone()
  }

  async function discard() {
    if (!busy && (await run(() => api.discard(draft.message.id)))) onDone()
  }

  return (
    <dialog
      ref={dialogRef}
      className="sheet"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        void discard()
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void confirm()
        }}
      >
        <header>
          <h2 id={titleId}>{t('confirmTitle')}</h2>
          <p className="muted">{t(suggestion.source === 'ai' ? 'aiSuggested' : 'manualHint')}</p>
        </header>

        <textarea
          className="field sheet-text"
          aria-label={t('messageText')}
          rows={2}
          maxLength={2000}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />

        <fieldset className="kind-grid">
          <legend className="sr-only">{t('messageKind')}</legend>
          {KINDS.map(({ kind: value, label, icon: Icon }) => (
            <label key={value} className={kind === value ? 'kind is-selected' : 'kind'}>
              <input
                type="radio"
                name="kind"
                className="sr-only"
                checked={kind === value}
                onChange={() => setKind(value)}
              />
              <Icon aria-hidden="true" />
              <span>{t(label)}</span>
            </label>
          ))}
        </fieldset>

        {targets.length > 0 && (
          <fieldset className="choices">
            <legend>{t(needsTarget ? 'whichDecision' : 'replacesDecision')}</legend>
            {creates && (
              <label className="choice">
                <input
                  type="radio"
                  name="target"
                  checked={!target}
                  onChange={() => setTargetId('')}
                />
                <span>{t('newDecision')}</span>
              </label>
            )}
            {targets.map((decision) => (
              <label key={decision.id} className="choice">
                <input
                  type="radio"
                  name="target"
                  checked={targetId === decision.id}
                  onChange={() => setTargetId(decision.id)}
                />
                <span>{name(decision.id)}</span>
              </label>
            ))}
          </fieldset>
        )}
        {needsTarget && targets.length === 0 && <p className="muted">{t('noDecisions')}</p>}

        {creates && (
          <fieldset className="pills">
            <legend>{t('affects')}</legend>
            {state.members.map((member) => (
              <label
                key={member.id}
                className={affected.includes(member.id) ? 'pill is-selected' : 'pill'}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={affected.includes(member.id)}
                  onChange={() => setAffected(toggled(affected, member.id))}
                />
                {member.name}
              </label>
            ))}
          </fieldset>
        )}

        {creates && !target && active.length > 0 && (
          <details open={dependsOn.length > 0}>
            <summary>{t('dependsOn')}</summary>
            <div className="choices">
              {active.map((decision) => (
                <label key={decision.id} className="choice">
                  <input
                    type="checkbox"
                    checked={dependsOn.includes(decision.id)}
                    onChange={() => setDependsOn(toggled(dependsOn, decision.id))}
                  />
                  <span>{name(decision.id)}</span>
                </label>
              ))}
            </div>
          </details>
        )}

        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}

        <footer className="sheet-actions">
          <button
            type="button"
            className="btn btn-quiet"
            disabled={busy}
            onClick={() => void discard()}
          >
            {t('discard')}
          </button>
          <button type="submit" className="btn btn-primary" disabled={!canConfirm}>
            {t('confirm')}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
