import { useEffect, useMemo, useState, useRef } from 'react'
import { Activity, Bell, LogOut, MessagesSquare, Settings, Users, Vote, Phone, Menu, X, Search, Plus, Info, UserPlus } from 'lucide-react'
import type { Session } from '../../shared/api'
import { Home } from './Home'
import { readVisit, saveVisit, loadVisit } from '../lib/visits'
import { Composer } from '../voice/Composer'
import { NotificationsPanel } from '../panels/NotificationsPanel'
import { PhonePanel } from '../panels/PhonePanel'
import { MembersPanel } from '../panels/MembersPanel'
import { GroupSettingsPanel } from '../panels/GroupSettingsPanel'
import { readAccount, saveAccount } from '../lib/auth'
import { getSessions, saveSessions, removeGroupSessions } from '../lib/sessions'
import { SettingsPanel } from '../panels/SettingsPanel'
import { translator } from '../i18n'
import { GroupContext } from '../lib/context'
import { removeSession } from '../lib/sessions'
import { useGroupState } from '../lib/useGroupState'
import { DecisionsPanel } from '../panels/DecisionsPanel'
import { ListenLatest } from '../components/ListenLatest'
import { MessageList } from '../components/MessageList'
import { InviteDialog } from '../components/InviteDialog'
import { PersonaSwitcher } from '../components/PersonaSwitcher'

type Tab = 'conversation' | 'decisions' | 'phone' | 'members' | 'settings' | 'group-settings'
type Props = { session: Session; sessions: Session[]; onSelectSession: (session: Session) => void; onLeave: () => void; onLogin: () => void; onLogout: () => void; onSessionsChange: (sessions: Session[], token?: string | null) => void }

