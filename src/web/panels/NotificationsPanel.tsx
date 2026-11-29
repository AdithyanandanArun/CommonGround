import { useId } from 'react'
import { BellRing, Check } from 'lucide-react'
import type { NotificationView } from '../../shared/api'
import { speechLocales } from '../i18n'
import type { StringKey } from '../i18n/en'
import { useGroup } from '../lib/context'
import './panels.css'

const KIND_LABELS: Record<NotificationView['kind'], StringKey> = {
  agreed: 'notifyAgreed',
  reopened: 'notifyReopened',
  call_failed: 'notifyCallFailed',
}

export function NotificationsPanel() {
  const { state, t, api, run, busy } = useGroup()
  const headingId = useId()
  const me = state.me

  const items = state.notifications
    .filter((n) => n.memberId === me.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))

  const decisionText = (notification: NotificationView) => {
    const decision = state.decisions.find((d) => d.id === notification.decisionId)
    if (!decision) return ''
    const current = decision.versions[decision.versions.length - 1]
    if (current?.number !== notification.version || notification.kind === 'agreed' && decision.status !== 'agreed') return t('outdatedUpdate')
    return decision.translations[me.language] ?? current?.text ?? ''
  }

  const formatTime = (iso: string) =>
    new Date(iso).toLocaleString(speechLocales[me.language], {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })

  return (
    <section className="panel-root panel-notifications" aria-labelledby={headingId}>
      <h2 id={headingId}>{t('notifications')}</h2>

      {items.length === 0 ? (
        <p className="panel-note">
          <BellRing size={20} aria-hidden="true" /> {t('noNotifications')}
        </p>
      ) : (
        <ul className="panel-list">
          {items.map((notification) => (
            <li
              key={notification.id}
              className={notification.read ? 'panel-item' : 'panel-item panel-unread'}
            >
              <p className="panel-item-name">{t(KIND_LABELS[notification.kind])}</p>
              <p>{decisionText(notification)}</p>
              <p className="panel-note">
                {t('version')} {notification.version} ·{' '}
                <time dateTime={notification.createdAt}>{formatTime(notification.createdAt)}</time>
              </p>
              {!notification.read && (
                <div className="panel-actions">
                  <button
                    type="button"
                    className="panel-button panel-button-quiet"
                    disabled={busy}
                    onClick={() => void run(() => api.readNotification(notification.id))}
                  >
                    <Check size={22} aria-hidden="true" />
                    <span>{t('markRead')}</span>
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
