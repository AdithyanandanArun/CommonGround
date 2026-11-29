import { ArrowDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { IntentKind } from '../../shared/api'
import { speechLocales } from '../i18n'
import type { StringKey } from '../i18n/en'
import { useGroup } from '../lib/context'
import { AudioButton } from '../voice/AudioButton'
import { ListenButton } from '../voice/ListenButton'
import { Avatar } from './Avatar'

const KINDS: Record<IntentKind, StringKey> = {
  proposal: 'kindProposal',
  commitment: 'kindCommitment',
  question: 'kindQuestion',
  constraint: 'kindConstraint',
  agree: 'kindAgree',
  object: 'kindObject',
  change: 'kindChange',
  chat: 'kindChat',
}

export function MessageList() {
  const { state, api, t } = useGroup()
  const listRef = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const [away, setAway] = useState(false)
  const messages = state.messages.filter((message) => message.status === 'posted')
  const locale = speechLocales[state.me.language]

  const toEnd = () => {
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }

  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const observer = new ResizeObserver(() => {
      if (following.current) toEnd()
    })
    observer.observe(list)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (following.current) toEnd()
  }, [messages.length])

  function onScroll() {
    const list = listRef.current
    if (!list) return
    following.current = list.scrollHeight - list.scrollTop - list.clientHeight < 80
    setAway(!following.current)
  }

  return (
    <div className="messages-wrap">
      <div className="messages" ref={listRef} onScroll={onScroll} aria-live="polite">
        {messages.length === 0 && <p className="empty">{t('noMessages')}</p>}
        {messages.map((message, index) => {
          const own = message.memberId === state.me.id
          const author =
            state.members.find((member) => member.id === message.memberId)?.name ?? '?'
          const same = message.language === state.me.language
          const translation = same ? message.text : message.translations[state.me.language]
          const shown = translation ?? message.text
          const language = translation ? state.me.language : message.language
          const first = messages[index - 1]?.memberId !== message.memberId
          return (
            <article key={message.id} className={own ? 'message is-own' : 'message'}>
              {!own && (first ? <Avatar id={message.memberId} name={author} /> : <span className="avatar-gap" />)}
              <div className="bubble">
                {!own && first && <strong className="author">{author}</strong>}
                <p lang={language}>{shown}</p>
                <div className="bubble-foot">
                  {message.kind !== 'chat' && <span className="tag">{t(KINDS[message.kind])}</span>}
                  {!translation && <span className="tag is-warn">{t('untranslated')}</span>}
                  <ListenButton text={shown} language={language} />
                  {message.hasAudio && <AudioButton src={api.audioUrl(message.id)} />}
                  <time dateTime={message.createdAt}>
                    {new Date(message.createdAt).toLocaleTimeString(locale, {
                      hour: 'numeric',
                      minute: '2-digit',
                    })}
                  </time>
                </div>
              </div>
            </article>
          )
        })}
      </div>
      {away && (
        <button type="button" className="jump" aria-label={t('conversation')} onClick={toEnd}>
          <ArrowDown aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
