import type { AuthResult, LocalAccount } from '../../shared/api'
const key = 'common-ground.local-account'
export function readAccount(): { account: LocalAccount; token: string } | null {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null }
}
export function saveAccount(value: Pick<AuthResult, 'account' | 'token'> | null) {
  if (value) localStorage.setItem(key, JSON.stringify(value))
  else localStorage.removeItem(key)
}
