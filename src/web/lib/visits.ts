import type { GroupState, Session } from '../../shared/api'
import { planSnapshot, type PlanVisit } from './plan'

const key = (session: Session) => `common-ground.visit:${session.profileId ?? session.memberId}:${session.groupId}`
export function readVisit(session: Session): PlanVisit | undefined {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key(session)) ?? 'null')
    if (!raw || typeof raw !== 'object' || !('decisions' in raw) || !raw.decisions || typeof raw.decisions !== 'object' || Array.isArray(raw.decisions)) return undefined
    return raw as PlanVisit
  } catch { return undefined }
}
export function saveVisit(session: Session, state: GroupState): void {
  try { localStorage.setItem(key(session), JSON.stringify(planSnapshot(state))) } catch { /* Playback still works if storage is unavailable. */ }
}