export function GroupScreen({ session, sessions, onSelectSession, onLeave, onLogin, onLogout, onSessionsChange }: Props) {
  const group = useGroupState(session)
  const [showInvite, setShowInvite] = useState(() => sessionStorage.getItem('common-ground.invite-after-create') === session.groupId)
  const [tab, setTab] = useState<Tab>('conversation')
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const sidebarRef = useRef<HTMLElement>(null)
  const detailsRef = useRef<HTMLElement>(null)
  // Three columns above 1250px (decisions open by default); drawers below.
  const [wideScreen, setWideScreen] = useState(() => window.matchMedia('(min-width: 1251px)').matches)
  const [compactScreen, setCompactScreen] = useState(() => window.matchMedia('(max-width: 760px)').matches)
  const [detailsOpen, setDetailsOpen] = useState(() => window.matchMedia('(min-width: 1251px)').matches)
  const reconciliationAttempt = useRef(false)
  const translationAttempt = useRef('')
  const [inbox, setInbox] = useState<Record<string, number>>({})
  const [search, setSearch] = useState('')
  const [homeMode, setHomeMode] = useState<'create' | 'join' | null>(null)
  const [previousVisit, setPreviousVisit] = useState(() => readVisit(session))
  const [visitLoading, setVisitLoading] = useState(true)
  useEffect(() => { let current = true; void loadVisit(session).then((visit) => { if (current) { setPreviousVisit(visit); setVisitLoading(false) } }); return () => { current = false } }, [session.groupId, session.memberId])
  const spokenRecapEntry = useRef(-1)
  const [recapEntry, setRecapEntry] = useState(0)
  const [active, setActive] = useState(() => document.visibilityState === 'visible' && document.hasFocus())
  const activeRef = useRef(active)
  const lastActiveState = useRef(group.state)
  const homeModeRef = useRef(homeMode)
  homeModeRef.current = homeMode
  if (group.state && activeRef.current && !homeMode) lastActiveState.current = group.state
  const currentConnection = useRef({session,refresh:group.refresh})
  currentConnection.current = {session,refresh:group.refresh}
  const activity = useRef({ pause: () => {}, resume: () => {} })
  useEffect(() => {
    let generation = 0
    let returning = false
    const pause = () => {
      generation += 1
      returning = false
      if (!activeRef.current) return
      if (lastActiveState.current) saveVisit(currentConnection.current.session, lastActiveState.current)
      activeRef.current = false
      setActive(false)
    }
    const resume = () => {
      if (activeRef.current || returning || homeModeRef.current || document.visibilityState !== 'visible' || !document.hasFocus()) return
      returning = true
      const epoch = ++generation
      const visit = loadVisit(currentConnection.current.session)
      // Refresh first so a returning member hears the current result of changes,
      // rather than an intermediate state from a disconnected socket.
      void Promise.all([currentConnection.current.refresh().catch(() => undefined), visit]).then(([, snapshot]) => {
        if (epoch !== generation || homeModeRef.current || document.visibilityState !== 'visible' || !document.hasFocus()) return
        returning = false
        activeRef.current = true
        setPreviousVisit(snapshot)
        setRecapEntry((entry) => entry + 1)
        setActive(true)
      })
    }
    const visibility = () => { if (document.visibilityState === 'hidden') pause(); else resume() }
    activity.current = { pause, resume }
    window.addEventListener('pagehide', pause)
    window.addEventListener('blur', pause)
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      generation += 1
      if (activeRef.current && lastActiveState.current) saveVisit(currentConnection.current.session, lastActiveState.current)
      window.removeEventListener('pagehide', pause)
      window.removeEventListener('blur', pause)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [session.profileId, session.memberId, session.groupId])
  useEffect(() => { if (homeMode) activity.current.pause(); else activity.current.resume() }, [homeMode])
  const context = useMemo(() => {
    if (!group.state) return null
    const t = translator(group.state.me.language)
    return {
      state: group.state, session, api: group.api, t, busy, previousVisit, recapEntry, spokenRecapEntry, active,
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
  }, [group.state, group.api, group.refresh, group.setError, session, busy, previousVisit, recapEntry, active])

  useEffect(() => {
    if (!group.state) return
    const me = group.state.me
    const next = getSessions().map((item) => (item.profileId ?? item.memberId) === (session.profileId ?? session.memberId) ? { ...item, name: me.name, language: me.language } : item)
    saveSessions(next)
    const account = readAccount()
    if (account && account.account.id === session.profileId) saveAccount({ ...account, account: { ...account.account, name: me.name, language: me.language } })
    onSessionsChange(next, session.token)
  }, [group.state?.me.name, group.state?.me.language])

  useEffect(() => {
    if (group.invalid) onLeave()
  }, [group.invalid, onLeave])

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1251px)')
    const mobile = window.matchMedia('(max-width: 760px)')
    const update = () => { setCompactScreen(mobile.matches); setWideScreen(media.matches); setDetailsOpen(media.matches) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setSidebarOpen(false); if (!media.matches) setDetailsOpen(false) } }
    media.addEventListener('change', update)
    mobile.addEventListener('change', update)
    window.addEventListener('keydown', escape)
    return () => { media.removeEventListener('change', update); mobile.removeEventListener('change', update); window.removeEventListener('keydown', escape) }
  }, [])

  // Only one drawer can be open at a time; the sidebar wins on phones.
  const activeDrawer = compactScreen && sidebarOpen ? 'sidebar' : !wideScreen && detailsOpen ? 'details' : null
  useEffect(() => {
    if (!activeDrawer) return
    const drawer = activeDrawer === 'sidebar' ? sidebarRef.current : detailsRef.current
    if (!drawer) return
    const previous = document.activeElement as HTMLElement | null
    const controls = () => [...drawer.querySelectorAll<HTMLElement>('button:not(:disabled), select, input, textarea, summary, [tabindex="0"]')].filter((element) => element.getClientRects().length > 0 && !element.closest('[inert]'))
    controls()[0]?.focus()
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const items = controls()
      const first = items[0]
      const last = items.at(-1)
      if (!first || !last) { event.preventDefault(); return }
      if (event.shiftKey && (document.activeElement === first || !drawer.contains(document.activeElement))) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (document.activeElement === last || !drawer.contains(document.activeElement))) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', trap)
    return () => { document.removeEventListener('keydown', trap); if (previous?.isConnected) previous.focus() }
  }, [activeDrawer])

  useEffect(() => {
    let current = true
    const update = () => { void group.api.inbox().then(({ groups }) => { if (current) setInbox(Object.fromEntries(groups.map((entry) => [entry.groupId, entry.unreadCount]))) }).catch(() => undefined) }
    update()
    const timer = setInterval(update, 5000)
    window.addEventListener('focus', update)
    return () => { current = false; clearInterval(timer); window.removeEventListener('focus', update) }
  }, [group.api, group.state?.messages.length])
  useEffect(() => {
    if (!group.state?.needsReconciliation || reconciliationAttempt.current) return
    reconciliationAttempt.current = true
    void group.api.reconcileConversation().then(() => group.refresh()).catch((reason: unknown) => {
      reconciliationAttempt.current = false
      group.setError(reason instanceof Error ? reason.message : 'Could not update the conversation plan')
    })
  }, [group.state?.needsReconciliation, group.api, group.refresh])
  const untranslatedIds = group.state?.messages.filter((message) => message.status === 'posted' && message.language !== group.state?.me.language && !message.translations[group.state!.me.language]).slice(-20).map((message) => message.id).join(',') ?? ''
  useEffect(() => {
    const signature = `${group.state?.me.language}:${untranslatedIds}`
    if (!untranslatedIds || translationAttempt.current === signature) return
    translationAttempt.current = signature
    void group.api.refreshTranslations().catch(() => undefined)
  }, [untranslatedIds, group.state?.me.language, group.api])
  const lastPostedId = group.state?.messages.filter((message) => message.status === 'posted').at(-1)?.id
  useEffect(() => {
    if (!active || homeMode || notificationsOpen || tab !== 'conversation' || !lastPostedId) return
    const timer = setTimeout(() => { void group.api.markRead(lastPostedId).then(() => setInbox((current) => ({ ...current, [session.groupId]: 0 }))).catch(() => undefined) }, 700)
    return () => clearTimeout(timer)
  }, [active, homeMode, notificationsOpen, tab, lastPostedId, group.api, session.groupId])

  if (group.invalid) {
    return null
  }
  if (group.loading || !group.state || !context) return <main className="loading-screen"><p>{group.error || translator(session.language)('loading')}</p></main>


  if (homeMode) return <Home onLogout={onLogout} identity={{ ...session, name: group.state.me.name }} sessions={sessions} initialMode={homeMode} onBack={() => setHomeMode(null)} onSessionsChange={(next, token) => { onSessionsChange(next, token); setHomeMode(null) }} />

  const { state, t } = context
  const unread = state.notifications.filter((item) => item.memberId === state.me.id && !item.read).length
  // Decisions live in the right column (drawer below 1250px), so they are a navigation target, not a workspace tab.
  const tabs: { id: Tab; label: string; icon: typeof MessagesSquare }[] = [
    { id: 'conversation', label: t('conversation'), icon: MessagesSquare },
    { id: 'decisions', label: t('decisions'), icon: Vote },
    { id: 'phone', label: t('phone'), icon: Phone },
    { id: 'members', label: t('members'), icon: Users },
    { id: 'settings', label: t('settings'), icon: Settings },
  ]
  const isTabActive = (id: Tab) => (id === 'decisions' ? detailsOpen : tab === id && !notificationsOpen)
  const leave = async () => {
    if (!window.confirm(t('leaveConfirm'))) return
    await context.run(async () => { await group.api.leaveGroup(); removeSession(session.token); onLeave() })
  }
  const panel = tab === 'phone' ? <PhonePanel /> : tab === 'members' ? <MembersPanel /> : tab === 'group-settings' ? <><GroupSettingsPanel onDeleted={() => { removeGroupSessions(session.groupId); onLeave() }} onCreateGroup={() => setHomeMode('create')} /><button className="button button-warn leave-button" disabled={busy} onClick={() => void leave()}><LogOut aria-hidden="true" />{t('leave')}</button></> : tab === 'settings' ? <SettingsPanel /> : null

  const initials = (name: string) => name.split(/\s+/).map((word) => word[0]).slice(0, 2).join('').toUpperCase()
  const groups = [...new Map(sessions.filter((item) => (item.profileId ?? item.memberId) === (session.profileId ?? session.memberId)).map((item) => [item.groupId, item.groupId === session.groupId ? session : item])).values()]
  const visibleGroups = groups.filter((item) => item.groupName.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
  const activeDecisions = state.decisions.filter((item) => item.status !== 'withdrawn')
  const attention = activeDecisions.filter((item) => item.status !== 'agreed')
  const online = state.members.filter((member) => member.online).length
  const openTab = (next: Tab) => { setTab(next); setNotificationsOpen(false); setSidebarOpen(false) }
  const openDecisions = () => { setDetailsOpen(true); setSidebarOpen(false) }

  return <GroupContext.Provider value={context}>
    <div className="app-shell">
      {showInvite && <InviteDialog name={state.group.name} code={state.group.inviteCode} onClose={() => { setShowInvite(false); sessionStorage.removeItem('common-ground.invite-after-create') }} />}
      <div className={`messenger ${detailsOpen ? 'show-details' : 'hide-details'}`}>
        <aside ref={sidebarRef} className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`} aria-label={t('conversation')} inert={compactScreen && !sidebarOpen || activeDrawer === 'details'}>
          <div className="brand-row"><div className="brand-mark" aria-hidden="true"><span /><span /><span /></div><span className="brand-name">common ground</span><button type="button" className="icon-button mobile-only" aria-label={t('back')} onClick={() => setSidebarOpen(false)}><X aria-hidden="true" /></button></div>
          <PersonaSwitcher sessions={sessions} onSelect={onSelectSession} onLogin={onLogin} onLogout={onLogout} />
          <label className="search-box"><Search size={18} aria-hidden="true" /><input aria-label={t('searchConversations')} placeholder={t('searchConversations')} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <div className="section-title"><span>{t('conversation')}</span><button type="button" onClick={() => setHomeMode('create')} aria-label={t('createGroup')}><Plus aria-hidden="true" /></button></div>
          <div className="chat-list">{visibleGroups.map((item) => <button type="button" key={item.groupId} className={`chat-item ${item.groupId === session.groupId ? 'active' : ''}`} aria-current={item.groupId === session.groupId ? 'true' : undefined} onClick={() => { if (item.groupId !== session.groupId) onSelectSession(item); openTab('conversation') }}><span className="avatar avatar-blue" aria-hidden="true">{initials(item.groupName)}</span><span className="chat-copy"><span className="chat-top"><strong>{item.groupName}</strong></span></span>{(inbox[item.groupId] ?? 0) > 0 && <b className="group-unread" aria-label={`${inbox[item.groupId]} unread messages`}>{inbox[item.groupId]! > 99 ? '99+' : inbox[item.groupId]}</b>}</button>)}{visibleGroups.length === 0 && <p className="sidebar-empty">{t('noMatchingGroups')}</p>}</div>
          <nav className="sidebar-nav" aria-label={t('appName')}>{tabs.map(({ id, label, icon: Icon }) => <button type="button" key={id} className={isTabActive(id) ? 'active' : ''} aria-current={isTabActive(id) ? 'page' : undefined} onClick={() => (id === 'decisions' ? openDecisions() : openTab(id))}><Icon aria-hidden="true" />{label}</button>)}</nav>
          <div className="sidebar-bottom"><button type="button" onClick={() => { setNotificationsOpen(true); setSidebarOpen(false) }}><Bell aria-hidden="true" />{t('notifications')}{unread > 0 && <b className="notification-count">{unread}</b>}</button><button type="button" onClick={() => setHomeMode('join')}><Plus aria-hidden="true" />{t('joinGroup')}</button></div>
        </aside>
        <button type="button" className={`sidebar-scrim ${sidebarOpen ? 'is-open' : ''}`} tabIndex={-1} aria-hidden="true" onClick={() => setSidebarOpen(false)} />
        <main className="chat-panel" inert={Boolean(activeDrawer)}>
          <header className="chat-header"><button type="button" className="icon-button mobile-only" aria-label={t('conversation')} aria-expanded={sidebarOpen} onClick={() => { setSidebarOpen(true); setDetailsOpen(false) }}><Menu aria-hidden="true" /></button><span className="avatar avatar-blue" aria-hidden="true">{initials(state.group.name)}</span><div className="group-heading"><h1>{state.group.name}</h1><span>{state.members.length} {t('members')} · {online} {t('online')}</span></div><div className="header-actions"><button type="button" className={`icon-button ${notificationsOpen ? 'selected' : ''}`} title={t('notifications')} aria-label={t('notifications')} aria-pressed={notificationsOpen} onClick={() => setNotificationsOpen((open) => !open)}><Bell aria-hidden="true" />{unread > 0 && <b className="header-badge">{unread}</b>}</button><button type="button" className={`icon-button ${isTabActive('phone') ? 'selected' : ''}`} title={t('phone')} aria-label={t('phone')} aria-pressed={isTabActive('phone')} onClick={() => openTab('phone')}><Phone aria-hidden="true" /></button><button type="button" className="icon-button" title={t('decisions')} aria-label={t('decisions')} aria-expanded={detailsOpen} onClick={() => { setDetailsOpen((open) => !open); setSidebarOpen(false) }}><Vote aria-hidden="true" /></button><button type="button" className="icon-button" title={t('inviteMembers')} aria-label={t('inviteMembers')} onClick={() => setShowInvite(true)}><UserPlus aria-hidden="true" /></button><button type="button" className={`icon-button ${tab === 'group-settings' && !notificationsOpen ? 'selected' : ''}`} title={t('groupSettings')} aria-label={t('groupSettings')} aria-pressed={tab === 'group-settings' && !notificationsOpen} onClick={() => openTab('group-settings')}><Info aria-hidden="true" /></button></div></header>
          {group.reconnecting && <div className="reconnect-banner" role="status">{t('reconnecting')}</div>}
          {group.error && <div className="alert-banner app-alert" role="alert">{group.error}</div>}
          {notificationsOpen ? <section className="workspace-panel" key="notifications"><NotificationsPanel /></section> : panel ? <section className="workspace-panel" key={tab}>{panel}</section> : <div className="conversation-view" key="conversation">{!visitLoading && <ListenLatest />}<MessageList /><Composer onCreateGroup={() => setHomeMode('create')} onOpenSettings={() => openTab('group-settings')} /></div>}
          <nav className="design-mobile-tabs" aria-label={t('conversation')}>{tabs.map(({ id, label, icon: Icon }) => <button type="button" key={id} className={isTabActive(id) ? 'active' : ''} aria-current={isTabActive(id) ? 'page' : undefined} onClick={() => (id === 'decisions' ? openDecisions() : openTab(id))}><Icon aria-hidden="true" /><span>{label}</span></button>)}</nav>
        </main>
        <button type="button" className={`details-scrim ${detailsOpen ? 'is-open' : ''}`} tabIndex={-1} aria-hidden="true" onClick={() => setDetailsOpen(false)} />
        <aside ref={detailsRef} className={`details-panel ${detailsOpen ? 'details-open' : ''}`} aria-label={t('decisions')} inert={!detailsOpen}>
          <header className="details-head"><div><small>{t('sharedUnderstanding')}</small></div><button type="button" className="icon-button details-close" aria-label={t('back')} onClick={() => setDetailsOpen(false)}><X aria-hidden="true" /></button></header>
          <div className="detail-scroll"><section className="decision-overview" aria-label={t('thePlan')}><div className="overview-top"><Activity aria-hidden="true" /><h3>{t('thePlan')}</h3></div><p>{state.group.name}</p><div className="decision-stats"><div><strong>{activeDecisions.length}</strong><span>{t('decisions')}</span></div><div className="attention-stat"><strong>{attention.length}</strong><span>{t('needsAttention')}</span></div><div><strong>{online}</strong><span>{t('online')}</span></div></div></section>
            <DecisionsPanel />
          </div>
        </aside>
      </div>
    </div>
  </GroupContext.Provider>
}
