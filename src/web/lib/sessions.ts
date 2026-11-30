import type { Session } from '../../shared/api'

const sessionsKey = 'common-ground.sessions'
const activeKey = 'common-ground.active-token'

export function getSessions(): Session[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(sessionsKey) ?? '[]')
    return Array.isArray(parsed) ? (parsed as Session[]) : []
  } catch {
    return []
  }
}

export function getActiveToken(): string | null {
  return localStorage.getItem(activeKey)
}

export function saveSessions(sessions: Session[], activeToken = getActiveToken()): void {
  localStorage.setItem(sessionsKey, JSON.stringify(sessions))
  if (activeToken) localStorage.setItem(activeKey, activeToken)
  else localStorage.removeItem(activeKey)
}

export function activateSession(token: string): void {
  localStorage.setItem(activeKey, token)
}

export function removeSession(token: string): Session[] {
  const sessions = getSessions().filter((session) => session.token !== token)
  saveSessions(sessions, getActiveToken() === token ? sessions[0]?.token ?? null : getActiveToken())
  if (!sessions.length) localStorage.removeItem(activeKey)
  return sessions
}

export function storeSession(session: Session): Session[] {
  const sessions = getSessions().filter((item) => item.memberId !== session.memberId)
  sessions.push(session)
  saveSessions(sessions, session.token)
  return sessions
}

export function removeGroupSessions(groupId: string): Session[] {
  const sessions = getSessions().filter((session) => session.groupId !== groupId)
  const active = sessions.some((session) => session.token === getActiveToken()) ? getActiveToken() : null
  saveSessions(sessions, active)
  return sessions
}
