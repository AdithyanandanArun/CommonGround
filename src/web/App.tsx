import { useEffect, useState } from 'react'
import type { AuthResult, Session } from '../shared/api'
import { AuthScreen } from './screens/AuthScreen'
import { readAccount, saveAccount } from './lib/auth'
import { publicApi } from './lib/api'
import { Home } from './screens/Home'
import { GroupScreen } from './screens/GroupScreen'
import { activateSession, getActiveToken, getSessions, saveSessions } from './lib/sessions'

export default function App() {
  const [account, setAccount] = useState(readAccount)
  const [authOpen, setAuthOpen] = useState(() => localStorage.getItem('common-ground.logged-out') === 'true' || !readAccount())
  const [authIdentity, setAuthIdentity] = useState<Session | undefined>(() => !readAccount() ? getSessions().find((item) => item.token === getActiveToken()) : undefined)
  useEffect(() => {
    if (!account) return
    let current = true
    publicApi.accountMe(account.token).then((result) => {
      if (!current) return
      const next = [...getSessions().filter((item) => item.profileId !== account.account.id), ...result.sessions]
      saveSessions(next); setSessions(next)
    }).catch((error) => { if (current && error.status === 401) { saveAccount(null); setAccount(null); setAuthOpen(true) } })
    return () => { current = false }
  }, [account?.token])
  const authenticated = (result: AuthResult) => {
    saveAccount(result); setAccount(result); setAuthOpen(false); setAuthIdentity(undefined)
    localStorage.removeItem('common-ground.logged-out')
    const next = result.sessions
    saveSessions(next, result.sessions[0]?.token ?? null); setSessions(next); setActiveToken(result.sessions[0]?.token ?? null)
  }
  const logout = () => {
    if (account) void publicApi.logout(account.token).catch(() => undefined)
    saveSessions([], null); setSessions([]); setActiveToken(null)
    saveAccount(null); setAccount(null); setAuthIdentity(undefined); setAuthOpen(true)
    localStorage.setItem('common-ground.logged-out', 'true')
  }
  const [sessions, setSessions] = useState<Session[]>(() => getSessions())
  const [activeToken, setActiveToken] = useState<string | null>(() => getActiveToken() ?? null)
  const [joiningInvite, setJoiningInvite] = useState(() => new URLSearchParams(location.search).has('invite'))
  const clearInvite = () => { const url = new URL(location.href); url.searchParams.delete('invite'); history.replaceState(null, '', url); setJoiningInvite(false) }
  const activeSession = sessions.find((session) => session.token === activeToken && (!account || session.profileId === account.account.id)) ?? (account ? sessions.find((item) => item.profileId === account.account.id) : sessions[0])

  const onSessionsChange = (next: Session[], token = activeToken) => {
    const selected = next.find((item) => item.token === token)
    if (account && selected && selected.profileId !== account.account.id) { saveAccount(null); setAccount(null) }
    clearInvite()
    saveSessions(next, token)
    setSessions(next)
    setActiveToken(token)
  }
  const onSessionRemoved = () => {
    const next = getSessions()
    setSessions(next)
    setActiveToken(getActiveToken() ?? next.find((item) => account && item.profileId === account.account.id)?.token ?? null)
  }

  if (authOpen) return <AuthScreen key={authIdentity?.token ?? 'login'} identity={authIdentity} onDone={authenticated} onBack={authIdentity ? () => setAuthOpen(false) : undefined} />

  if (joiningInvite) return <Home onLogout={logout} identity={activeSession} sessions={sessions} initialMode="join" onBack={clearInvite} onSessionsChange={onSessionsChange} />

  return activeSession
    ? <GroupScreen key={`${activeSession.groupId}:${activeSession.memberId}`} session={activeSession} sessions={sessions} onLogin={() => { setAuthIdentity(activeSession); setAuthOpen(true) }} onLogout={logout} onSelectSession={(session) => { if (account && session.profileId !== account.account.id) { saveAccount(null); setAccount(null) }; activateSession(session.token); setActiveToken(session.token) }} onLeave={onSessionRemoved} onSessionsChange={onSessionsChange} />
    : <Home onLogout={logout} sessions={sessions} onSessionsChange={onSessionsChange} />
}
