import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Users, Volume2 } from 'lucide-react'
import type { Language, Session } from '../../shared/api'
import { publicApi } from '../lib/api'
import { translator } from '../i18n'
import { storeSession, saveSessions } from '../lib/sessions'

type Props = { sessions: Session[]; onSessionsChange: (sessions: Session[], token?: string | null) => void }
type FormMode = 'create' | 'join' | null

export function Home({ sessions, onSessionsChange }: Props) {
  const inviteFromUrl = new URLSearchParams(location.search).get('invite') ?? ''
  const [mode, setMode] = useState<FormMode>(inviteFromUrl ? 'join' : null)
  const [language, setLanguage] = useState<Language>('en')
  const [name, setName] = useState('')
  const [groupName, setGroupName] = useState('')
  const [inviteCode, setInviteCode] = useState(inviteFromUrl)
  const [phone, setPhone] = useState('')
  const [callOptIn, setCallOptIn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [inviteGroupName, setInviteGroupName] = useState('')
  const t = translator(language)

  useEffect(() => {
    if (!inviteCode.trim()) return
    let current = true
    publicApi.invite(inviteCode.trim()).then((data) => { if (current) setInviteGroupName(data.groupName) }).catch((reason: unknown) => {
      if (current) setError(reason instanceof Error ? reason.message : String(reason))
    })
    return () => { current = false }
  }, [inviteCode])

  const openSession = (session: Session) => {
    const next = storeSession(session)
    onSessionsChange(next, session.token)
  }

  const tryDemo = async () => {
    setBusy(true)
    setError('')
    try {
      const { sessions: demoSessions } = await publicApi.demo()
      const all = [...sessions.filter((item) => !demoSessions.some((demo) => demo.token === item.token)), ...demoSessions]
      saveSessions(all, demoSessions[0]?.token ?? null)
      onSessionsChange(all, demoSessions[0]?.token ?? null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const contact = { name: name.trim(), language, ...(phone.trim() ? { phone: phone.trim(), callOptIn } : {}) }
      const session = mode === 'create'
        ? await publicApi.createGroup({ ...contact, groupName: groupName.trim() })
        : await publicApi.join({ ...contact, inviteCode: inviteCode.trim() })
      openSession(session)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  return <main className="home-shell">
    <section className="home-card" aria-labelledby="home-title">
      <div className="brand-mark"><Users aria-hidden="true" /><span>Common Ground</span></div>
      <h1 id="home-title">{t('appName')}</h1>
      <p className="home-tagline">{t('tagline')}</p>
      {!mode ? <div className="home-actions">
        <button className="button button-primary button-large" onClick={tryDemo} disabled={busy}><Volume2 aria-hidden="true" />{t('tryDemo')}</button>
        <button className="button button-secondary button-large" onClick={() => setMode('create')}><Users aria-hidden="true" />{t('createGroup')}</button>
        <button className="button button-secondary button-large" onClick={() => setMode('join')}><ArrowRight aria-hidden="true" />{t('joinGroup')}</button>
      </div> : <form className="entry-form" onSubmit={submit}>
        <button className="text-button back-button" type="button" onClick={() => { setMode(null); setError('') }}><ArrowLeft aria-hidden="true" />{t('back')}</button>
        <h2>{mode === 'create' ? t('createGroup') : t('joinGroup')}</h2>
        {mode === 'create' ? <label>{t('groupName')}<input required value={groupName} onChange={(event) => setGroupName(event.target.value)} /></label> : <>
          <label>{t('inviteCode')}<input required value={inviteCode} onChange={(event) => setInviteCode(event.target.value)} autoComplete="off" /></label>
          {inviteGroupName && <p className="invite-preview">{inviteGroupName}</p>}
        </>}
        <label>{t('yourName')}<input required value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" /></label>
        <label>{t('yourLanguage')}<select value={language} onChange={(event) => setLanguage(event.target.value as Language)}>{([['ml', 'Malayalam'], ['hi', 'Hindi'], ['ta', 'Tamil'], ['en', 'English']] as [Language, string][]).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label>
        <label>{t('phoneOptional')}<input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" /></label>
        {phone.trim() && <label className="check-row"><input type="checkbox" checked={callOptIn} onChange={(event) => setCallOptIn(event.target.checked)} />{t('allowCalls')}</label>}
        <button className="button button-primary button-large" type="submit" disabled={busy}>{mode === 'create' ? t('create') : t('join')}</button>
      </form>}
      {error && <p className="alert-banner" role="alert">{error}</p>}
    </section>
  </main>
}
