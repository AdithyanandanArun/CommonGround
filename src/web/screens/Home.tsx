import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, LogIn, Users, Volume2 } from 'lucide-react'
import type { Session } from '../../shared/api'
import { createApi, publicApi } from '../lib/api'
import { translator } from '../i18n'
import { storeSession, saveSessions } from '../lib/sessions'

type Props = { identity?: Session; sessions: Session[]; onSessionsChange: (sessions: Session[], token?: string | null) => void; onBack?: () => void; initialMode?: 'create' | 'join' }
type FormMode = 'create' | 'join' | null

export function Home({ sessions, onSessionsChange, onBack, initialMode, identity }: Props) {
  const inviteFromUrl = new URLSearchParams(location.search).get('invite') ?? ''
  const [mode, setMode] = useState<FormMode>(initialMode ?? (inviteFromUrl ? 'join' : null))
  const language = 'en' as const
  const [name, setName] = useState(identity?.name ?? '')
  const [groupName, setGroupName] = useState('')
  const [inviteCode, setInviteCode] = useState(inviteFromUrl)
  const normalizedInviteCode = (() => {
    const value = inviteCode.trim()
    if (!value.includes('?')) return value
    try { return new URL(value, location.origin).searchParams.get('invite') ?? value } catch { return value }
  })()
  const [phone, setPhone] = useState('')
  const [callOptIn, setCallOptIn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [inviteGroupName, setInviteGroupName] = useState('')
  const t = translator(language)

  useEffect(() => {
    setInviteGroupName('')
    setError('')
    if (!normalizedInviteCode) return
    let current = true
    publicApi.invite(normalizedInviteCode).then((data) => { if (current) setInviteGroupName(data.groupName) }).catch((reason: unknown) => {
      if (current) setError(reason instanceof Error ? reason.message : String(reason))
    })
    return () => { current = false }
  }, [normalizedInviteCode])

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
      const session = identity
        ? mode === 'create' ? await createApi(identity.token).createGroup(groupName.trim()) : await createApi(identity.token).joinWithProfile(normalizedInviteCode)
        : mode === 'create' ? await publicApi.createGroup({ ...contact, groupName: groupName.trim() }) : await publicApi.join({ ...contact, inviteCode: normalizedInviteCode })
      openSession(session)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  const menu = <div className="home-actions">
        <button className="button button-primary button-large" onClick={tryDemo} disabled={busy}><Volume2 aria-hidden="true" />{t('tryDemo')}</button>
        <button className="button button-secondary button-large" onClick={() => setMode('create')}><Users aria-hidden="true" />{t('createGroup')}</button>
        <button className="button button-secondary button-large" onClick={() => setMode('join')}><LogIn aria-hidden="true" />{t('joinGroup')}</button>
      </div>

  return <main className="home-shell">
    <div className="home-blob home-blob-a" aria-hidden="true" /><div className="home-blob home-blob-b" aria-hidden="true" />
    <div className="home-layout">
      <section className="home-card" aria-labelledby="home-title">
        {onBack && !mode && <button className="text-button" onClick={onBack}><ArrowLeft />{t('back')}</button>}
        <div className="home-brand"><span className="logo-mark" aria-hidden="true"><span /><span /><span /></span><span>Common Ground</span></div>
        <h1 id="home-title">{t('appName')}</h1>
        <p className="home-tagline">{t('tagline')}</p>
        <div className="home-step" key={mode ?? 'menu'}>
          {!mode ? menu : <form className="entry-form" onSubmit={submit}>
            <button className="text-button back-button" type="button" onClick={() => { if (onBack) onBack(); else { setMode(null); setError('') } }}><ArrowLeft aria-hidden="true" />{t('back')}</button>
            <h2>{mode === 'create' ? t('createGroup') : t('joinGroup')}</h2>
            {mode === 'create' ? <label>{t('groupName')}<input required maxLength={60} value={groupName} onChange={(event) => setGroupName(event.target.value)} /></label> : <>
              <label>{t('joinCodeOrLink')}<input required maxLength={1024} value={inviteCode} onChange={(event) => setInviteCode(event.target.value)} autoComplete="off" /></label>
              {inviteGroupName && <p className="invite-preview">{inviteGroupName}</p>}
            </>}
            {identity ? <p className="identity-note">{t('continuingAs')} <strong>{identity.name}</strong></p> : <>
              <label>{t('yourName')}<input required maxLength={40} value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" /></label>
              <label>{t('phoneOptional')}<input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" /></label>
              {phone.trim() && <label className="check-row"><input type="checkbox" checked={callOptIn} onChange={(event) => setCallOptIn(event.target.checked)} />{t('allowCalls')}</label>}
            </>}
            <p className="panel-note">{t('englishModeNote')}</p>
            <button className="button button-primary button-large" type="submit" disabled={busy}>{mode === 'create' ? t('create') : t('join')}</button>
          </form>}
        </div>
        {error && <p className="alert-banner" role="alert">{error}</p>}
      </section>
      <div className="home-preview" aria-hidden="true">
        <div className="preview-col preview-nav"><span className="preview-logo" />{[0, 1, 2, 3].map((i) => <span key={i} className={`preview-row ${i === 1 ? 'is-active' : ''}`}><i /><b /></span>)}</div>
        <div className="preview-col preview-chat">
          <span className="preview-bubble left"><b /><b /></span>
          <span className="preview-bubble right"><b /><b /></span>
          <span className="preview-bubble left short"><b /></span>
          <span className="preview-voice"><i /><i /><i /><i /><i /><i /><i /></span>
        </div>
        <div className="preview-col preview-plan">
          <span className="preview-card agreed"><b /><b /></span>
          <span className="preview-card reopened"><b /><b /></span>
          <span className="preview-card"><b /></span>
        </div>
      </div>
    </div>
  </main>
}
