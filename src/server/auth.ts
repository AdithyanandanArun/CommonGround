import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { DatabaseSync } from 'node:sqlite'
import type { Language, LocalAccount } from '../shared/api'
import { transaction } from './db'
import { HttpError } from './errors'

const derive = promisify(scrypt)
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
type AccountRow = LocalAccount & { password_hash: string }

export function localAuth(db: DatabaseSync) {
  const publicAccount = ({ id, name, email, language }: LocalAccount): LocalAccount => ({ id, name, email, language })
  const bind = (groupToken: string, accountToken: string) => { db.prepare('update sessions set account_hash = ? where token_hash = ?').run(hash(accountToken), hash(groupToken)) }
  return {
    bind,
    recoveryCodes(accountId: string) {
      const codes = Array.from({ length: 4 }, () => randomBytes(12).toString('hex'))
      transaction(db, () => {
        db.prepare('delete from account_recovery where account_id = ?').run(accountId)
        for (const code of codes) db.prepare('insert into account_recovery values (?, ?)').run(accountId, hash(code))
      })
      return codes
    },
    async recover(email: string, code: string, password: string) {
      const row = db.prepare('select a.id from accounts a join account_recovery r on r.account_id = a.id where a.email = ? and r.code_hash = ?').get(email, hash(code)) as {id:string} | undefined
      if (!row) throw new HttpError(401, 'Email or recovery code is incorrect')
      const salt = randomBytes(16).toString('hex')
      const key = await derive(password, salt, 64) as Buffer
      transaction(db, () => {
        const used = db.prepare('delete from account_recovery where account_id = ? and code_hash = ?').run(row.id, hash(code))
        if (!used.changes) throw new HttpError(401, 'Recovery code was already used')
        db.prepare('update accounts set password_hash = ? where id = ?').run(`${salt}:${key.toString('hex')}`, row.id)
        db.prepare('delete from sessions where member_id in (select id from members where profile_id = ?)').run(row.id)
        db.prepare('delete from account_sessions where account_id = ?').run(row.id)
      })
    },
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
    logout(token: string) {
      transaction(db, () => {
        db.prepare('delete from sessions where account_hash = ? or member_id in (select m.id from members m join account_sessions a on m.profile_id = a.account_id where a.token_hash = ?)').run(hash(token),hash(token))
        db.prepare('delete from account_sessions where token_hash = ?').run(hash(token))
      })
    },
  }
}
