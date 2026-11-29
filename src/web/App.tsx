import { useEffect, useState } from 'react'
import type { Session } from '../shared/api'
import { Home } from './screens/Home'
import { GroupScreen } from './screens/GroupScreen'
import { activateSession, getActiveToken, getSessions } from './lib/sessions'

export default function App() {
  const [sessions, setSessions] = useState<Session[]>(() => getSessions())
  const [activeToken, setActiveToken] = useState<string | null>(() => getActiveToken() ?? getSessions()[0]?.token ?? null)
  const activeSession = sessions.find((session) => session.token === activeToken) ?? null

  useEffect(() => {
    if (activeSession && activeSession.token !== activeToken) {
      setActiveToken(activeSession.token)
      activateSession(activeSession.token)
    }
  }, [activeSession, activeToken])

  const onSessionsChange = (next: Session[], token = activeToken) => {
    setSessions(next)
    setActiveToken(token)
  }

  const onSessionRemoved = () => {
    const next = getSessions()
    setSessions(next)
    const token = getActiveToken()
    setActiveToken(token && next.some((session) => session.token === token) ? token : next[0]?.token ?? null)
  }

  return activeSession
    ? <GroupScreen key={activeSession.token} session={activeSession} sessions={sessions} onSelectSession={(session) => { activateSession(session.token); setActiveToken(session.token) }} onLeave={onSessionRemoved} />
    : <Home sessions={sessions} onSessionsChange={onSessionsChange} />
}
