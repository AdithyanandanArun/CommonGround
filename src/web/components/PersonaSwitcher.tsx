import { UserRound } from 'lucide-react'
import type { Session } from '../../shared/api'
import { useGroup } from '../lib/context'

export function PersonaSwitcher({ sessions, onSelect }: { sessions: Session[]; onSelect: (session: Session) => void }) {
  const { session, t } = useGroup()
  const sameGroup = sessions.filter((item) => item.groupId === session.groupId)
  if (sameGroup.length < 2) return null
  return <label className="persona-switcher"><UserRound aria-hidden="true" /><span>{t('viewingAs')}</span><select value={session.token} onChange={(event) => {
    const selected = sameGroup.find((item) => item.token === event.target.value)
    if (selected) onSelect(selected)
  }}>{sameGroup.map((item) => <option key={item.token} value={item.token}>{item.name}</option>)}</select></label>
}
