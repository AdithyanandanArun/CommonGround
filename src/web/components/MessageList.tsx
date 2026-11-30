import { Fragment, useEffect, useRef, useState } from 'react'
import { Languages, Sparkles, Activity, MessageSquare } from 'lucide-react'
import { localizedDecision } from '../lib/text'
import { languageNames } from '../i18n'
import { AudioButton } from '../voice/AudioButton'
import { ListenButton } from '../voice/ListenButton'
import { MessageResponses } from './MessageResponses'
import { useGroup } from '../lib/context'

const kindKeys = {
  proposal: 'kindProposal', commitment: 'kindCommitment', question: 'kindQuestion', constraint: 'kindConstraint',
  agree: 'kindAgree', object: 'kindObject', change: 'kindChange', chat: 'kindChat',
} as const

const dayKey = (iso: string) => { const date = new Date(iso); return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}` }

function dayLabel(iso: string, language: string): string {
  const date = new Date(iso)
  const today = new Date()
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) / 86_400_000)
  try {
    if (days === 0 || days === 1) return new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(-days, 'day')
    return new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric' }).format(date)
  } catch { return date.toLocaleDateString() }
}

export function MessageList() {
  const { state, api, t, run, busy } = useGroup()
  const listRef = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)
  const [originalIds, setOriginalIds] = useState<string[]>([])
  const [awayFromBottom, setAwayFromBottom] = useState(false)
  const reopened = state.decisions.filter((decision) => decision.status === 'reopened')
  const standing = state.decisions.filter((decision) => decision.status === 'agreed')
  const messages = state.messages.filter((message) => message.status === 'posted')

  useEffect(() => {
    if (nearBottom.current) listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }, [messages.length])

  const onScroll = () => {
    const element = listRef.current
    if (element) {
      nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 100
      setAwayFromBottom(!nearBottom.current)
    }
  }

  return <>
    <div className="message-list" ref={listRef} onScroll={onScroll} aria-live="polite">
      {messages.length === 0 ? <p className="empty-state">{t('noMessages')}</p> : messages.map((message, index) => {
        const author = [...state.members,...(state.formerMembers ?? [])].find((member) => member.id === message.memberId)?.name ?? state.me.name
        const translation = message.translations[state.me.language]
        const original = originalIds.includes(message.id)
        const shown = original ? message.text : translation ?? message.text
        const untranslated = !translation && message.language !== state.me.language
        const mine = message.memberId === state.me.id
        const previous = messages[index - 1]
        const newDay = !previous || dayKey(previous.createdAt) !== dayKey(message.createdAt)
        return <Fragment key={message.id}>
        {newDay && <div className="day-chip"><span>{dayLabel(message.createdAt, state.me.language)}</span></div>}
        <div className={`message-row ${mine ? 'message-mine' : ''}`}>
          {!mine && <span className={`avatar avatar-small avatar-${['violet', 'orange', 'green', 'blue'][Math.max(0, state.members.findIndex((member) => member.id === message.memberId)) % 4]}`} aria-hidden="true">{author.split(/\s+/).map((part) => part[0]).slice(0, 2).join('')}</span>}
          <div className="message-stack"><article className={`voice-bubble ${mine ? 'bubble-mine' : ''}`}>
            <div className="bubble-meta"><strong>{author}</strong>{message.kind !== 'chat' && <span className="intent-tag"><Sparkles size={12} aria-hidden="true" />{t(kindKeys[message.kind])}</span>}</div>
            <div className="message-actions">{(!untranslated || original) && <ListenButton text={shown} language={!original && translation ? state.me.language : message.language} />}{untranslated && !original && <button type="button" className="text-button" disabled={busy} onClick={() => void run(() => api.refreshTranslations())}>Translate to {languageNames[state.me.language]}</button>}{message.hasAudio && <AudioButton src={api.audioUrl(message.id)} />}</div>
            <p className="message-text" lang={!original && translation ? state.me.language : message.language}>{shown}</p>
            <div className="translation-row"><span><Languages size={13} aria-hidden="true" />{languageNames[message.language]}{untranslated && ` · ${t('untranslated')}`}</span>{translation && <button type="button" onClick={() => setOriginalIds((ids) => original ? ids.filter((id) => id !== message.id) : [...ids, message.id])}>{t(original ? 'showTranslation' : 'viewOriginal')}</button>}</div>
            {message.actions?.length ? message.actions.map((action,index) => <div key={index}><p className="panel-note">{action.translations?.[state.me.language] ?? action.text}</p><MessageResponses message={{...message,...action}} actionIndex={index} /></div>) : <MessageResponses message={message} />}
          </article><time className="message-time" dateTime={message.createdAt}>{new Intl.DateTimeFormat(state.me.language, { hour: 'numeric', minute: '2-digit' }).format(new Date(message.createdAt))}{mine && <span className="double-check" aria-hidden="true"> ✓</span>}</time></div>
        </div>
        </Fragment>
      })}
      {reopened.length > 0 && <article className="decision-card status-reopened change-summary">
        <div className="decision-card-head"><Activity aria-hidden="true" /><div><small>{t('kindChange')}</small><h2>{t('needsAttention')}</h2></div><span className="status-badge badge-reopened">{t('statusReopened')}</span></div>
        <div className="impact-grid"><div><strong className="impact-label affected">{t('statusReopened')}</strong>{reopened.map((decision) => <p key={decision.id}><span className="node-dot coral" aria-hidden="true" />{localizedDecision(decision, state.me.language).text}</p>)}</div><div><strong className="impact-label safe">{t('statusAgreed')}</strong>{standing.map((decision) => <p key={decision.id}><span className="node-dot green" aria-hidden="true" />{localizedDecision(decision, state.me.language).text}</p>)}</div></div>
        <button type="button" className="button button-primary" onClick={() => document.querySelector<HTMLTextAreaElement>('.voice-composer textarea')?.focus()}><MessageSquare aria-hidden="true" />{t('conversation')}</button>
      </article>}
    </div>
    {awayFromBottom && <button type="button" className="new-messages" onClick={() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }); setAwayFromBottom(false) }}>{t('conversation')}</button>}
  </>
}
