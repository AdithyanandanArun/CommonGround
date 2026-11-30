import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Save, Trash2 } from 'lucide-react'
import { useGroup } from '../lib/context'
import { SARVAM_KEY_MAX_LENGTH, voiceSetupOf, voiceStatus } from '../lib/voiceSetup'
import '../panels/panels.css'
import './voiceSetup.css'

type Props = {
  /** `composer` appears only while dictation is unavailable; `settings` is the full explanation and controls (Group settings). */
  variant: 'composer' | 'settings'
  onCreateGroup: () => void
  /** Opens the Group settings tab, where the group's persisted voice setup lives. */
  onOpenSettings?: () => void
}

/**
 * The one place a Sarvam key is entered. The field is uncontrolled by the browser store: nothing is written to
 * localStorage or sessionStorage, and the value leaves memory after a successful save.
 */
function SarvamKeyForm({ onSaved }: { onSaved: (text: string) => void }) {
  const { api, run, busy, t } = useGroup()
  const id = useId()
  const [key, setKey] = useState('')
  const trimmed = key.trim()

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!trimmed || busy) return
    // A failed save keeps the text so the admin can correct it; the group banner reports the reason.
    if (await run(() => api.saveVoiceSettings(trimmed))) {
      setKey('')
      onSaved(t('voiceSetupSaved'))
    }
  }

  return (
    <form className="voice-setup-form" onSubmit={save} autoComplete="off">
      <label className="voice-setup-field">
        <span>{t('voiceSetupKeyLabel')}</span>
        <input
          className="voice-setup-input"
          type="password"
          name="sarvam-api-key"
          value={key}
          maxLength={SARVAM_KEY_MAX_LENGTH}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          data-1p-ignore="true"
          data-lpignore="true"
          aria-describedby={`${id}-note`}
          onChange={(event) => setKey(event.target.value)}
        />
      </label>
      <p id={`${id}-note`} className="panel-note voice-setup-note">{t('voiceSetupPasteNote')}</p>
      <button type="submit" className="panel-button panel-button-primary voice-setup-save" disabled={busy || trimmed === ''}>
        <Save aria-hidden="true" size={18} />
        <span>{t('voiceSetupSave')}</span>
      </button>
    </form>
  )
}

export function VoiceSetup({ variant, onCreateGroup, onOpenSettings }: Props) {
  const { state, api, run, busy, t } = useGroup()
  const status = voiceStatus(state)
  const { canConfigure, groupKeyConfigured } = voiceSetupOf(state)
  const headingId = useId()
  const [note, setNote] = useState('')
  const [confirming, setConfirming] = useState(false)
  const keepRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (confirming) keepRef.current?.focus()
  }, [confirming])

  // Group keys are always sealed at rest on the server, so the copy says so.
  const storage = t('voiceSetupStoredEncrypted')

  async function remove() {
    setNote('')
    // An empty value removes the group's key; the server answers with the new voice state.
    if (await run(() => api.saveVoiceSettings(''))) {
      setConfirming(false)
      setNote(t('voiceSetupRemoved'))
    }
  }

  if (variant === 'composer') {
    if (status === 'admin-setup') {
      return (
        <section className="voice-setup is-compact" aria-labelledby={headingId}>
          <h3 id={headingId}>{t('voiceSetupNeedsSetup')}</h3>
          <p className="panel-note">{t('voiceSetupAdminCompact')} {storage}</p>
          <SarvamKeyForm onSaved={setNote} />
        </section>
      )
    }
    if (status === 'member-setup') {
      return (
        <section className="voice-setup is-compact" aria-labelledby={headingId}>
          <h3 id={headingId}>{t('voiceSetupNeedsSetup')}</h3>
          <p className="panel-note">{t('voiceSetupMemberHint')}</p>
          {onOpenSettings && (
            <div className="panel-actions">
              <button type="button" className="panel-button" onClick={onOpenSettings}>{t('voiceSetupOpenSettings')}</button>
            </div>
          )}
        </section>
      )
    }
    if (status === 'demo') {
      return (
        <section className="voice-setup is-compact" aria-labelledby={headingId}>
          <h3 id={headingId}>{t('voiceSetupNeedsSetup')}</h3>
          <p className="panel-note">{t('voiceSetupDemoHint')}</p>
          <div className="panel-actions">
            <button type="button" className="panel-button panel-button-primary" onClick={onCreateGroup}>{t('createGroup')}</button>
          </div>
        </section>
      )
    }
    return null
  }

  return (
    <section className="voice-setup" aria-labelledby={headingId}>
      <h3 id={headingId}>{t('voiceSetupTitle')}</h3>
      {status !== 'demo' && <p className="panel-note">{t('voiceSetupShared')} {storage}</p>}

      {status === 'group-key' && <p className="panel-status" role="status">{t('voiceSetupReadyGroup')}</p>}
      {status === 'deployment-key' && <p className="panel-status" role="status">{t('voiceSetupReadyDeployment')}</p>}
      {canConfigure && status === 'group-key' && !confirming && <SarvamKeyForm onSaved={setNote} />}
      {status === 'admin-setup' && (
        <>
          <p className="panel-note">{t('voiceSetupNeedsSetup')}</p>
          <SarvamKeyForm onSaved={setNote} />
        </>
      )}
      {status === 'member-setup' && <p className="panel-note">{t('voiceSetupMemberHint')}</p>}
      {status === 'demo' && (
        <>
          <p className="panel-note">{t('voiceSetupDemoHint')}</p>
          <div className="panel-actions">
            <button type="button" className="panel-button panel-button-primary" onClick={onCreateGroup}>{t('createGroup')}</button>
          </div>
        </>
      )}

      {status === 'group-key' && !canConfigure && <p className="panel-note">{t('voiceSetupAdminOnly')}</p>}
      {groupKeyConfigured && canConfigure && (confirming ? (
        <div className="voice-setup-confirm">
          <p>{t('voiceSetupRemoveConfirm')}</p>
          <div className="panel-actions">
            <button type="button" className="panel-button panel-button-danger" disabled={busy} onClick={() => void remove()}>{t('voiceSetupRemoveYes')}</button>
            <button ref={keepRef} type="button" className="panel-button" onClick={() => setConfirming(false)}>{t('voiceSetupKeep')}</button>
          </div>
        </div>
      ) : (
        <div className="panel-actions">
          <button type="button" className="panel-button panel-button-danger" disabled={busy} onClick={() => setConfirming(true)}>
            <Trash2 aria-hidden="true" size={18} />
            <span>{t('voiceSetupRemove')}</span>
          </button>
        </div>
      ))}

      {note && <p className="panel-status" role="status">{note}</p>}
    </section>
  )
}
