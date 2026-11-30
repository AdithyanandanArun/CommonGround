import { useId, useState, type FormEvent } from 'react'
import { Save } from 'lucide-react'
import { LANGUAGES, type Language } from '../../shared/api'
import { languageNames } from '../i18n'
import { PlaybackSettings } from '../components/PlaybackSettings'
import { useGroup } from '../lib/context'
import { readAccount, saveAccount } from '../lib/auth'
import { saveSessions } from '../lib/sessions'
import { publicApi } from '../lib/api'
import './panels.css'

export function SettingsPanel() {
  const { state, t, api, run, busy } = useGroup()
  const id = useId()
  const [draft, setDraft] = useState<{ name: string; language: Language } | null>(null)
  const [password, setPassword] = useState('')
  const [codes, setCodes] = useState<string[]>([])
  const account = readAccount()
  const [note, setNote] = useState('')
  const profile = draft ?? { name: state.me.name, language: state.me.language }
  async function save(event: FormEvent) {
    event.preventDefault()
    const ok = await run(() => api.updateProfile({ name: profile.name.trim(), language: profile.language }))
    if (ok) { setDraft(null); setNote(t('preferencesSaved')) }
  }
  return <section className="panel-root panel-settings" aria-labelledby={`${id}-heading`}>
    <h2 id={`${id}-heading`}>{t('generalSettings')}</h2>
    <p className="panel-note">{t('preferencesHelp')}</p>
    <form className="panel-section" onSubmit={save}>
      <label className="panel-field">{t('yourName')}<input className="panel-input" required maxLength={40} autoComplete="name" value={profile.name} onChange={(event) => setDraft({ ...profile, name: event.target.value })} /></label>
      <label className="panel-field">{t('preferredLanguage')}<select className="panel-select" value={profile.language} onChange={(event) => setDraft({ ...profile, language: event.target.value as Language })}>{LANGUAGES.map((language) => <option key={language} value={language}>{languageNames[language]}</option>)}</select></label>
      <div className="panel-actions"><button className="panel-button panel-button-primary" disabled={busy}><Save size={22} />{t('save')}</button></div>
      <p className="panel-status" role="status">{note}</p>
    </form>
    {account && <section className="panel-section"><h3>{t('accountData')}</h3><button className="panel-button" disabled={busy} onClick={() => void run(async () => {
      const data = await publicApi.exportAccount(account.token)
      const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
      const link = document.createElement('a'); link.href = url; link.download = 'common-ground-export.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url),1000)
    })}>{t('exportData')}</button><label className="panel-field">{t('password')}<input type="password" value={password} autoComplete="current-password" onChange={(event) => setPassword(event.target.value)} /></label><button className="panel-button" disabled={busy || password.length < 8} onClick={() => void run(async () => { const result = await publicApi.recoveryCodes(account.token,password); setCodes(result.recoveryCodes); setPassword('') })}>{t('newRecoveryCodes')}</button><button className="button button-warn" disabled={busy || password.length < 8} onClick={() => { if (window.confirm(t('deleteAccountWarning'))) void run(async () => { await publicApi.deleteAccount(account.token,password); saveAccount(null); saveSessions([],null); location.reload() }) }}>{t('deleteAccount')}</button>{codes.length > 0 && <><p>{t('saveCodes')}</p><pre className="recovery-codes">{codes.join('\n')}</pre></>}</section>}
    <PlaybackSettings key={state.me.language} />
  </section>
}
