import { useState } from 'react'
import type { Session } from '../shared/api'
import { Home } from './screens/Home'
import { GroupScreen } from './screens/GroupScreen'
import { activateSession, getActiveToken, getSessions, saveSessions } from './lib/sessions'

export default function App() {
  const [sessions, setSessions] = useState<Session[]>(() => getSessions())
  const [activeToken, setActiveToken] = useState<string | null>(() => getActiveToken() ?? getSessions()[0]?.token ?? null)
  const [joiningInvite, setJoiningInvite] = useState(() => new URLSearchParams(location.search).has('invite'))
  const clearInvite = () => { const url = new URL(location.href); url.searchParams.delete('invite'); history.replaceState(null, '', url); setJoiningInvite(false) }
  const activeSession = sessions.find((session) => session.token === activeToken) ?? sessions[0]

  const onSessionsChange = (next: Session[], token = activeToken) => {
    clearInvite()
    saveSessions(next, token)
    setSessions(next)
    setActiveToken(token)
  }
  const onSessionRemoved = () => {
    const next = getSessions()
    setSessions(next)
    setActiveToken(getActiveToken() ?? next[0]?.token ?? null)
  }

  if (joiningInvite) return <Home identity={activeSession} sessions={sessions} initialMode="join" onBack={clearInvite} onSessionsChange={onSessionsChange} />

  return activeSession
    ? <GroupScreen key={activeSession.token} session={activeSession} sessions={sessions} onSelectSession={(session) => { activateSession(session.token); setActiveToken(session.token) }} onLeave={onSessionRemoved} onSessionsChange={onSessionsChange} />
    : <Home sessions={sessions} onSessionsChange={onSessionsChange} />
}
