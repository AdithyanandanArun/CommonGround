import { useId, useState, type FormEvent } from 'react'
import { Eraser, Save } from 'lucide-react'
import { LANGUAGES, SETTING_KEYS, type IntegrationId, type Language, type SettingKey, type SettingsBody } from '../../shared/api'
import { languageNames } from '../i18n'
import { useGroup } from '../lib/context'
import './panels.css'

type ProfileDraft = { name: string; language: Language; phone: string; callOptIn: boolean }

const SETTING_LABELS: Record<SettingKey, string> = {
  wispr_api_key: 'Wispr API key',
  anthropic_api_key: 'Anthropic API key',
  vobiz_auth_id: 'Vobiz auth ID',
  vobiz_auth_token: 'Vobiz auth token',
  vobiz_from_number: 'Vobiz from number',
}

const INTEGRATION_LABELS: Record<IntegrationId, string> = {
  wispr: 'Wispr Flow',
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
    language: me.language,
    phone: me.phone ?? '',
    callOptIn: me.callOpptIn,
  }
  const [draft, setDraft] = useState<ProfileDraft | null>(null)
  const [profileNote, setProfileNote] = useState<{ text: string; error: boolean } | null>(null)
  const profile = draft ?? liveProfile

  const [keyValues, setKeyValues] = useState<Partial<Record<SettingKey, string>>>({})
  const [cleared, setCleared] = useState<Partial<Record<SettingKey, boolean>>>({})
  const [keyNote, setKeyNote] = useState<{ text: string; error: boolean } | null>(null)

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

  const saveKeys = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const body: SettingsBody = {}
    for (const key of SETTING_KEYS) {
      if (cleared[key]) {
        body[key] = ''
        continue
      }
      const value = keyValues[key]?.trim()
      if (value) body[key] = value
    }
    if (Object.keys(body).length === 0) return
    const ok = await run(() => api.saveSettings(body))
    if (ok) {
      setKeyValues({})
      setCleared({})
      setKeyNote({ text: t('saved'), error: false })
    } else {
      setKeyNote({ text: t('somethingWrong'), error: true })
    }
  }

  const editKey = (key: SettingKey, value: string) => {
    setKeyValues({ ...keyValues, [key]: value })
    setCleared({ ...cleared, [key]: false })
  }

  const clearKey = (key: SettingKey) => {
    setKeyValues({ ...keyValues, [key]: '' })
    setCleared({ ...cleared, [key]: true })
  }

  const missingLabel = (key: string) => SETTING_LABELS[key as SettingKey] ?? key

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
            {LANGUAGES.map((language) => (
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
        {state.integrations.map((integration) => (
          <li key={integration.id} className="panel-item">
            <p className="panel-item-name">{INTEGRATION_LABELS[integration.id]}</p>
            <p className="panel-status">{integration.ready ? t('ready') : t('keyNotSet')}</p>
            {!integration.ready && integration.missing.length > 0 && (
              <p className="panel-note">{integration.missing.map(missingLabel).join(', ')}</p>
            )}
          </li>
        ))}
      </ul>
      <p className="panel-note">{t('optionalKeys')}</p>
      <p className="panel-note">{t('wisprAppNote')}</p>
      <p className="panel-note">{t('noProviderNote')}</p>

      {me.isAdmin ? (
        <form className="panel-section" onSubmit={saveKeys}>
          <h3>{t('providerKeys')}</h3>
          <p className="panel-note">{t('blankKeeps')}</p>
          {SETTING_KEYS.map((key) => (
            <div key={key} className="panel-field">
              <label className="panel-label" htmlFor={field(key)}>
                {SETTING_LABELS[key]}
              </label>
              <div className="panel-actions">
                <input
                  id={field(key)}
                  name={field(key)}
                  className="panel-input"
                  type="password"
                  autoComplete="off"
                  value={keyValues[key] ?? ''}
                  placeholder={cleared[key] ? t('willBeCleared') : ''}
                  onChange={(event) => editKey(key, event.target.value)}
                />
                <button
                  type="button"
                  className="panel-button panel-button-quiet"
                  disabled={busy}
                  onClick={() => clearKey(key)}
                >
                  <Eraser size={22} aria-hidden="true" />
                  <span>{t('clear')}</span>
                </button>
              </div>
            </div>
          ))}
          <div className="panel-actions">
            <button type="submit" className="panel-button panel-button-primary" disabled={busy}>
              <Save size={22} aria-hidden="true" />
              <span>{t('save')}</span>
            </button>
          </div>
          {keyNote && (
            <p className={keyNote.error ? 'panel-error' : 'panel-status'} role="status">
              {keyNote.text}
            </p>
          )}
        </form>
      ) : (
        <p className="panel-note">{t('onlyAdmin')}</p>
      )}
    </section>
  )
}
