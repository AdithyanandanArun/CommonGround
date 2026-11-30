import type { GroupState, Session } from '../../shared/api'
import { createApi } from './api'
import { planSnapshot, type PlanVisit } from './plan'

const key = (session: Session) => `common-ground.visit:${session.profileId ?? session.memberId}:${session.groupId}`
export function readVisit(session: Session): PlanVisit | undefined {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key(session)) ?? 'null')
    if (!raw || typeof raw !== 'object' || !('decisions' in raw) || !raw.decisions || typeof raw.decisions !== 'object' || Array.isArray(raw.decisions)) return undefined
    return raw as PlanVisit
  } catch { return undefined }
}
const pending = new Map<string, Promise<unknown>>()
export async function loadVisit(session: Session): Promise<PlanVisit | undefined> {
  await pending.get(key(session))
  try {
    const result = await createApi(session.token).visit()
    if (result.snapshot) { localStorage.setItem(key(session), JSON.stringify(result.snapshot)); return result.snapshot }
  } catch { /* Use last local snapshot while offline. */ }
  return readVisit(session)
}
export function saveVisit(session: Session, state: GroupState): void {
  const snapshot = planSnapshot(state)
  const task = fetch('/api/visit', {method:'PUT',headers:{'content-type':'application/json',authorization:`Bearer ${session.token}`},body:JSON.stringify({revision:state.revision ?? 0,snapshot}),keepalive:true}).catch(() => undefined)
  pending.set(key(session),task)
  void task.finally(() => { if (pending.get(key(session)) === task) pending.delete(key(session)) })
  try { localStorage.setItem(key(session), JSON.stringify(snapshot)) } catch { /* Playback still works if storage is unavailable. */ }
}
