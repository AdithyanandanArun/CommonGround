import { useEffect, useRef, useState } from 'react'
import { useGroup } from '../lib/context'
import { Copy, X } from 'lucide-react'

export function InviteDialog({ name, code, onClose }: { name: string; code: string; onClose: () => void }) {
  const { t } = useGroup()
  const ref = useRef<HTMLDialogElement>(null)
  const [note, setNote] = useState('')
  const link = `${location.origin}/?invite=${encodeURIComponent(code)}`
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close() }, [])
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNote(t('copiedClipboard')) }
    catch { setNote(t('copyManually')) }
  }
  return <dialog ref={ref} className="invite-dialog" onCancel={onClose} aria-labelledby="invite-heading">
    <button className="icon-button invite-close" aria-label={t('closeInvite')} onClick={onClose}><X /></button>
    <h2 id="invite-heading">{t('inviteTo')} {name}</h2>
    <p>{t('inviteReady')}</p>
    <label>{t('joinCode')}<div className="invite-copy"><input readOnly value={code} onFocus={(event) => event.target.select()} /><button className="icon-button" aria-label={t('copyJoinCode')} onClick={() => void copy(code)}><Copy /></button></div></label>
    <label>Invite link<div className="invite-copy"><input readOnly value={link} onFocus={(event) => event.target.select()} /><button className="icon-button" aria-label={t('copyInviteLink')} onClick={() => void copy(link)}><Copy /></button></div></label>
    <p className="panel-note">People join using this link or code. On another device, use your hosted address rather than localhost.</p>
    <p role="status">{note}</p>
    <button className="button button-primary" onClick={onClose}>{t('continueGroup')}</button>
  </dialog>
}
