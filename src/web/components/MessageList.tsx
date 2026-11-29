import { useEffect, useRef, useState } from 'react'
import { AudioButton } from '../voice/AudioButton'
import { ListenButton } from '../voice/ListenButton'
import { useGroup } from '../lib/context'

const kindKeys = {
  proposal: 'kindProposal', commitment: 'kindCommitment', question: 'kindQuestion', constraint: 'kindConstraint',
  agree: 'kindAgree', object: 'kindObject', change: 'kindChange', chat: 'kindChat',
} as const

export function MessageList() {
  const { state, api, t } = useGroup()
  const listRef = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)
  const [awayFromBottom, setAwayFromBottom] = useState(false)
  const messages = state.messages.filter((message) => message.status === 'posted')

  useEffect(() => {
    if (nearBottom.current) listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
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
      {messages.length === 0 ? <p className="empty-state">{t('noMessages')}</p> : messages.map((message) => {
        const author = state.members.find((member) => member.id === message.memberId)?.name ?? state.me.name
        const translation = message.translations[state.me.language]
        const shown = translation ?? message.text
        const untranslated = !translation && message.language !== state.me.language
        return <article className={`message-card ${message.memberId === state.me.id ? 'own' : ''}`} key={message.id}>
          <div className="message-meta"><strong>{author}</strong><time dateTime={message.createdAt}>{new Intl.DateTimeFormat(state.me.language, { hour: 'numeric', minute: '2-digit' }).format(new Date(message.createdAt))}</time></div>
          <span className="kind-tag">{t(kindKeys[message.kind])}</span>
          <p className="message-text" lang={translation ? state.me.language : message.language}>{shown}</p>
          {untranslated && <span className="untranslated-tag">{t('untranslated')}</span>}
          <div className="message-actions"><ListenButton text={shown} language={translation ? state.me.language : message.language} />{message.hasAudio && <AudioButton src={api.audioUrl(message.id)} />}</div>
        </article>
      })}
    </div>
    {awayFromBottom && <button className="new-messages" onClick={() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }); setAwayFromBottom(false) }}>{t('conversation')}</button>}
  </>
}
