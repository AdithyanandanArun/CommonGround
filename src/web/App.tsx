import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '../shared/api'
import { Home } from './screens/Home'
import { GroupScreen } from './screens/GroupScreen'
import { SignIn } from './screens/SignIn'
import { activateSession, getActiveToken, getSessions, saveSessions } from './lib/sessions'
import { accessApi, accessErrorMessage, claimStorage, clearAppData, restoreAccount, type AccessStatus, type AccessVerified } from './lib/access'
import { PublicModeContext, type PublicModeValue } from './lib/publicMode'

type Gate =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'signin'; status: AccessStatus }
  | { phase: 'ready'; status: AccessStatus }

/**
 * In public mode nothing stored in the browser is read until the server confirms who is signed in.
 * Local mode (the default) goes straight to the workspace as before.
 */
export default function App() {
  const [gate, setGate] = useState<Gate>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const purge = useRef(false)

  useEffect(() => {
    let current = true
    setGate({ phase: 'loading' })
    accessApi.status().then((status) => {
      if (!current) return
      if (!status.enabled) setGate({ phase: 'ready', status })
      else if (status.signedIn && status.accountId) { claimStorage(status.accountId); setGate({ phase: 'ready', status }) }
      else setGate({ phase: 'signin', status })
    }).catch((reason: unknown) => { if (current) setGate({ phase: 'error', message: accessErrorMessage(reason) }) })
    return () => { current = false }
  }, [attempt])

  // Clear after the workspace has unmounted, because it saves a visit recap when it closes.
  useEffect(() => {
    if (gate.phase === 'signin' && purge.current) { purge.current = false; clearAppData() }
  }, [gate])

  const signOut = useCallback(async () => {
    await accessApi.signOut()
    purge.current = true
    setGate((previous) => 'status' in previous ? { phase: 'signin', status: { ...previous.status, signedIn: false, accountId: undefined } } : previous)
  }, [])
  const verified = (result: AccessVerified) => {
    restoreAccount(result)
    setGate((previous) => 'status' in previous ? { phase: 'ready', status: { ...previous.status, signedIn: true, accountId: result.accountId } } : previous)
  }
  const publicMode = useMemo<PublicModeValue>(() => gate.phase === 'ready' && gate.status.enabled ? { enabled: true, signOut } : { enabled: false }, [gate, signOut])

  if (gate.phase === 'loading') return <main className="loading-screen"><p role="status">Loading</p></main>
  if (gate.phase === 'error') return <main className="loading-screen"><div className="access-retry"><p role="alert">{gate.message}</p><button type="button" className="button button-primary" onClick={() => setAttempt((count) => count + 1)}>Try again</button></div></main>
  if (gate.phase === 'signin') return <SignIn status={gate.status} onVerified={verified} />
  return <PublicModeContext.Provider value={publicMode}><Workspace key={gate.status.accountId ?? 'local'} /></PublicModeContext.Provider>
}

function Workspace() {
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
