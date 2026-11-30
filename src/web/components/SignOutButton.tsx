import { useState } from 'react'
import { LogOut } from 'lucide-react'
import { accessErrorMessage } from '../lib/access'
import { usePublicMode } from '../lib/publicMode'
import { publicText } from '../lib/publicText'

/** Renders nothing outside public mode. Failures stay on screen and can be retried. */
export function SignOutButton({ className = 'button button-secondary', note = false }: { className?: string; note?: boolean }) {
  const { enabled, signOut } = usePublicMode()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!enabled || !signOut) return null
  const run = async () => {
    setBusy(true)
    setError('')
    try { await signOut() } catch (reason) { setError(accessErrorMessage(reason) || publicText.signOutFailed); setBusy(false) }
  }
  return <div className="sign-out">
    {note && <p className="panel-note">{publicText.signedInAs}</p>}
    <button type="button" className={className} disabled={busy} onClick={() => void run()}><LogOut aria-hidden="true" />{busy ? publicText.signingOut : publicText.signOut}</button>
    {error && <p className="alert-banner" role="alert">{error}</p>}
  </div>
}
