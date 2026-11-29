import { createContext, useContext } from 'react'
import type { GroupState, Session } from '../../shared/api'
import type { Translate } from '../i18n'
import type { PlanVisit } from './plan'
import type { Api } from './api'

export type GroupContextValue = {
  state: GroupState
  session: Session
  api: Api
  t: Translate
  run: (action: () => Promise<unknown>) => Promise<boolean>
  busy: boolean
  previousVisit?: PlanVisit
  recapEntry: number
  spokenRecapEntry: { current: number }
  active: boolean
}

export const GroupContext = createContext<GroupContextValue | null>(null)

export function useGroup(): GroupContextValue {
  const value = useContext(GroupContext)
  if (!value) throw new Error('useGroup must be used inside a group')
  return value
}
