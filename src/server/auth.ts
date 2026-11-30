import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { DatabaseSync } from 'node:sqlite'
import type { Language, LocalAccount } from '../shared/api'
import { HttpError } from './errors'

const derive = promisify(scrypt)
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
type AccountRow = LocalAccount & { password_hash: string }

export function localAuth(db: DatabaseSync) {
  const publicAccount = ({ id, name, email, language }: LocalAccount): LocalAccount => ({ id, name, email, language })
  return {
    async register(name: string, email: string, password: string, profileId?: string, language: Language = 'en') {
      if (db.prepare('select id from accounts where email = ?').get(email)) throw new HttpError(409, 'An account with this email already exists')
      const salt = randomBytes(16).toString('hex')
      const key = await derive(password, salt, 64) as Buffer
      const account = { id: profileId ?? randomUUID(), name, email, language }
      try { db.prepare('insert into accounts (id, name, email, password_hash, language) values (?, ?, ?, ?, ?)').run(account.id, name, email, `${salt}:${key.toString('hex')}`, language) }
      catch { throw new HttpError(409, 'This profile or email already has an account. Please log in.') }
      return account
    },
    async login(email: string, password: string) {
      const row = db.prepare('select * from accounts where email = ?').get(email) as AccountRow | undefined
      const [salt, expected] = row?.password_hash.split(':') ?? ['missing-account', '00'.repeat(64)]
      const key = await derive(password, salt!, 64) as Buffer
      if (!timingSafeEqual(key, Buffer.from(expected!, 'hex')) || !row) throw new HttpError(401, 'Email or password is incorrect')
      return publicAccount(row)
    },
    issue(account: LocalAccount) {
      const token = randomBytes(32).toString('hex')
      db.prepare('delete from account_sessions where expires_at < ?').run(Date.now())
      db.prepare('insert into account_sessions values (?, ?, ?)').run(hash(token), account.id, Date.now() + 30 * 86400000)
      return token
    },
    resolve(token: string) {
      const row = db.prepare('select a.* from accounts a join account_sessions s on a.id = s.account_id where s.token_hash = ? and s.expires_at > ?').get(hash(token), Date.now()) as AccountRow | undefined
      if (!row) throw new HttpError(401, 'Please log in again')
      return publicAccount(row)
    },
    logout(token: string) { db.prepare('delete from account_sessions where token_hash = ?').run(hash(token)) },
  }
}
