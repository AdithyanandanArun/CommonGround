import { ChevronDown, LogIn, LogOut } from 'lucide-react'
import type { Session } from '../../shared/api'
import { languageNames } from '../i18n'
import { useGroup } from '../lib/context'

export function PersonaSwitcher({ sessions, onSelect, onLogin, onLogout }: { sessions: Session[]; onSelect: (session: Session) => void; onLogin: () => void; onLogout: () => void }) {
  const { state, session, t } = useGroup()
  const profiles = [...new Map(sessions.map((item) => [item.profileId ?? item.memberId, item])).values()]
  return <details className="profile-menu">
    <summary><span className="avatar avatar-navy">{state.me.name.split(/\s+/).map((word) => word[0]).slice(0, 2).join('').toUpperCase()}</span><span className="profile-copy"><strong>{state.me.name}</strong><small>{languageNames[state.me.language]}</small></span><ChevronDown size={18} /></summary>
    <div className="profile-options">{state.testingMode && <p>{t('localSwitch')}</p>}{(state.testingMode ? profiles : []).map((profile) => {
      const target = sessions.find((item) => item.groupId === session.groupId && (item.profileId ?? item.memberId) === (profile.profileId ?? profile.memberId)) ?? profile
      return <button key={profile.profileId ?? profile.memberId} aria-current={target.token === session.token ? 'true' : undefined} onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onSelect(target) }}>{target.name}<small>{target.groupName}</small></button>
    })}<button onClick={onLogin}><LogIn size={16} />{t('loginCreate')}</button><button onClick={onLogout}><LogOut size={16} />{t('logOut')}</button></div>
  </details>
}
