import { useId, useState, type FormEvent } from 'react'
import { Save } from 'lucide-react'
import { type IntegrationId, type Language } from '../../shared/api'
import { languageNames } from '../i18n'
import { useGroup } from '../lib/context'
import './panels.css'

type ProfileDraft = { name: string; language: Language; phone: string; callOptIn: boolean }

const INTEGRATION_LABELS: Record<IntegrationId, string> = {
  sarvam: 'Voice input and playback',
  wispr: 'Legacy dictation',
  llm: 'AI assistant',
  vobiz: 'Vobiz phone calls',
}

export function SettingsPanel() {
  const { state, t, api, run, busy } = useGroup()
  const me = state.me
  const id = useId()
  const field = (name: string) => `${id}-${name}`

  const liveProfile: ProfileDraft = {
    name: me.name,
    language: 'en',
    phone: me.phone ?? '',
    callOptIn: me.callOpptIn,
  }
  const [draft, setDraft] = useState<ProfileDraft | null>(null)
  const [profileNote, setProfileNote] = useState<{ text: string; error: boolean } | null>(null)
  const profile = draft ?? liveProfile

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const ok = await run(() =>
      api.updateMe({
        name: profile.name.trim(),
        language: profile.language,
        phone: profile.phone.trim(),
        callOptIn: profile.callOptIn,
      }),
    )
    if (ok) {
      setDraft(null)
      setProfileNote({ text: t('saved'), error: false })
    } else {
      setProfileNote({ text: t('somethingWrong'), error: true })
    }
  }

  return (
    <section className="panel-root panel-settings" aria-labelledby={field('heading')}>
      <h2 id={field('heading')}>{t('settings')}</h2>

      <form className="panel-section" onSubmit={saveProfile}>
        <div className="panel-field">
          <label className="panel-label" htmlFor={field('name')}>
            {t('yourName')}
          </label>
          <input
            id={field('name')}
            className="panel-input"
            type="text"
            autoComplete="name"
            required
            value={profile.name}
            onChange={(event) => setDraft({ ...profile, name: event.target.value })}
          />
        </div>

        <div className="panel-field">
          <label className="panel-label" htmlFor={field('language')}>
            {t('yourLanguage')}
          </label>
          <select
            id={field('language')}
            className="panel-select"
            value={profile.language}
            onChange={(event) => setDraft({ ...profile, language: event.target.value as Language })}
          >
            {(['en'] as const).map((language) => (
              <option key={language} value={language}>
                {languageNames[language]}
              </option>
            ))}
          </select>
        </div>

        <div className="panel-field">
          <label className="panel-label" htmlFor={field('phone')}>
            {t('phoneOptional')}
          </label>
          <input
            id={field('phone')}
            className="panel-input"
            type="tel"
            autoComplete="tel"
            value={profile.phone}
            onChange={(event) => setDraft({ ...profile, phone: event.target.value })}
          />
        </div>

        <label className="panel-checkbox" htmlFor={field('calls')}>
          <input
            id={field('calls')}
            type="checkbox"
            checked={profile.callOptIn}
            onChange={(event) => setDraft({ ...profile, callOptIn: event.target.checked })}
          />
          <span>{t('allowCalls')}</span>
        </label>

        <div className="panel-actions">
          <button type="submit" className="panel-button panel-button-primary" disabled={busy}>
            <Save size={22} aria-hidden="true" />
            <span>{t('save')}</span>
          </button>
        </div>
        {profileNote && (
          <p className={profileNote.error ? 'panel-error' : 'panel-status'} role="status">
            {profileNote.text}
          </p>
        )}
      </form>

      <h3>{t('integrations')}</h3>
      <ul className="panel-list">
        {state.integrations.filter((integration) => integration.id !== 'wispr').map((integration) => (
          <li key={integration.id} className="panel-item">
            <p className="panel-item-name">{INTEGRATION_LABELS[integration.id]}</p>
            <p className="panel-status">{integration.ready ? t('ready') : t('keyNotSet')}</p>

          </li>
        ))}
      </ul>
      <p className="panel-note">{t('managedServices')}</p>
    </section>
  )
}
