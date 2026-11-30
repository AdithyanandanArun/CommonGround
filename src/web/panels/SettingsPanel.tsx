import { useId, useState, type FormEvent } from 'react'
import { Save } from 'lucide-react'
import { type IntegrationId, type IntegrationView, type Language, type SettingKey } from '../../shared/api'
import { languageNames } from '../i18n'
import { useGroup } from '../lib/context'
import { usePublicMode } from '../lib/publicMode'
import { JudgeGuide } from '../components/JudgeGuide'
import './panels.css'

type ProfileDraft = { name: string; language: Language; phone: string; callOptIn: boolean }

const INTEGRATION_LABELS: Record<IntegrationId, string> = {
  sarvam: 'Voice input and playback',
  wispr: 'Wispr Flow dictation',
  llm: 'AI assistant',
  openrouter: 'OpenRouter',
  vobiz: 'Vobiz phone calls',
}

type ConnectionField = { key: SettingKey; label: string; plain?: boolean }

const CONNECTION_FIELDS: Record<IntegrationId, ConnectionField[]> = {
  sarvam: [{ key: 'sarvam_api_key', label: 'Sarvam API key' }],
  wispr: [{ key: 'wispr_api_key', label: 'Wispr API key' }],
  llm: [{ key: 'anthropic_api_key', label: 'Anthropic API key' }],
  openrouter: [
    { key: 'openrouter_api_key', label: 'OpenRouter API key' },
    { key: 'openrouter_model', label: 'OpenRouter model', plain: true },
  ],
  vobiz: [
    { key: 'vobiz_auth_id', label: 'Vobiz Auth ID' },
    { key: 'vobiz_auth_token', label: 'Vobiz Auth token' },
    { key: 'vobiz_from_number', label: 'Vobiz outbound number', plain: true },
  ],
}

function ConnectionFields({ integration }: { integration: IntegrationView }) {
  const { api, busy, run, t } = useGroup()
  const [values, setValues] = useState<Partial<Record<SettingKey, string>>>({})
  const [saved, setSaved] = useState(false)
  const fields = CONNECTION_FIELDS[integration.id]
  const entries = Object.entries(values).flatMap(([key, value]) => value.trim() ? [[key, value.trim()]] : [])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (await run(() => api.saveSettings(Object.fromEntries(entries)))) {
      setValues({})
      setSaved(true)
    }
  }

  async function clear() {
    if (await run(() => api.saveSettings(Object.fromEntries(fields.map(({ key }) => [key, '']))))) {
      setValues({})
      setSaved(false)
    }
  }

  return (
    <details className="panel-field">
      <summary>{t('settings')}</summary>
      <form className="panel-field" onSubmit={save} autoComplete="off">
        {fields.map(({ key, label, plain }) => (
          <label key={key} className="panel-field">
            <span>{label}</span>
            <input
              type={plain ? 'text' : 'password'}
              maxLength={400}
              value={values[key] ?? ''}
              onChange={(event) => {
                setValues({ ...values, [key]: event.target.value })
                setSaved(false)
              }}
            />
          </label>
        ))}
        <div className="panel-actions">
          {integration.ready && <button type="button" className="panel-button" disabled={busy} onClick={clear}>{t('removeConnectionKeys')}</button>}
          <button type="submit" className="panel-button panel-primary" disabled={busy || entries.length === 0}>{t('save')}</button>
        </div>
        {saved && <p className="panel-status" role="status">{t('saved')}</p>}
      </form>
    </details>
  )
}

export function SettingsPanel() {
  const { state, t, api, run, busy } = useGroup()
  const publicMode = usePublicMode().enabled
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
        {state.integrations.filter((integration) => !publicMode || integration.id !== 'vobiz').map((integration) => {
          // The Wispr Flow app dictates into the message box without any key.
          const flowApp = integration.id === 'wispr' && !integration.ready
          return (
            <li key={integration.id} className="panel-item">
              <p className="panel-item-name">{INTEGRATION_LABELS[integration.id]}</p>
              <p className="panel-status">{t(flowApp ? 'flowApp' : integration.ready ? 'ready' : 'keyNotSet')}</p>
              {flowApp && <p className="panel-note">{t('flowOptionalKey')}</p>}
              {me.isAdmin && <ConnectionFields integration={integration} />}
            </li>
          )
        })}
      </ul>
      {publicMode ? <JudgeGuide admin={me.isAdmin} /> : <p className="panel-note">{t('managedServices')}</p>}
    </section>
  )
}
