import { useState, type FormEvent } from 'react'
import { LANGUAGES, type Language, type AuthResult, type Session } from '../../shared/api'
import { languageNames } from '../i18n'
import { publicApi } from '../lib/api'

export function AuthScreen({ identity, onDone, onBack }: { identity?: Session; onDone: (result: AuthResult) => void; onBack?: () => void }) {
  const [register, setRegister] = useState(false)
  const [name, setName] = useState(identity?.name ?? '')
  const [language, setLanguage] = useState<Language>(identity?.language ?? 'en')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try { onDone(await publicApi.authenticate(register, { name: name.trim(), email: email.trim(), password, language }, register ? identity?.token : undefined)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not sign in') }
    finally { setBusy(false) }
  }
  return <main className="home-shell"><section className="home-card">
    <div className="brand-mark">Common Ground</div>
    <h1>{register ? 'Create your account' : 'Welcome back'}</h1>
    <p className="home-tagline">Keep your groups and plans together.</p>
    <form className="entry-form" onSubmit={submit}>
      {register && <label>Your name<input required maxLength={40} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} /></label>}
      {register && <label>Preferred language<select value={language} onChange={(event) => setLanguage(event.target.value as Language)}>{LANGUAGES.map((language) => <option key={language} value={language}>{languageNames[language]}</option>)}</select></label>}
      <label>Email<input required type="email" maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
      <label>Password<input required type="password" minLength={8} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      {register && <p className="panel-note">Use at least 8 characters. Accounts are stored on this local server; email verification and password recovery are not available yet.</p>}
      {register && identity && <p className="panel-note">Your current profile and groups will be linked to this account.</p>}
      <button className="button button-primary button-large" disabled={busy}>{busy ? 'Please wait…' : register ? 'Create account' : 'Log in'}</button>
      <button className="text-button" type="button" disabled={busy} onClick={() => { setRegister(!register); setError('') }}>{register ? 'Already have an account? Log in' : 'New here? Create an account'}</button>
      {onBack && <button className="text-button" type="button" onClick={onBack}>Back</button>}
      {error && <p className="alert-banner" role="alert">{error}</p>}
    </form>
  </section></main>
}
