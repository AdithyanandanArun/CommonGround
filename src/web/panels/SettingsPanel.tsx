import { useId, useState, type FormEvent } from 'react'
import { Save } from 'lucide-react'
import { LANGUAGES, type Language } from '../../shared/api'
import { languageNames } from '../i18n'
import { PlaybackSettings } from '../components/PlaybackSettings'
import { useGroup } from '../lib/context'
import './panels.css'

export function SettingsPanel() {
  const { state, t, api, run, busy } = useGroup()
  const id = useId()
  const [draft, setDraft] = useState<{ name: string; language: Language } | null>(null)
  const [note, setNote] = useState('')
  const profile = draft ?? { name: state.me.name, language: state.me.language }
  async function save(event: FormEvent) {
    event.preventDefault()
    const ok = await run(() => api.updateProfile({ name: profile.name.trim(), language: profile.language }))
    if (ok) { setDraft(null); setNote('Your preferences were saved across all your groups.') }
  }
  return <section className="panel-root panel-settings" aria-labelledby={`${id}-heading`}>
    <h2 id={`${id}-heading`}>General settings</h2>
    <p className="panel-note">These preferences apply to your profile across all groups. Manage call consent inside each group’s settings.</p>
    <form className="panel-section" onSubmit={save}>
      <label className="panel-field">{t('yourName')}<input className="panel-input" required maxLength={40} autoComplete="name" value={profile.name} onChange={(event) => setDraft({ ...profile, name: event.target.value })} /></label>
      <label className="panel-field">Preferred language<select className="panel-select" value={profile.language} onChange={(event) => setDraft({ ...profile, language: event.target.value as Language })}>{LANGUAGES.map((language) => <option key={language} value={language}>{languageNames[language]}</option>)}</select></label>
      <div className="panel-actions"><button className="panel-button panel-button-primary" disabled={busy}><Save size={22} />{t('save')}</button></div>
      <p className="panel-status" role="status">{note}</p>
    </form>
    <PlaybackSettings key={state.me.language} />
  </section>
}
