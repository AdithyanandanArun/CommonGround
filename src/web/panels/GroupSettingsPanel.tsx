import { useState, type FormEvent } from 'react'
import { Save, Trash2 } from 'lucide-react'
import { useGroup } from '../lib/context'

export function GroupSettingsPanel({ onDeleted }: { onDeleted: () => void }) {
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
    if (await run(() => api.updateMe({ phone: phone.trim(), callOptIn: Boolean(phone.trim() && consent) }))) setNote('Call preferences saved for this group.')
  }
  async function remove(event: FormEvent) {
    event.preventDefault()
    if (confirmation !== state.group.name) return
    setDeleting(true); setNote('')
    try { await api.deleteGroup(); onDeleted() }
    catch (reason) { setNote(reason instanceof Error ? reason.message : 'Could not delete the group'); setDeleting(false) }
  }
  return <section className="panel-root panel-group-settings">
    <h2>Group settings</h2><p className="panel-note">{state.group.name}</p>
    <form className="panel-section" onSubmit={save}>
      <h3>Your call preferences</h3>
      <label className="panel-field">{t('phoneOptional')}<input className="panel-input" type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
      <label className="panel-checkbox"><input type="checkbox" checked={consent} disabled={!phone.trim()} onChange={(event) => setConsent(event.target.checked)} /><span>{t('allowCalls')}</span></label>
      <p className="panel-note">Consent applies only to this group. Real calling is not enabled in this prototype.</p>
      <button className="panel-button panel-button-primary" disabled={busy}><Save size={20} />{t('save')}</button>
    </form>
    {isCreator && <section className="panel-section danger-zone"><h3>Delete group</h3><p className="panel-note">Permanently removes this group, its messages, decisions and recordings for everyone. Only the creator can do this.</p>
      {!confirming ? <button className="button button-warn" onClick={() => setConfirming(true)}><Trash2 size={20} />Delete group</button> : <form className="entry-form" onSubmit={remove}>
        <label>Type “{state.group.name}” to confirm<input autoFocus required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
        <button className="button button-warn" disabled={deleting || confirmation !== state.group.name}>{deleting ? 'Deleting…' : 'Permanently delete group'}</button>
        <button type="button" className="text-button" disabled={deleting} onClick={() => { setConfirming(false); setConfirmation('') }}>Cancel</button>
      </form>}
    </section>}
    <p role="status" className="panel-status">{note}</p>
  </section>
}
