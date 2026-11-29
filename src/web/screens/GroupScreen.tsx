import {
  Bell,
  ListChecks,
  LogOut,
  MessagesSquare,
  Phone,
  PhoneIncoming,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '../../shared/api'
import { DecisionList } from '../components/DecisionList'
import { Drawer } from '../components/Drawer'
import { ListenLatest } from '../components/ListenLatest'
import { MessageList } from '../components/MessageList'
import { PersonaSwitcher } from '../components/PersonaSwitcher'
import { translator } from '../i18n'
import type { StringKey } from '../i18n/en'
import { GroupContext } from '../lib/context'
import { removeSession } from '../lib/sessions'
import { needsAnswer } from '../lib/text'
import { useGroupState } from '../lib/useGroupState'
import { MembersPanel } from '../panels/MembersPanel'
import { NotificationsPanel } from '../panels/NotificationsPanel'
import { PhonePanel } from '../panels/PhonePanel'
import { SettingsPanel } from '../panels/SettingsPanel'
import { Composer } from '../voice/Composer'

type Panel = 'phone' | 'members' | 'notifications' | 'settings'
type Props = {
  session: Session
  sessions: Session[]
  onSelectSession: (session: Session) => void
  onLeave: () => void
}

const PANELS: { id: Panel; label: StringKey; icon: LucideIcon }[] = [
  { id: 'phone', label: 'phone', icon: Phone },
  { id: 'members', label: 'members', icon: Users },
  { id: 'notifications', label: 'notifications', icon: Bell },
  { id: 'settings', label: 'settings', icon: Settings },
]

export function GroupScreen({ session, sessions, onSelectSession, onLeave }: Props) {
  const group = useGroupState(session)
  const [view, setView] = useState<'chat' | 'decisions'>('chat')
  const [panel, setPanel] = useState<Panel>()
  const [busy, setBusy] = useState(false)
  const pending = useRef(0)

  const context = useMemo(() => {
    if (!group.state) return null
    return {
      state: group.state,
      session,
      api: group.api,
      t: translator(group.state.me.language),
      busy,
      error: group.error,
      run: async (action: () => Promise<unknown>) => {
        pending.current += 1
        setBusy(true)
        group.setError('')
        try {
          await action()
          await group.refresh().catch(() => undefined)
          return true
        } catch (reason) {
          group.setError(reason instanceof Error ? reason.message : String(reason))
          await group.refresh().catch(() => undefined)
          return false
        } finally {
          pending.current -= 1
          if (pending.current === 0) setBusy(false)
        }
      },
    }
  }, [group.state, group.error, group.api, group.refresh, group.setError, session, busy])

  useEffect(() => {
    if (group.invalid) onLeave()
  }, [group.invalid, onLeave])

  if (group.invalid) return null
  if (!group.state || !context) {
    return (
      <main className="loading">
        <span className="spinner" aria-hidden="true" />
        <p>{group.error || translator(session.language)('loading')}</p>
      </main>
    )
  }

  const { state, t } = context
  const unread = state.notifications.filter((item) => !item.read).length
  const waiting = state.decisions.filter((item) => needsAnswer(item, state.me.id)).length
  const ringing = state.calls.find(
    (call) =>
      call.provider === 'simulated' &&
      call.status === 'ringing' &&
      (state.group.isDemo || state.me.isAdmin || call.memberId === state.me.id),
  )
  const ringingName = state.members.find((member) => member.id === ringing?.memberId)?.name

  const leave = () => {
    for (const item of sessions) {
      if (item.groupId === session.groupId) removeSession(item.token)
    }
    onLeave()
  }

  return (
    <GroupContext.Provider value={context}>
      <div className="app">
        <header className="topbar">
          <button type="button" className="identity" onClick={() => setPanel('members')}>
            <span className="group-mark" aria-hidden="true">
              {[...state.group.name][0]}
            </span>
            <span className="identity-text">
              <strong>{state.group.name}</strong>
              <span>{state.members.map((member) => member.name).join(', ')}</span>
            </span>
          </button>
          <PersonaSwitcher sessions={sessions} onSelect={onSelectSession} />
          <nav className="tools" aria-label={t('settings')}>
            {PANELS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={id === 'members' ? 'tool hide-small' : 'tool'}
                aria-label={id === 'notifications' ? `${t(label)} ${unread}` : t(label)}
                onClick={() => setPanel(id)}
              >
                <Icon aria-hidden="true" />
                <span>{t(label)}</span>
                {id === 'notifications' && unread > 0 && <b className="badge">{unread}</b>}
              </button>
            ))}
          </nav>
        </header>

        {group.reconnecting && (
          <p className="strip" role="status">
            {t('reconnecting')}
          </p>
        )}
        {group.error && (
          <p className="alert" role="alert">
            {group.error}
          </p>
        )}
        {ringing && panel !== 'phone' && (
          <button type="button" className="call-strip" onClick={() => setPanel('phone')}>
            <PhoneIncoming aria-hidden="true" />
            <span>
              {t('incomingCall')}: {ringingName}
            </span>
            <strong>{t('answer')}</strong>
          </button>
        )}

        <main className="workspace">
          <section
            className={view === 'chat' ? 'pane chat is-active' : 'pane chat'}
            aria-label={t('conversation')}
          >
            <ListenLatest />
            <MessageList />
            <Composer onOpenSettings={() => setPanel('settings')} />
          </section>
          <section
            className={view === 'decisions' ? 'pane decisions is-active' : 'pane decisions'}
            aria-label={t('decisions')}
          >
            <DecisionList />
          </section>
        </main>

        <nav className="tabs" aria-label={t('conversation')}>
          <button
            type="button"
            aria-current={view === 'chat' ? 'page' : undefined}
            onClick={() => setView('chat')}
          >
            <MessagesSquare aria-hidden="true" />
            <span>{t('conversation')}</span>
          </button>
          <button
            type="button"
            aria-current={view === 'decisions' ? 'page' : undefined}
            onClick={() => setView('decisions')}
          >
            <ListChecks aria-hidden="true" />
            <span>{t('decisions')}</span>
            {waiting > 0 && <b className="badge">{waiting}</b>}
          </button>
        </nav>

        {panel && (
          <Drawer
            title={t(panel === 'phone' ? 'simulatedPhone' : panel)}
            onClose={() => setPanel(undefined)}
          >
            {panel === 'phone' && <PhonePanel />}
            {panel === 'members' && <MembersPanel />}
            {panel === 'notifications' && <NotificationsPanel />}
            {panel === 'settings' && (
              <>
                <SettingsPanel />
                <button type="button" className="btn btn-danger btn-wide" onClick={leave}>
                  <LogOut aria-hidden="true" />
                  <span>{t('leave')}</span>
                </button>
              </>
            )}
          </Drawer>
        )}
      </div>
    </GroupContext.Provider>
  )
}
