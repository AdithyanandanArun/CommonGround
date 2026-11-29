import { Check, Copy, UserPlus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { LANGUAGES, type Language } from '../../shared/api'
import { Avatar } from '../components/Avatar'
import { languageNames } from '../i18n'
import { useGroup } from '../lib/context'

export function MembersPanel() {
  const { state, t, api, run, busy } = useGroup()
  const me = state.me
  const link = `${location.origin}/?invite=${state.group.inviteCode}`
  const [copied, setCopied] = useState(false)
  const [name, setName] = useState('')
  const [language, setLanguage] = useState<Language>(me.language)
  const [phone, setPhone] = useState('')
  const [callOptIn, setCallOptIn] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault()
    const body = { name: name.trim(), language, phone: phone.trim(), callOptIn }
    if (await run(() => api.addMember(body))) {
      setName('')
      setPhone('')
      setCallOptIn(false)
    }
  }

  return (
    <div className="stack">
      <section className="card stack">
        <h3>{t('inviteLink')}</h3>
        <input
          className="field"
          readOnly
          aria-label={t('inviteLink')}
          value={link}
          onFocus={(event) => event.target.select()}
        />
        <button type="button" className="btn btn-primary" onClick={() => void copy()}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          <span>{t(copied ? 'copied' : 'copy')}</span>
        </button>
        <p className="muted">
          {t('inviteCode')}: {state.group.inviteCode}
        </p>
      </section>

      <ul className="people">
        {state.members.map((member) => (
          <li key={member.id}>
            <Avatar id={member.id} name={member.name} />
            <div>
              <strong>
                {member.name} {member.id === me.id && `(${t('you')})`}
              </strong>
              <span className="muted">{languageNames[member.language]}</span>
            </div>
            <div className="tags">
              {member.online && <span className="tag is-good">{t('online')}</span>}
              {member.isAdmin && <span className="tag">{t('admin')}</span>}
              {member.callOpptIn && <span className="tag">{t('callsOn')}</span>}
            </div>
          </li>
        ))}
      </ul>

      {me.isAdmin && (
        <form className="card stack" onSubmit={add}>
          <h3>{t('addPhoneOnly')}</h3>
          <label className="labelled">
            {t('memberName')}
            <input
              className="field"
              required
              maxLength={40}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="labelled">
            {t('memberLanguage')}
            <select
              className="field"
              value={language}
              onChange={(event) => setLanguage(event.target.value as Language)}
            >
              {LANGUAGES.map((item) => (
                <option key={item} value={item}>
                  {languageNames[item]}
                </option>
              ))}
            </select>
          </label>
          <label className="labelled">
            {t('addPhone')}
            <input
              className="field"
              type="tel"
              required
              placeholder="+91"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </label>
          <label className="choice">
            <input
              type="checkbox"
              checked={callOptIn}
              onChange={(event) => setCallOptIn(event.target.checked)}
            />
            <span>{t('consentNote')}</span>
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <UserPlus aria-hidden="true" />
            <span>{t('addMember')}</span>
          </button>
        </form>
      )}
    </div>
  )
}
