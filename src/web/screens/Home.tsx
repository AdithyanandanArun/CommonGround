import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, LogIn, Users, Volume2 } from 'lucide-react'
import type { Session } from '../../shared/api'
import { createApi, publicApi } from '../lib/api'
import { readAccount } from '../lib/auth'
import { translator } from '../i18n'
import { storeSession, saveSessions } from '../lib/sessions'

type Props = { identity?: Session; sessions: Session[]; onSessionsChange: (sessions: Session[], token?: string | null) => void; onBack?: () => void; onLogout?: () => void; initialMode?: 'create' | 'join' }
type FormMode = 'create' | 'join' | null

export function Home({ sessions, onSessionsChange, onBack, initialMode, identity, onLogout }: Props) {
  const inviteFromUrl = new URLSearchParams(location.search).get('invite') ?? ''
  const [mode, setMode] = useState<FormMode>(initialMode ?? (inviteFromUrl ? 'join' : null))
  const account = readAccount()
  const language = identity?.language ?? account?.account.language ?? 'en'
  const [name, setName] = useState(identity?.name ?? account?.account.name ?? '')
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
      const session = account && (!identity || identity.profileId === account.account.id)
        ? await publicApi.accountGroup(account.token, mode === 'create' ? { groupName: groupName.trim(), phone: phone.trim(), callOptIn } : { inviteCode: normalizedInviteCode, phone: phone.trim(), callOptIn })
        : identity
        ? mode === 'create' ? await createApi(identity.token).createGroup(groupName.trim()) : await createApi(identity.token).joinWithProfile(normalizedInviteCode)
        : mode === 'create' ? await publicApi.createGroup({ ...contact, groupName: groupName.trim() }) : await publicApi.join({ ...contact, inviteCode: normalizedInviteCode })
      if (mode === 'create') sessionStorage.setItem('common-ground.invite-after-create', session.groupId)
      if (identity) await createApi(session.token).updateMe({ phone: phone.trim(), callOptIn: Boolean(phone.trim() && callOptIn) })
      openSession(session)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  return <main className="home-shell">
    <section className="home-card" aria-labelledby="home-title">
      {onBack && !mode && <button className="text-button" onClick={onBack}><ArrowLeft />{t('back')}</button>}
      <div className="brand-mark"><Users aria-hidden="true" /><span>Common Ground</span></div>
      {account && onLogout && <button className="text-button" onClick={onLogout}>Log out ({account.account.name})</button>}
      <h1 id="home-title">{t('appName')}</h1>
      <p className="home-tagline">{t('tagline')}</p>
      {!mode ? <div className="home-actions">
        <section className="home-start" aria-labelledby="home-start-title">
          <h2 id="home-start-title">{t('startTitle')}</h2>
          <p>{t('startBody')}</p>
        </section>
        <button className="button button-primary button-large" onClick={tryDemo} disabled={busy}><Volume2 aria-hidden="true" />{t('tryDemo')}</button>
        <button className="button button-secondary button-large" onClick={() => setMode('create')}><Users aria-hidden="true" />{t('createGroup')}</button>
        <button className="button button-secondary button-large" onClick={() => setMode('join')}><LogIn aria-hidden="true" />{t('joinGroup')}</button>
      </div> : <form className="entry-form" onSubmit={submit}>
        <button className="text-button back-button" type="button" onClick={() => { if (onBack) onBack(); else { setMode(null); setError('') } }}><ArrowLeft aria-hidden="true" />{t('back')}</button>
        <h2>{mode === 'create' ? t('createGroup') : t('joinGroup')}</h2>
        {mode === 'create' ? <label>{t('groupName')}<input required maxLength={60} value={groupName} onChange={(event) => setGroupName(event.target.value)} /></label> : <>
          <label>{t('joinCodeOrLink')}<input required maxLength={1024} value={inviteCode} onChange={(event) => setInviteCode(event.target.value)} autoComplete="off" /></label>
          {inviteGroupName && <p className="invite-preview">{inviteGroupName}</p>}
        </>}
        {identity || account ? <p className="identity-note">{t('continuingAs')} <strong>{identity?.name ?? account?.account.name}</strong></p> : <>
          <label>{t('yourName')}<input required maxLength={40} value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" /></label>
        </>}
        <label>{t('phoneOptional')}<input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" /></label>
        <label className="check-row"><input type="checkbox" checked={callOptIn} disabled={!phone.trim()} onChange={(event) => setCallOptIn(event.target.checked)} />{t('allowCalls')}</label>
        {mode === 'create' && <p className="panel-note">{t('createVoiceNote')}</p>}
        <p className="panel-note">Call consent is optional and applies only to this group. Add a phone number to enable it. Real calls are not enabled yet.</p>
        <button className="button button-primary button-large" type="submit" disabled={busy}>{mode === 'create' ? t('create') : t('join')}</button>
      </form>}
      {error && <p className="alert-banner" role="alert">{error}</p>}
    </section>
  </main>
}
