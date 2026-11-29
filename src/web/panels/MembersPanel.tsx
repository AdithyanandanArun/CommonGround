import { useId, useState, type FormEvent } from 'react'
import { Check, Copy, UserPlus } from 'lucide-react'
import { LANGUAGES, type Language } from '../../shared/api'
import { languageNames } from '../i18n'
import { useGroup } from '../lib/context'
import './panels.css'

type CopyTarget = 'code' | 'link'

export function MembersPanel() {
  const { state, t, api, run, busy } = useGroup()
  const id = useId()
  const field = (name: string) => `${id}-${name}`
  const me = state.me
  const inviteCode = state.group.inviteCode
  const inviteLink = `${location.origin}/?invite=${inviteCode}`

  const [copied, setCopied] = useState<CopyTarget | null>(null)
  const [copyFailed, setCopyFailed] = useState(false)

  const copy = async (target: CopyTarget, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(target)
      setCopyFailed(false)
    } catch {
      setCopied(null)
      setCopyFailed(true)
    }
  }

  const [name, setName] = useState('')
  const [language, setLanguage] = useState<Language>(me.language)
  const [phone, setPhone] = useState('')
  const [callOptIn, setCallOptIn] = useState(false)
  const [addNote, setAddNote] = useState<{ text: string; error: boolean } | null>(null)

  const addMember = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const ok = await run(() =>
      api.addMember({ name: name.trim(), language, phone: phone.trim(), callOptIn }),
    )
    if (ok) {
      setName('')
      setLanguage(me.language)
      setPhone('')
      setCallOptIn(false)
      setAddNote(null)
    } else {
      setAddNote({ text: t('somethingWrong'), error: true })
    }
  }

  return (
    <section className="panel-root panel-members" aria-labelledby={field('heading')}>
      <h2 id={field('heading')}>{t('members')}</h2>

      <ul className="panel-list">
        {state.members.map((member) => (
          <li key={member.id} className="panel-item">
            <p className="panel-item-name">{member.name}</p>
            <p className="panel-note">{languageNames[member.language]}</p>
            <div className="panel-tags">
              {member.online && <span className="panel-tag panel-tag-on">{t('online')}</span>}
              {member.isAdmin && <span className="panel-tag">{t('admin')}</span>}
              <span className="panel-tag">{member.callOpptIn ? t('callsOn') : t('callsOff')}</span>
            </div>
          </li>
        ))}
      </ul>

      <div className="panel-section">
        <p className="panel-label">{t('inviteCode')}</p>
        <div className="panel-invite-row">
          <p className="panel-invite-value">{inviteCode}</p>
          <button
            type="button"
            className="panel-button panel-button-quiet"
            onClick={() => void copy('code', inviteCode)}
          >
            {copied === 'code' ? <Check size={22} aria-hidden="true" /> : <Copy size={22} aria-hidden="true" />}
            <span>{copied === 'code' ? t('copied') : t('copy')}</span>
          </button>
        </div>

        <p className="panel-label">{t('inviteLink')}</p>
        <div className="panel-invite-row">
          <p className="panel-invite-value">{inviteLink}</p>
          <button
            type="button"
            className="panel-button panel-button-quiet"
            onClick={() => void copy('link', inviteLink)}
          >
            {copied === 'link' ? <Check size={22} aria-hidden="true" /> : <Copy size={22} aria-hidden="true" />}
            <span>{copied === 'link' ? t('copied') : t('copy')}</span>
          </button>
        </div>
        {copyFailed && (
          <p className="panel-error" role="alert">
            {t('somethingWrong')}
          </p>
        )}
      </div>

      {me.isAdmin && (
        <form className="panel-section" onSubmit={addMember}>
          <h3>{t('addPhoneOnly')}</h3>
          <div className="panel-field">
            <label className="panel-label" htmlFor={field('name')}>
              {t('yourName')}
            </label>
            <input
              id={field('name')}
              className="panel-input"
              type="text"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>

          <div className="panel-field">
            <label className="panel-label" htmlFor={field('language')}>
              {t('yourLanguage')}
            </label>
            <select
              id={field('language')}
              className="panel-select"
              value={language}
              onChange={(event) => setLanguage(event.target.value as Language)}
            >
              {LANGUAGES.map((option) => (
                <option key={option} value={option}>
                  {languageNames[option]}
                </option>
              ))}
            </select>
          </div>

          <div className="panel-field">
            <label className="panel-label" htmlFor={field('phone')}>
              {t('phone')}
            </label>
            <input
              id={field('phone')}
              className="panel-input"
              type="tel"
              autoComplete="tel"
              required
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </div>

          <label className="panel-checkbox" htmlFor={field('calls')}>
            <input
              id={field('calls')}
              type="checkbox"
              checked={callOptIn}
              onChange={(event) => setCallOptIn(event.target.checked)}
            />
            <span>{t('allowCalls')}</span>
          </label>
          <p className="panel-note">{t('consentNote')}</p>

          <div className="panel-actions">
            <button type="submit" className="panel-button panel-button-primary" disabled={busy}>
              <UserPlus size={22} aria-hidden="true" />
              <span>{t('addMember')}</span>
            </button>
          </div>
          {addNote && (
            <p className="panel-error" role="alert">
              {addNote.text}
            </p>
          )}
        </form>
      )}
    </section>
  )
}
