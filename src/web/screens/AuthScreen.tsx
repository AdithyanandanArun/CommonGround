import { useState, type FormEvent } from 'react'
import { LANGUAGES, type Language, type AuthResult, type Session } from '../../shared/api'
import { languageNames, translator } from '../i18n'
import { publicApi } from '../lib/api'
import '../styles/auth.css'

export function AuthScreen({ identity, onDone, onBack }: { identity?: Session; onDone: (result: AuthResult) => void; onBack?: () => void }) {
  const [recovery, setRecovery] = useState(false)
  const [recoveryCode, setRecoveryCode] = useState('')
  const [created, setCreated] = useState<AuthResult | null>(null)
  const [notice, setNotice] = useState('')
  const [register, setRegister] = useState(false)
  const [name, setName] = useState(identity?.name ?? '')
  const [language, setLanguage] = useState<Language>(identity?.language ?? 'en')
  const t = translator(language)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      if (recovery) {
        await publicApi.recover({email:email.trim(),password,recoveryCode:recoveryCode.trim()})
        setRecovery(false); setPassword(''); setNotice(t('passwordUpdated'))
      } else {
        const result = await publicApi.authenticate(register,{name:name.trim(),email:email.trim(),password,language},register ? identity?.token : undefined)
        if (result.recoveryCodes?.length) setCreated(result)
        else onDone(result)
      }
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not sign in') }
    finally { setBusy(false) }
  }
  if (created) return <main className="auth-screen"><section className="auth-card" aria-labelledby="auth-title"><h1 id="auth-title">{t('saveRecoveryTitle')}</h1><p>{t('recoveryHelp')}</p><pre className="recovery-codes">{created.recoveryCodes?.join('\n')}</pre><button className="button button-primary button-large" onClick={() => onDone(created)}>{t('codesSaved')}</button></section></main>
  return <main className="auth-screen"><section className="auth-card" aria-labelledby="auth-title">
    <div className="auth-brand"><span className="auth-logo" aria-hidden="true"><span /><span /><span /></span>Common Ground</div>
    <h1 id="auth-title">{recovery ? t('resetPassword') : register ? t('createAccount') : t('welcomeBack')}</h1>
    <p className="auth-tagline">{t('accountTagline')}</p>
    <form className="entry-form" onSubmit={submit}>
      {register && !recovery && <label>{t('yourName')}<input required maxLength={40} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} /></label>}
      {register && !recovery && <label>{t('preferredLanguage')}<select value={language} onChange={(event) => setLanguage(event.target.value as Language)}>{LANGUAGES.map((language) => <option key={language} value={language}>{languageNames[language]}</option>)}</select></label>}
      <label>{t('email')}<input required type="email" maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
      {recovery && <label>{t('recoveryCode')}<input required autoComplete="off" value={recoveryCode} onChange={(event) => setRecoveryCode(event.target.value)} /></label>}
      <label>{recovery ? t('newPassword') : t('password')}<input required type="password" minLength={8} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      {register && !recovery && <p className="panel-note">{t('localAccountHelp')}</p>}
      {register && !recovery && identity && <p className="panel-note">{t('linkProfileHelp')}</p>}
      <button className="button button-primary button-large" disabled={busy}>{busy ? t('pleaseWait') : recovery ? t('resetPassword') : register ? t('createAccount') : t('logIn')}</button>
      <button className="text-button" type="button" disabled={busy} onClick={() => { setRegister(!register); setRecovery(false); setError('') }}>{register ? t('existingAccount') : t('newAccount')}</button>
      {!register && <button className="text-button" type="button" disabled={busy} onClick={() => { setRecovery(!recovery); setError('') }}>{recovery ? t('backLogin') : t('forgotPassword')}</button>}
      {notice && <p role="status">{notice}</p>}
      {onBack && <button className="text-button" type="button" onClick={onBack}>{t('back')}</button>}
      {error && <p className="alert-banner" role="alert">{error}</p>}
    </form>
  </section></main>
}
