import { useEffect, useMemo, useState, useRef } from 'react'
import { Bell, LogOut, MessagesSquare, Settings, Users, Vote, Phone, Menu, X, Search, Plus, Info, Check, Activity } from 'lucide-react'
import type { Session } from '../../shared/api'
import { Home } from './Home'
import { readVisit, saveVisit } from '../lib/visits'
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
import { VoiceConsole } from '../voice/VoiceConsole'
import { isPlanConfirmed } from '../lib/planNarrative'
import { localizedDecision } from '../lib/text'
import { MessageList } from '../components/MessageList'
import { PersonaSwitcher } from '../components/PersonaSwitcher'
import { SignOutButton } from '../components/SignOutButton'

type Tab = 'conversation' | 'decisions' | 'phone' | 'members' | 'settings'
type Props = { session: Session; sessions: Session[]; onSelectSession: (session: Session) => void; onLeave: () => void; onSessionsChange: (sessions: Session[], token?: string | null) => void }

export function GroupScreen({ session, sessions, onSelectSession, onLeave, onSessionsChange }: Props) {
  const group = useGroupState(session)
  const [tab, setTab] = useState<Tab>('conversation')
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const sidebarRef = useRef<HTMLElement>(null)
  const detailsRef = useRef<HTMLElement>(null)
  const [wideScreen, setWideScreen] = useState(() => window.matchMedia('(min-width: 1251px)').matches)
  const [compactScreen, setCompactScreen] = useState(() => window.matchMedia('(max-width: 760px)').matches)
  const [detailsOpen, setDetailsOpen] = useState(() => window.matchMedia('(min-width: 1251px)').matches)
  const [search, setSearch] = useState('')
  const [homeMode, setHomeMode] = useState<'create' | 'join' | null>(null)
  const [previousVisit, setPreviousVisit] = useState(() => readVisit(session))
  const spokenRecapEntry = useRef(-1)
  const [recapEntry, setRecapEntry] = useState(0)
  const [active, setActive] = useState(() => document.visibilityState === 'visible' && document.hasFocus())
  const activeRef = useRef(active)
  const lastActiveState = useRef(group.state)
  const homeModeRef = useRef(homeMode)
  homeModeRef.current = homeMode
  if (group.state && activeRef.current && !homeMode) lastActiveState.current = group.state
  const activity = useRef({ pause: () => {}, resume: () => {} })
  useEffect(() => {
    let generation = 0
    let returning = false
    const pause = () => {
      generation += 1
      returning = false
      if (!activeRef.current) return
      if (lastActiveState.current) saveVisit(session, lastActiveState.current)
      activeRef.current = false
      setActive(false)
    }
    const resume = () => {
      if (activeRef.current || returning || homeModeRef.current || document.visibilityState !== 'visible' || !document.hasFocus()) return
      returning = true
      const epoch = ++generation
      const visit = readVisit(session)
      // Refresh first so a returning member hears the current result of changes,
      // rather than an intermediate state from a disconnected socket.
      void group.refresh().catch(() => undefined).then(() => {
        if (epoch !== generation || homeModeRef.current || document.visibilityState !== 'visible' || !document.hasFocus()) return
        returning = false
        activeRef.current = true
        setPreviousVisit(visit)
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
      if (activeRef.current && lastActiveState.current) saveVisit(session, lastActiveState.current)
      window.removeEventListener('pagehide', pause)
      window.removeEventListener('blur', pause)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [session.profileId, session.memberId, session.groupId, group.refresh])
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
    if (group.invalid) onLeave()
  }, [group.invalid, onLeave])

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1251px)')
    const mobile = window.matchMedia('(max-width: 760px)')
    const update = () => { setCompactScreen(mobile.matches); setWideScreen(media.matches); setDetailsOpen(media.matches) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setSidebarOpen(false); setDetailsOpen(false) } }
    media.addEventListener('change', update)
    mobile.addEventListener('change', update)
    window.addEventListener('keydown', escape)
    return () => { media.removeEventListener('change', update); mobile.removeEventListener('change', update); window.removeEventListener('keydown', escape) }
  }, [])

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

  if (group.invalid) {
    return null
  }
  if (group.loading || !group.state || !context) return <main className="loading-screen"><p>{group.error || translator(session.language)('loading')}</p></main>


  if (homeMode) return <Home identity={{ ...session, name: group.state.me.name }} sessions={sessions} initialMode={homeMode} onBack={() => setHomeMode(null)} onSessionsChange={(next, token) => { onSessionsChange(next, token); setHomeMode(null) }} />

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
  const panel = tab === 'phone' ? <PhonePanel /> : tab === 'members' ? <MembersPanel /> : tab === 'settings' ? <><SettingsPanel /><button type="button" className="button button-warn leave-button" onClick={leave}><LogOut aria-hidden="true" />{t('leave')}</button><SignOutButton className="button button-secondary leave-button" /></> : null

  const initials = (name: string) => name.split(/\s+/).map((word) => word[0]).slice(0, 2).join('').toUpperCase()
  const groups = [...new Map(sessions.filter((item) => (item.profileId ?? item.memberId) === (session.profileId ?? session.memberId)).map((item) => [item.groupId, item.groupId === session.groupId ? session : item])).values()]
  const visibleGroups = groups.filter((item) => item.groupName.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
  const activeDecisions = state.decisions.filter((item) => item.status !== 'withdrawn')
  const attention = activeDecisions.filter((item) => item.status !== 'agreed')
  const latest = [...activeDecisions].reverse().find((item) => isPlanConfirmed(state, item))
  const latestVersion = latest?.versions.at(-1)
  const heard = latestVersion?.acknowledgements.length ?? 0
  const eligible = latestVersion?.eligibleMemberIds.length ?? 0
  const openTab = (next: Tab) => { setTab(next); setNotificationsOpen(false); setSidebarOpen(false) }

  return <GroupContext.Provider value={context}>
    <div className="app-shell">
      <div className={`messenger ${detailsOpen ? 'show-details' : 'hide-details'}`}>
        <aside ref={sidebarRef} className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`} aria-label={t('conversation')} inert={compactScreen && !sidebarOpen || activeDrawer === 'details'}>
          <div className="brand-row"><span className="brand-mark" aria-hidden="true"><span /><span /><span /></span><span className="brand-name">common ground</span><button type="button" className="icon-button mobile-only" aria-label={t('back')} onClick={() => setSidebarOpen(false)}><X aria-hidden="true" /></button></div>
          <div className="profile-row"><span className="avatar avatar-navy" aria-hidden="true">{initials(state.me.name)}</span><div><strong>{state.me.name}</strong><span>{languageNames[state.me.language]}</span></div><PersonaSwitcher sessions={sessions} onSelect={onSelectSession} /></div>
          <label className="search-box"><Search size={18} aria-hidden="true" /><input aria-label={t('searchConversations')} placeholder={t('searchConversations')} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <div className="section-title"><span>{t('conversation')}</span><button type="button" onClick={() => setHomeMode('create')} aria-label={t('createGroup')}><Plus aria-hidden="true" /></button></div>
          {visibleGroups.length > 0 ? <ul className="chat-list">{visibleGroups.map((item) => <li key={item.groupId}><button type="button" className={`chat-item ${item.groupId === session.groupId ? 'active' : ''}`} aria-current={item.groupId === session.groupId ? 'true' : undefined} onClick={() => { if (item.groupId !== session.groupId) onSelectSession(item); openTab('conversation') }}><span className="avatar avatar-blue" aria-hidden="true">{initials(item.groupName)}</span><span className="chat-copy"><span className="chat-top"><strong>{item.groupName}</strong></span><span className="chat-bottom"><span>{item.groupId === session.groupId ? `${activeDecisions.length} ${t('decisions')}` : item.name}</span>{item.groupId === session.groupId && attention.length > 0 && <b>{attention.length}</b>}</span></span></button></li>)}</ul> : <p className="sidebar-empty">{t('noMatchingGroups')}</p>}
          <nav className="sidebar-nav" aria-label={t('appName')}>{tabs.map(({ id, label, icon: Icon }) => <button type="button" key={id} className={tab === id ? 'active' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => { openTab(id); if (id === 'decisions') setDetailsOpen(true) }}><Icon aria-hidden="true" />{label}</button>)}</nav>
          <div className="sidebar-bottom"><button type="button" onClick={() => { setNotificationsOpen(true); setSidebarOpen(false) }}><Bell aria-hidden="true" />{t('notifications')}{unread > 0 && <b className="notification-count">{unread}</b>}</button><button type="button" onClick={() => setHomeMode('join')}><Plus aria-hidden="true" />{t('joinGroup')}</button></div>
        </aside>
        <button type="button" className={`sidebar-scrim ${sidebarOpen ? 'is-open' : ''}`} tabIndex={-1} aria-hidden="true" onClick={() => setSidebarOpen(false)} />
        <main className="chat-panel" inert={Boolean(activeDrawer)}>
          <header className="chat-header"><button type="button" className="icon-button mobile-only" aria-label={t('conversation')} aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(true)}><Menu aria-hidden="true" /></button><span className="avatar avatar-blue" aria-hidden="true">{initials(state.group.name)}</span><div className="group-heading"><h1>{state.group.name}</h1><span>{state.members.length} {t('members')} · {state.members.filter((member) => member.online).length} {t('online')}</span></div><div className="header-actions"><button type="button" className={`icon-button ${notificationsOpen ? 'selected' : ''}`} title={t('notifications')} aria-label={t('notifications')} aria-pressed={notificationsOpen} onClick={() => setNotificationsOpen((open) => !open)}><Bell aria-hidden="true" />{unread > 0 && <b className="header-badge">{unread}</b>}</button><button type="button" className="icon-button" title={t('phone')} aria-label={t('phone')} aria-pressed={tab === 'phone' && !notificationsOpen} onClick={() => openTab('phone')}><Phone aria-hidden="true" /></button><button type="button" className="icon-button" title={t('decisions')} aria-label={t('decisions')} aria-expanded={detailsOpen} onClick={() => setDetailsOpen((open) => !open)}><Info aria-hidden="true" /></button></div></header>
          {group.reconnecting && <div className="reconnect-banner" role="status">{t('reconnecting')}</div>}
          {group.error && <div className="alert-banner app-alert" role="alert">{group.error}</div>}
          {notificationsOpen ? <section className="workspace-panel" key="notifications"><NotificationsPanel /></section> : panel ? <section className="workspace-panel" key={tab}>{panel}</section> : <div className="conversation-view" key="conversation"><ListenLatest /><VoiceConsole key={session.token} /><MessageList /><Composer /></div>}
          <nav className="design-mobile-tabs" aria-label={t('conversation')}>{tabs.map(({ id, label, icon: Icon }) => <button type="button" key={id} className={tab === id ? 'active' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => { openTab(id); if (id === 'decisions') setDetailsOpen(true) }}><Icon aria-hidden="true" /><span>{label}</span></button>)}</nav>
        </main>
        <button type="button" className={`details-scrim ${detailsOpen ? 'is-open' : ''}`} tabIndex={-1} aria-hidden="true" onClick={() => setDetailsOpen(false)} />
        <aside ref={detailsRef} className={`details-panel ${detailsOpen ? 'details-open' : ''}`} aria-label={t('decisions')} inert={!detailsOpen}>
          <header className="details-head"><div><small>{t('sharedUnderstanding')}</small><h2>{t('commonDecisions')}</h2></div><button type="button" className="icon-button details-close" aria-label={t('back')} onClick={() => setDetailsOpen(false)}><X aria-hidden="true" /></button></header>
          <div className="detail-scroll"><section className="decision-overview"><div className="overview-top"><Activity aria-hidden="true" /><h3>{t('thePlan')}</h3></div><p>{state.group.name}</p><div className="decision-stats"><div><strong>{activeDecisions.length}</strong><span>{t('decisions')}</span></div><div className="attention-stat"><strong>{attention.length}</strong><span>{t('needsAttention')}</span></div><div><strong>{heard}/{eligible}</strong><span>{t('heardBy')}</span></div></div></section>
            <div className="panel-section-heading"><span>{t('thePlan')}</span><span>{activeDecisions.length} {t('decisions')}</span></div><DecisionList />
          </div>
          {latest && latestVersion && latest.unacknowledged.includes(state.me.id) && <footer className="details-footer"><button type="button" disabled={busy} onClick={() => void context.run(() => group.api.acknowledge(latest.id, latestVersion.number))}><Check aria-hidden="true" />{t('acknowledge')}</button><p>{localizedDecision(latest, state.me.language).text}</p></footer>}
        </aside>
      </div>
    </div>
  </GroupContext.Provider>
}
