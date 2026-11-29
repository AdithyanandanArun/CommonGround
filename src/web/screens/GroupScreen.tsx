import { useEffect, useMemo, useState } from 'react'
import { Bell, LogOut, MessagesSquare, Settings, Users, Vote, Phone } from 'lucide-react'
import type { Session } from '../../shared/api'
import { Composer } from '../voice/Composer'
import { NotificationsPanel } from '../panels/NotificationsPanel'
import { PhonePanel } from '../panels/PhonePanel'
import { MembersPanel } from '../panels/MembersPanel'
import { SettingsPanel } from '../panels/SettingsPanel'
import { languageNames, translator } from '../i18n'
import { GroupContext } from '../lib/context'
import { removeSession } from '../lib/sessions'
import { useGroupState } from '../lib/useGroupState'
import { DecisionList } from '../components/DecisionList'
import { ListenLatest } from '../components/ListenLatest'
import { MessageList } from '../components/MessageList'
import { PersonaSwitcher } from '../components/PersonaSwitcher'

type Tab = 'conversation' | 'decisions' | 'phone' | 'members' | 'settings'
type Props = { session: Session; sessions: Session[]; onSelectSession: (session: Session) => void; onLeave: () => void }

export function GroupScreen({ session, sessions, onSelectSession, onLeave }: Props) {
  const group = useGroupState(session)
  const [tab, setTab] = useState<Tab>('conversation')
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const context = useMemo(() => {
    if (!group.state) return null
    const t = translator(group.state.me.language)
    return {
      state: group.state, session, api: group.api, t, busy,
      run: async (action: () => Promise<unknown>) => {
        setBusy(true)
        try {
          await action()
          group.setError('')
          await group.refresh()
          return true
        } catch (reason) {
          group.setError(reason instanceof Error ? reason.message : String(reason))
          try { await group.refresh() } catch { return false }
          return false
        } finally {
          setBusy(false)
        }
      },
    }
  }, [group.state, group.api, group.refresh, group.setError, session, busy])

  useEffect(() => {
    if (group.invalid) onLeave()
  }, [group.invalid, onLeave])

  if (group.invalid) {
    return null
  }
  if (group.loading || !group.state || !context) return <main className="loading-screen"><p>{group.error || translator(session.language)('loading')}</p></main>

  const { state, t } = context
  const unread = state.notifications.filter((item) => item.memberId === state.me.id && !item.read).length
  const tabs: { id: Tab; label: string; icon: typeof MessagesSquare }[] = [
    { id: 'conversation', label: t('conversation'), icon: MessagesSquare },
    { id: 'decisions', label: t('decisions'), icon: Vote },
    { id: 'phone', label: t('phone'), icon: Phone },
    { id: 'members', label: t('members'), icon: Users },
    { id: 'settings', label: t('settings'), icon: Settings },
  ]
  const leave = () => {
    for (const item of sessions) if (item.groupId === session.groupId) removeSession(item.token)
    onLeave()
  }
  const panel = tab === 'phone' ? <PhonePanel /> : tab === 'members' ? <MembersPanel /> : tab === 'settings' ? <><SettingsPanel /><button className="button button-warn leave-button" onClick={leave}><LogOut aria-hidden="true" />{t('leave')}</button></> : null

  return <GroupContext.Provider value={context}>
    <div className={`group-app ${group.reconnecting ? 'is-reconnecting' : ''}`}>
      <header className="topbar">
        <div className="group-identity"><span className="brand-dot" aria-hidden="true" /><div><strong>{state.group.name}</strong><span>{t('inviteCode')}: {state.group.inviteCode}</span></div></div>
        <nav className="desktop-nav" aria-label={t('settings')}>
          {tabs.filter((item) => item.id !== 'decisions').map(({ id, label, icon: Icon }) => <button key={id} className={`nav-button ${tab === id || (id === 'conversation' && tab === 'decisions') ? 'active' : ''}`} onClick={() => { setTab(id); setNotificationsOpen(false) }}><Icon aria-hidden="true" />{label}</button>)}
        </nav>
        <div className="topbar-tools">
          <span className="language-chip">{languageNames[state.me.language]}</span>
          <PersonaSwitcher sessions={sessions} onSelect={onSelectSession} />
          <button className="icon-text-button notification-button" aria-label={`${t('notifications')} ${unread}`} onClick={() => setNotificationsOpen((open) => !open)}><Bell aria-hidden="true" /><span>{t('notifications')}</span>{unread > 0 && <b className="notification-count">{unread}</b>}</button>
        </div>
      </header>
      {group.reconnecting && <div className="reconnect-banner" role="status">{t('reconnecting')}</div>}
      {group.error && <div className="alert-banner app-alert" role="alert">{group.error}</div>}
      <main className="group-layout">
        {notificationsOpen ? <section className="single-panel"><NotificationsPanel /></section> : <>
          <section className={`conversation-panel ${tab === 'conversation' ? 'pane-active' : ''}`} aria-label={t('conversation')}>
            <ListenLatest />
            <MessageList />
            <Composer />
          </section>
          <section className={`decisions-panel ${tab === 'decisions' ? 'pane-active' : ''}`} aria-label={t('decisions')}><DecisionList /></section>
          <section className={`utility-panel ${tab === 'phone' || tab === 'members' || tab === 'settings' ? 'pane-active' : ''}`}>{panel}</section>
        </>}
      </main>
      <nav className="mobile-tabs" aria-label={t('conversation')}>
        {tabs.map(({ id, label, icon: Icon }) => <button key={id} className={tab === id ? 'active' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => { setTab(id); setNotificationsOpen(false) }}><Icon aria-hidden="true" /><span>{label}</span></button>)}
      </nav>
    </div>
  </GroupContext.Provider>
}
