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
    <div className="home-layout">
    <section className="home-card" aria-labelledby="home-title">
      {onBack && !mode && <button className="text-button" onClick={onBack}><ArrowLeft />{t('back')}</button>}
      <div className="home-brand"><span className="logo-mark" aria-hidden="true"><span /><span /><span /></span><span>Common Ground</span></div>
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
    <svg className="home-preview" viewBox="0 0 480 360" aria-hidden="true" focusable="false">
      <rect x="12" y="12" width="102" height="336" rx="16" fill="#faf5eb" stroke="#e4dccd" />
      <rect x="22" y="24" width="24" height="24" rx="7" fill="#223559" />
      <circle cx="34" cy="74" r="10" fill="#cfd8e8" />
      <rect x="50" y="71" width="50" height="6" rx="3" fill="#d3c9b6" />
      <rect x="18" y="96" width="90" height="32" rx="10" fill="#223559" />
      <circle cx="34" cy="112" r="10" fill="#7f97c0" />
      <rect x="50" y="109" width="46" height="6" rx="3" fill="#e4eaf4" />
      <circle cx="34" cy="150" r="10" fill="#cfd8e8" />
      <rect x="50" y="147" width="44" height="6" rx="3" fill="#d3c9b6" />
      <circle cx="34" cy="188" r="10" fill="#cfd8e8" />
      <rect x="50" y="185" width="48" height="6" rx="3" fill="#d3c9b6" />

      <rect x="124" y="12" width="204" height="336" rx="16" fill="#fffcf7" stroke="#e4dccd" />
      <rect x="136" y="68" width="136" height="44" rx="12" fill="#f5eee1" />
      <rect x="148" y="82" width="108" height="6" rx="3" fill="#d3c9b6" />
      <rect x="148" y="95" width="72" height="6" rx="3" fill="#d3c9b6" />
      <rect x="180" y="126" width="136" height="44" rx="12" fill="#223559" />
      <rect x="192" y="140" width="108" height="6" rx="3" fill="#cfd8e8" />
      <rect x="192" y="153" width="72" height="6" rx="3" fill="#cfd8e8" />
      <rect x="136" y="184" width="92" height="30" rx="12" fill="#f5eee1" />
      <rect x="148" y="196" width="64" height="6" rx="3" fill="#d3c9b6" />
      <rect x="136" y="296" width="180" height="40" rx="20" fill="#f0f3f9" />
      <rect x="199" y="310" width="4" height="12" rx="2" fill="#3b5a8c" />
      <rect x="208" y="305" width="4" height="22" rx="2" fill="#3b5a8c" />
      <rect x="217" y="308" width="4" height="16" rx="2" fill="#3b5a8c" />
      <rect x="226" y="303" width="4" height="26" rx="2" fill="#3b5a8c" />
      <rect x="235" y="308" width="4" height="16" rx="2" fill="#3b5a8c" />
      <rect x="244" y="305" width="4" height="22" rx="2" fill="#3b5a8c" />
      <rect x="253" y="310" width="4" height="12" rx="2" fill="#3b5a8c" />

      <rect x="338" y="12" width="130" height="336" rx="16" fill="#faf5eb" stroke="#e4dccd" />
      <rect x="348" y="24" width="110" height="56" rx="10" fill="#fffcf7" stroke="#e4dccd" />
      <rect x="348" y="24" width="4" height="56" rx="2" fill="#3d7658" />
      <rect x="362" y="40" width="80" height="6" rx="3" fill="#d3c9b6" />
      <rect x="362" y="55" width="54" height="6" rx="3" fill="#d3c9b6" />
      <rect x="348" y="92" width="110" height="56" rx="10" fill="#fdf3ee" stroke="#e4b7a7" />
      <rect x="348" y="92" width="4" height="56" rx="2" fill="#a9472f" />
      <rect x="362" y="108" width="80" height="6" rx="3" fill="#d3c9b6" />
      <rect x="362" y="123" width="54" height="6" rx="3" fill="#d3c9b6" />
      <rect x="348" y="160" width="110" height="44" rx="10" fill="#fffcf7" stroke="#e4dccd" />
      <rect x="348" y="160" width="4" height="44" rx="2" fill="#3b5a8c" />
      <rect x="362" y="179" width="74" height="6" rx="3" fill="#d3c9b6" />
    </svg>
    </div>
  </main>
}
