import { ArrowLeft, Ear, Handshake, Mic, Plus, UserPlus, Users } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { LANGUAGES, type Language, type Session } from '../../shared/api'
import { languageNames, translator } from '../i18n'
import { publicApi } from '../lib/api'
import { saveSessions, storeSession } from '../lib/sessions'

type Props = {
  sessions: Session[]
  onSessionsChange: (sessions: Session[], token?: string | null) => void
}

const languageKey = 'common-ground.language'

function initialLanguage(): Language {
  const saved = localStorage.getItem(languageKey) ?? navigator.language.slice(0, 2)
  return LANGUAGES.find((language) => language === saved) ?? 'en'
}

export function Home({ sessions, onSessionsChange }: Props) {
  const invited = new URLSearchParams(location.search).get('invite') ?? ''
  const [mode, setMode] = useState<'create' | 'join' | null>(invited ? 'join' : null)
  const [language, setLanguage] = useState<Language>(initialLanguage)
  const [name, setName] = useState('')
  const [groupName, setGroupName] = useState('')
  const [inviteCode, setInviteCode] = useState(invited)
  const [phone, setPhone] = useState('')
  const [callOptIn, setCallOptIn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [inviteGroup, setInviteGroup] = useState('')
  const t = translator(language)

  useEffect(() => {
    document.documentElement.lang = language
    localStorage.setItem(languageKey, language)
  }, [language])

  useEffect(() => {
    setInviteGroup('')
    const code = inviteCode.trim()
    if (code.length < 8) return
    let current = true
    const timer = setTimeout(() => {
      publicApi
        .invite(code)
        .then((result) => current && setInviteGroup(result.groupName))
        .catch(() => undefined)
    }, 300)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [inviteCode])

  async function attempt(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  const explore = () =>
    attempt(async () => {
      const { sessions: sample } = await publicApi.demo()
      const all = [...sessions, ...sample]
      const token = sample[0]?.token ?? null
      saveSessions(all, token)
      onSessionsChange(all, token)
    })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void attempt(async () => {
      const contact = {
        name: name.trim(),
        language,
        ...(phone.trim() ? { phone: phone.trim(), callOptIn } : {}),
      }
      const session =
        mode === 'create'
          ? await publicApi.createGroup({ ...contact, groupName: groupName.trim() })
          : await publicApi.join({ ...contact, inviteCode: inviteCode.trim() })
      history.replaceState(null, '', '/')
      onSessionsChange(storeSession(session), session.token)
    })
  }

  return (
    <main className="home">
      <section className="hero">
        <p className="wordmark">
          <Users aria-hidden="true" /> {t('appName')}
        </p>
        <h1>{t('tagline')}</h1>
        <ol className="steps">
          <li>
            <Mic aria-hidden="true" />
            <span>{t('stepSpeak')}</span>
          </li>
          <li>
            <Handshake aria-hidden="true" />
            <span>{t('stepAgree')}</span>
          </li>
          <li>
            <Ear aria-hidden="true" />
            <span>{t('stepHear')}</span>
          </li>
        </ol>
      </section>

      <section className="entry">
        <fieldset className="languages">
          <legend>{t('yourLanguage')}</legend>
          {LANGUAGES.map((item) => (
            <label key={item} className={item === language ? 'pill is-selected' : 'pill'}>
              <input
                type="radio"
                name="language"
                className="sr-only"
                checked={item === language}
                onChange={() => setLanguage(item)}
              />
              {languageNames[item]}
            </label>
          ))}
        </fieldset>

        {mode === null ? (
          <div className="stack">
            <button
              type="button"
              className="btn btn-primary btn-large"
              onClick={() => setMode('create')}
            >
              <Plus aria-hidden="true" />
              <span>{t('createGroup')}</span>
            </button>
            <button
              type="button"
              className="btn btn-quiet btn-large"
              onClick={() => setMode('join')}
            >
              <UserPlus aria-hidden="true" />
              <span>{t('joinGroup')}</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-large"
              disabled={busy}
              onClick={() => void explore()}
            >
              {t('tryDemo')}
            </button>
          </div>
        ) : (
          <form className="stack" onSubmit={submit}>
            <button
              type="button"
              className="btn btn-ghost back"
              onClick={() => {
                setMode(null)
                setError('')
              }}
            >
              <ArrowLeft aria-hidden="true" />
              <span>{t('back')}</span>
            </button>
            <h2>{t(mode === 'create' ? 'createGroup' : 'joinGroup')}</h2>
            {mode === 'create' ? (
              <label className="labelled">
                {t('groupName')}
                <input
                  className="field"
                  required
                  maxLength={60}
                  value={groupName}
                  onChange={(event) => setGroupName(event.target.value)}
                />
              </label>
            ) : (
              <label className="labelled">
                {t('inviteCode')}
                <input
                  className="field"
                  required
                  autoComplete="off"
                  value={inviteCode}
                  onChange={(event) => setInviteCode(event.target.value)}
                />
                {inviteGroup && <strong className="invite-name">{inviteGroup}</strong>}
              </label>
            )}
            <label className="labelled">
              {t('yourName')}
              <input
                className="field"
                required
                maxLength={40}
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="labelled">
              {t('phoneOptional')}
              <input
                className="field"
                type="tel"
                autoComplete="tel"
                placeholder="+91"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            </label>
            {phone.trim() && (
              <label className="choice">
                <input
                  type="checkbox"
                  checked={callOptIn}
                  onChange={(event) => setCallOptIn(event.target.checked)}
                />
                <span>{t('allowCalls')}</span>
              </label>
            )}
            <button type="submit" className="btn btn-primary btn-large" disabled={busy}>
              {t(mode === 'create' ? 'create' : 'join')}
            </button>
          </form>
        )}
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
      </section>
    </main>
  )
}
