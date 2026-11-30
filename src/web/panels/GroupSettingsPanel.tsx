import { useState, type FormEvent } from 'react'
import { Save, Trash2 } from 'lucide-react'
import { useGroup } from '../lib/context'
import { VoiceSetup } from '../voice/VoiceSetup'

export function GroupSettingsPanel({ onDeleted, onCreateGroup }: { onDeleted: () => void; onCreateGroup: () => void }) {
  const { state, api, run, busy, t } = useGroup()
  const [phone, setPhone] = useState(state.me.phone ?? '')
  const [consent, setConsent] = useState(state.me.callOpptIn)
  const [note, setNote] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [confirmation, setConfirmation] = useState('')
  const [deleting, setDeleting] = useState(false)
  const isCreator = state.group.creatorMemberId === state.me.id
  async function save(event: FormEvent) {
    event.preventDefault()
    if (await run(() => api.updateMe({ phone: phone.trim(), callOptIn: Boolean(phone.trim() && consent) }))) setNote(t('callPreferencesSaved'))
  }
  async function remove(event: FormEvent) {
    event.preventDefault()
    if (confirmation !== state.group.name) return
    setDeleting(true); setNote('')
    try { await api.deleteGroup(); onDeleted() }
    catch (reason) { setNote(reason instanceof Error ? reason.message : 'Could not delete the group'); setDeleting(false) }
  }
  return <section className="panel-root panel-group-settings">
    <h2>{t('groupSettings')}</h2><p className="panel-note">{state.group.name}</p>
    <VoiceSetup variant="settings" onCreateGroup={onCreateGroup} />
    <form className="panel-section" onSubmit={save}>
      <h3>{t('callPreferences')}</h3>
      <label className="panel-field">{t('phoneOptional')}<input className="panel-input" type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
      <label className="panel-checkbox"><input type="checkbox" checked={consent} disabled={!phone.trim()} onChange={(event) => setConsent(event.target.checked)} /><span>{t('allowCalls')}</span></label>
      <p className="panel-note">{t('callConsentHelp')}</p>
      <button className="panel-button panel-button-primary" disabled={busy}><Save size={20} />{t('save')}</button>
    </form>
    {isCreator && <section className="panel-section danger-zone"><h3>{t('deleteGroup')}</h3><p className="panel-note">{t('deleteGroupHelp')}</p>
      {!confirming ? <button className="button button-warn" onClick={() => setConfirming(true)}><Trash2 size={20} />{t('deleteGroup')}</button> : <form className="entry-form" onSubmit={remove}>
        <label>Type “{state.group.name}” to confirm<input autoFocus required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
        <button className="button button-warn" disabled={deleting || confirmation !== state.group.name}>{deleting ? t('deleting') : t('permanentlyDelete')}</button>
        <button type="button" className="text-button" disabled={deleting} onClick={() => { setConfirming(false); setConfirmation('') }}>{t('cancel')}</button>
      </form>}
    </section>}
    <p role="status" className="panel-status">{note}</p>
  </section>
}
