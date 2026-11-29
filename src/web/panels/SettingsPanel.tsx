import { CircleCheck, CircleDashed, ExternalLink } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import {
  LANGUAGES,
  type IntegrationId,
  type IntegrationView,
  type Language,
  type SettingKey,
} from '../../shared/api'
import { languageNames } from '../i18n'
import type { StringKey } from '../i18n/en'
import { useGroup } from '../lib/context'

type Service = {
  name: string
  about: StringKey
  link: string
  fields: { key: SettingKey; label: string; secret: boolean }[]
}

const SERVICES: Record<IntegrationId, Service> = {
  wispr: {
    name: 'Wispr',
    about: 'wisprAbout',
    link: 'https://platform.wisprflow.ai',
    fields: [{ key: 'wispr_api_key', label: 'API key', secret: true }],
  },
  sarvam: {
    name: 'Sarvam',
    about: 'sarvamAbout',
    link: 'https://dashboard.sarvam.ai',
    fields: [{ key: 'sarvam_api_key', label: 'API key', secret: true }],
  },
  openrouter: {
    name: 'OpenRouter',
    about: 'openrouterAbout',
    link: 'https://openrouter.ai/settings/keys',
    fields: [
      { key: 'openrouter_api_key', label: 'API key', secret: true },
      { key: 'openrouter_model', label: 'google/gemini-3.8-flash', secret: false },
    ],
  },
  vobiz: {
    name: 'Vobiz',
    about: 'vobizAbout',
    link: 'https://vobiz.ai',
    fields: [
      { key: 'vobiz_auth_id', label: 'Auth ID', secret: true },
      { key: 'vobiz_auth_token', label: 'Auth token', secret: true },
      { key: 'vobiz_from_number', label: '+91…', secret: false },
    ],
  },
}

function ServiceCard({ integration }: { integration: IntegrationView }) {
  const { state, t, api, run, busy } = useGroup()
  const service = SERVICES[integration.id]
  const [values, setValues] = useState<Partial<Record<SettingKey, string>>>({})
  const [saved, setSaved] = useState(false)
  const filled = Object.values(values).some((value) => value?.trim())
  const flowApp = integration.id === 'wispr' && !integration.ready
  const Icon = integration.ready || flowApp ? CircleCheck : CircleDashed

  async function save(event: FormEvent) {
    event.preventDefault()
    const entries = Object.entries(values).filter(([, value]) => value?.trim())
    const ok = await run(() => api.saveSettings(Object.fromEntries(entries)))
    if (ok) setValues({})
    setSaved(ok)
  }

  async function remove() {
    const empty = Object.fromEntries(service.fields.map(({ key }) => [key, '']))
    if (await run(() => api.saveSettings(empty))) setSaved(false)
  }

  return (
    <section className="card">
      <div className="service-head">
        <h3>{service.name}</h3>
        <span className={integration.ready || flowApp ? 'service-state is-ready' : 'service-state'}>
          <Icon aria-hidden="true" />{' '}
          {t(flowApp ? 'flowApp' : integration.ready ? 'ready' : 'keyNotSet')}
        </span>
      </div>
      <p className="muted">{t(service.about)}</p>
      {flowApp && <p className="muted">{t('flowOptionalKey')}</p>}
      {integration.missing.includes('PUBLIC_BASE_URL') && (
        <p className="muted">PUBLIC_BASE_URL</p>
      )}
      {state.me.isAdmin && (
        <form className="stack" onSubmit={save}>
          {service.fields.map(({ key, label, secret }) => (
            <input
              key={key}
              className="field"
              type={secret ? 'password' : 'text'}
              autoComplete="off"
              aria-label={`${service.name} ${key === 'openrouter_model' ? t('model') : label}`}
              placeholder={key === 'openrouter_model' ? `${t('model')}: ${label}` : label}
              value={values[key] ?? ''}
              onChange={(event) => {
                setSaved(false)
                setValues({ ...values, [key]: event.target.value })
              }}
            />
          ))}
          <div className="row">
            <a className="btn btn-ghost" href={service.link} target="_blank" rel="noreferrer">
              <ExternalLink aria-hidden="true" />
              <span>{t('getKey')}</span>
            </a>
            {integration.missing.length < service.fields.length && integration.ready && (
              <button
                type="button"
                className="btn btn-quiet"
                disabled={busy}
                onClick={() => void remove()}
              >
                {t('removeKeys')}
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={busy || !filled}>
              {t(saved ? 'saved' : 'save')}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

function Profile() {
  const { state, t, api, run, busy } = useGroup()
  const me = state.me
  const live = {
    name: me.name,
    language: me.language,
    phone: me.phone ?? '',
    callOptIn: me.callOpptIn,
  }
  const [edited, setEdited] = useState<typeof live>()
  const [saved, setSaved] = useState(false)
  const value = edited ?? live
  const change = (part: Partial<typeof live>) => {
    setSaved(false)
    setEdited({ ...value, ...part })
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    const ok = await run(() => api.updateMe(value))
    if (ok) setEdited(undefined)
    setSaved(ok)
  }

  return (
    <form className="card stack" onSubmit={save}>
      <h3>{t('profile')}</h3>
      <label className="labelled">
        {t('yourName')}
        <input
          className="field"
          required
          maxLength={40}
          value={value.name}
          onChange={(event) => change({ name: event.target.value })}
        />
      </label>
      <label className="labelled">
        {t('yourLanguage')}
        <select
          className="field"
          value={value.language}
          onChange={(event) => change({ language: event.target.value as Language })}
        >
          {LANGUAGES.map((language) => (
            <option key={language} value={language}>
              {languageNames[language]}
            </option>
          ))}
        </select>
      </label>
      <label className="labelled">
        {t('phoneOptional')}
        <input
          className="field"
          type="tel"
          placeholder="+91"
          value={value.phone}
          onChange={(event) => change({ phone: event.target.value })}
        />
      </label>
      <label className="choice">
        <input
          type="checkbox"
          checked={value.callOptIn}
          onChange={(event) => change({ callOptIn: event.target.checked })}
        />
        <span>{t('allowCalls')}</span>
      </label>
      <button type="submit" className="btn btn-primary" disabled={busy || !edited}>
        {t(saved ? 'saved' : 'save')}
      </button>
    </form>
  )
}

export function SettingsPanel() {
  const { state, t } = useGroup()
  return (
    <div className="stack">
      <Profile />
      <h3>{t('integrations')}</h3>
      <p className="muted">
        {t('optionalKeys')} {t('privacyNote')} {!state.me.isAdmin && t('onlyAdmin')}
      </p>
      {state.integrations.map((integration) => (
        <ServiceCard key={integration.id} integration={integration} />
      ))}
    </div>
  )
}
