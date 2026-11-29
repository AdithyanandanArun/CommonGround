import { Check } from 'lucide-react'
import type { NotificationView } from '../../shared/api'
import { speechLocales } from '../i18n'
import type { StringKey } from '../i18n/en'
import { useGroup } from '../lib/context'
import { localizedDecision } from '../lib/text'

const LABELS: Record<NotificationView['kind'], StringKey> = {
  agreed: 'notifyAgreed',
  reopened: 'notifyReopened',
  call_failed: 'notifyCallFailed',
}

export function NotificationsPanel() {
  const { state, t, api, run, busy } = useGroup()
  if (state.notifications.length === 0) return <p className="empty">{t('noNotifications')}</p>

  return (
    <ul className="stack plain">
      {state.notifications.map((item) => {
        const decision = state.decisions.find((entry) => entry.id === item.decisionId)
        return (
          <li key={item.id} className={item.read ? 'card' : 'card is-unread'}>
            <strong>{t(LABELS[item.kind])}</strong>
            <p>{decision && localizedDecision(decision, state.me.language).text}</p>
            <div className="row">
              <time className="muted" dateTime={item.createdAt}>
                {new Date(item.createdAt).toLocaleString(speechLocales[state.me.language], {
                  day: 'numeric',
                  month: 'short',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </time>
              {!item.read && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => void run(() => api.readNotification(item.id))}
                >
                  <Check aria-hidden="true" />
                  <span>{t('markRead')}</span>
                </button>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
