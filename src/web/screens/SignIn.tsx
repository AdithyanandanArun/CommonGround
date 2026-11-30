import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowLeft, Mail, MessageSquareText } from 'lucide-react'
import {
  AccessError, CODE_LENGTH, accessApi, accessErrorMessage, isCompleteCode, normalizeDestination, sanitizeCode,
  type AccessChannel, type AccessStatus, type AccessVerified,
} from '../lib/access'
import { publicText } from '../lib/publicText'
import '../styles/access.css'

const RESEND_SECONDS = 30
type Props = { status: AccessStatus; onVerified: (result: AccessVerified) => void }

export function SignIn({ status, onVerified }: Props) {
  const id = useId()
  const [channel, setChannel] = useState<AccessChannel>('email')
  const [destination, setDestination] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [wait, setWait] = useState(0)
  const destinationRef = useRef<HTMLInputElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  const mounted = useRef(true)
  const email = channel === 'email'

  useEffect(() => () => { mounted.current = false }, [])
  useEffect(() => {
    if (wait <= 0) return
    const timer = window.setTimeout(() => setWait((seconds) => seconds - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [wait])
  useEffect(() => { (sentTo ? codeRef : destinationRef).current?.focus() }, [sentTo])

  const reset = (next: AccessChannel) => {
    request.current += 1
    setChannel(next); setDestination(''); setSentTo(null); setCode(''); setError(''); setBusy(false); setWait(0)
  }
  const tabKeys = (event: KeyboardEvent) => {
    if (!status.smsEnabled || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next: AccessChannel = event.key === 'Home' ? 'email' : event.key === 'End' ? 'sms' : email ? 'sms' : 'email'
    if (next !== channel) reset(next)
    document.getElementById(`${id}-tab-${next}`)?.focus()
  }

  // Replies that arrive after the person went back or changed method are ignored.
  const guarded = async (action: () => Promise<void>, onFail?: (reason: unknown) => void) => {
    const mine = ++request.current
    setBusy(true); setError('')
    try { await action() } catch (reason) {
      if (mine === request.current && mounted.current) { setError(accessErrorMessage(reason)); onFail?.(reason) }
    } finally { if (mine === request.current && mounted.current) setBusy(false) }
  }

  const send = async (to: string) => {
    await guarded(async () => {
      await accessApi.sendCode(channel, to)
      if (!mounted.current) return
      setSentTo(to); setCode(''); setWait(RESEND_SECONDS)
    }, () => (sentTo ? codeRef : destinationRef).current?.focus())
  }

  const submitDestination = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const parsed = normalizeDestination(channel, destination)
    if (!parsed.ok) { setError(parsed.message); destinationRef.current?.focus(); return }
    void send(parsed.value)
  }

  const submitCode = (event: FormEvent) => {
    event.preventDefault()
    if (busy || !sentTo) return
    if (!isCompleteCode(code)) { setError(`Enter the ${CODE_LENGTH}-digit code from your ${email ? 'email' : 'text message'}.`); codeRef.current?.focus(); return }
    void guarded(async () => {
      const result = await accessApi.verify(channel, sentTo, code)
      if (mounted.current) onVerified(result)
    }, (reason) => { if (!(reason instanceof AccessError) || reason.status !== 0) setCode(''); codeRef.current?.focus() })
  }

  const errorId = `${id}-error`
  const describedBy = error ? errorId : undefined
  const tabs: { channel: AccessChannel; label: string; Icon: typeof Mail }[] = [{ channel: 'email', label: 'Email', Icon: Mail }, { channel: 'sms', label: 'Text message', Icon: MessageSquareText }]

  return <main className="home-shell">
    <div className="home-layout access-layout">
      <section className="home-card" aria-labelledby={`${id}-title`}>
        <div className="home-brand"><span className="logo-mark" aria-hidden="true"><span /><span /><span /></span><span>Common Ground</span></div>
        <h1 id={`${id}-title`}>{publicText.signInTitle}</h1>
        <p className="home-tagline">{status.smsEnabled ? 'Get a 6-digit code by email or text message. The sample demo needs no keys.' : publicText.signInIntro}</p>
        {status.smsEnabled && <div className="access-tabs" role="tablist" aria-label="How to receive your code" onKeyDown={tabKeys}>
          {tabs.map(({ channel: value, label, Icon }) => <button key={value} type="button" role="tab" id={`${id}-tab-${value}`} aria-selected={channel === value} aria-controls={`${id}-panel`} tabIndex={channel === value ? 0 : -1} className={channel === value ? 'active' : ''} onClick={() => channel !== value && reset(value)}><Icon aria-hidden="true" />{label}</button>)}
        </div>}
        <div id={`${id}-panel`} role={status.smsEnabled ? 'tabpanel' : undefined} aria-labelledby={status.smsEnabled ? `${id}-tab-${channel}` : undefined}>
          {!sentTo ? <form className="entry-form" onSubmit={submitDestination} noValidate>
            <label>{email ? 'Email address' : 'Mobile number with country code'}
              <input ref={destinationRef} key={channel} type={email ? 'email' : 'tel'} inputMode={email ? 'email' : 'tel'} autoComplete={email ? 'email' : 'tel'} autoCapitalize="none" spellCheck={false} maxLength={254} required placeholder={email ? 'name@example.com' : '+919876543210'} value={destination} aria-invalid={error ? true : undefined} aria-describedby={describedBy} onChange={(event) => { setDestination(event.target.value); setError('') }} />
            </label>
            <button className="button button-primary button-large" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send code'}</button>
          </form> : <form className="entry-form" onSubmit={submitCode} noValidate>
            <button className="text-button back-button" type="button" disabled={busy} onClick={() => { request.current += 1; setSentTo(null); setCode(''); setError(''); setBusy(false); setWait(0) }}><ArrowLeft aria-hidden="true" />{email ? 'Use a different email' : 'Use a different number'}</button>
            <p className="identity-note" role="status">Code sent to <strong>{sentTo}</strong>. It can take a minute to arrive.</p>
            <label>{`${CODE_LENGTH}-digit code`}
              <input ref={codeRef} className="access-code" type="text" inputMode="numeric" pattern={`[0-9]{${CODE_LENGTH}}`} autoComplete="one-time-code" maxLength={CODE_LENGTH + 4} spellCheck={false} required value={code} aria-invalid={error ? true : undefined} aria-describedby={describedBy} onChange={(event) => { setCode(sanitizeCode(event.target.value)); setError('') }} />
            </label>
            <button className="button button-primary button-large" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Sign in'}</button>
            <button className="text-button" type="button" disabled={busy || wait > 0} onClick={() => void send(sentTo)}>{wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}</button>
          </form>}
        </div>
        {error && <p id={errorId} className="alert-banner" role="alert">{error}</p>}
      </section>
    </div>
  </main>
}
