import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { Decision, DecisionVersion } from '../engine/types'
import type {
  CallStatus,
  CallStep,
  IntentKind,
  Language,
  NotificationView,
  SettingKey,
  Translations,
} from '../shared/api'

export type GroupRow = { id: string; name: string; inviteCode: string; isDemo: boolean }

export type MemberRow = {
  id: string
  groupId: string
  profileId: string
  name: string
  language: Language
  phone?: string
  callOpptIn: boolean
  isAdmin: boolean
}

export type MessageRow = {
  id: string
  groupId: string
  memberId: string
  status: 'draft' | 'posted'
  kind: IntentKind
  language: Language
  text: string
  hasAudio: boolean
  decisionId?: string
  createdAt: string
}

export type CallRow = {
  id: string
  groupId: string
  memberId: string
  decisionId: string
  version: number
  status: CallStatus
  step: CallStep
  attempt: number
  provider: 'simulated' | 'vobiz'
  prompt: string
  notBefore: string
  updatedAt: string
}

export type StoredDecision = { decision: Decision; authorId: string; languages: Language[] }

// Stores only a salted digest of the PIN; the plain PIN is returned once and never persisted.
export type DialInPinRow = {
  id: string
  groupId: string
  memberId: string
  decisionId: string
  version: number
  salt: string
  digest: string
  expiresAt: string
  createdAt: string
}

export type DialInCallRow = {
  callUuid: string
  groupId?: string
  memberId?: string
  decisionId?: string
  version?: number
  pinId?: string
  language: 'en' | 'hi'
  step: 'pin' | 'plan' | 'speech' | 'confirm' | 'done'
  status: 'active' | 'done'
  outcome?: string
  pinTries: number
  strikes: number
  retries: number
  turns: number
  // The Gather the caller is answering now. Only a callback for this turn may advance the call.
  turn: number
  reason?: string
  startedAt: string
  expiresAt: string
  updatedAt: string
}

type Row = Record<string, any>

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

export function createStore(db: DatabaseSync) {
  const all = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).all(...params) as Row[]
  const get = (sql: string, ...params: SQLInputValue[]) =>
    db.prepare(sql).get(...params) as Row | undefined
  const run = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).run(...params)

  const toGroup = (row: Row): GroupRow => ({
    id: row.id,
    name: row.name,
    inviteCode: row.invite_code,
    isDemo: Boolean(row.is_demo),
  })

  const toMember = (row: Row): MemberRow => ({
    id: row.id,
    groupId: row.group_id,
    profileId: row.profile_id ?? row.id,
    name: row.name,
    language: row.language,
    phone: row.phone ?? undefined,
    callOpptIn: Boolean(row.call_opt_in),
    isAdmin: Boolean(row.is_admin),
  })

  const toMessage = (row: Row): MessageRow => ({
    id: row.id,
    groupId: row.group_id,
    memberId: row.member_id,
    status: row.status,
    kind: row.kind,
    language: row.language,
    text: row.text,
    hasAudio: Boolean(row.has_audio),
    decisionId: row.decision_id ?? undefined,
    createdAt: row.created_at,
  })

  const toCall = (row: Row): CallRow => ({
    id: row.id,
    groupId: row.group_id,
    memberId: row.member_id,
    decisionId: row.decision_id,
    version: row.version,
    status: row.status,
    step: row.step,
    attempt: row.attempt,
    provider: row.provider,
    prompt: row.prompt,
    notBefore: row.not_before,
    updatedAt: row.updated_at,
  })

  const toDialInPin = (row: Row): DialInPinRow => ({
    id: row.id,
    groupId: row.group_id,
    memberId: row.member_id,
    decisionId: row.decision_id,
    version: row.version,
    salt: row.salt,
    digest: row.digest,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  })

  const toDialInCall = (row: Row): DialInCallRow => ({
    callUuid: row.call_uuid,
    groupId: row.group_id ?? undefined,
    memberId: row.member_id ?? undefined,
    decisionId: row.decision_id ?? undefined,
    version: row.version ?? undefined,
    pinId: row.pin_id ?? undefined,
    language: row.language,
    step: row.step,
    status: row.status,
    outcome: row.outcome ?? undefined,
    pinTries: row.pin_tries,
    strikes: row.strikes,
    retries: row.retries,
    turns: row.turns,
    turn: row.turn,
    reason: row.reason ?? undefined,
    startedAt: row.started_at,
    expiresAt: row.expires_at,
    updatedAt: row.updated_at,
  })

  const toVersion = (row: Row): DecisionVersion => ({
    number: row.number,
    text: row.text,
    eligibleMemberIds: JSON.parse(row.eligible),
    affectedMemberIds: JSON.parse(row.affected),
    votes: JSON.parse(row.votes),
    acknowledgements: JSON.parse(row.acknowledgements),
    createdAt: row.created_at,
    ...(row.reason ? { reason: row.reason } : {}),
  })

  return {
    createGroup(name: string, isDemo: boolean, at: string, ownerAccountId?: string): GroupRow {
      const group = {
        id: randomUUID(),
        name,
        inviteCode: randomBytes(9).toString('base64url'),
        isDemo,
      }
      run(
        'insert into groups (id, name, invite_code, is_demo, created_at, owner_account_id) values (?, ?, ?, ?, ?, ?)',
        group.id,
        name,
        group.inviteCode,
        isDemo ? 1 : 0,
        at,
        ownerAccountId ?? null,
      )
      return group
    },

    // Only set for public demo groups: the one account whose sign-in may open the demo personas.
    groupOwner: (id: string): string | undefined =>
      get('select owner_account_id from groups where id = ?', id)?.owner_account_id ?? undefined,

    demoGroupsOwnedBy: (accountId: string) =>
      all(
        'select id from groups where is_demo = 1 and owner_account_id = ? order by created_at, rowid',
        accountId,
      ).map((row) => row.id as string),

    accountForSubject(subject: string, at: string): string {
      const found = get('select id from accounts where subject = ?', subject)
      if (found) return found.id as string
      const id = randomUUID()
      run('insert into accounts (id, subject, created_at) values (?, ?, ?)', id, subject, at)
      return id
    },

    accountExists: (id: string) => Boolean(get('select id from accounts where id = ?', id)),

    createAccessSession(accountId: string, at: string, expiresAt: string): string {
      const token = randomBytes(32).toString('base64url')
      run(
        'insert into access_sessions (token_hash, account_id, created_at, expires_at, revoked_at) values (?, ?, ?, ?, null)',
        hashToken(token),
        accountId,
        at,
        expiresAt,
      )
      return token
    },

    accessSession(token: string, at: string): { hash: string; accountId: string } | undefined {
      const key = hashToken(token)
      const row = get(
        'select account_id from access_sessions where token_hash = ? and revoked_at is null and expires_at > ?',
        key,
        at,
      )
      return row ? { hash: key, accountId: row.account_id as string } : undefined
    },

    isAccessSessionLive(tokenHash: string, at: string): boolean {
      return Boolean(
        get(
          'select 1 as live from access_sessions where token_hash = ? and revoked_at is null and expires_at > ?',
          tokenHash,
          at,
        ),
      )
    },

    revokeAccessSession: (tokenHash: string, at: string) =>
      run('update access_sessions set revoked_at = ? where token_hash = ? and revoked_at is null', at, tokenHash),

    purgeAccessSessions: (before: string) =>
      run('delete from access_sessions where expires_at < ? or (revoked_at is not null and revoked_at < ?)', before, before),

    group: (id: string) => {
      const row = get('select * from groups where id = ?', id)
      return row && toGroup(row)
    },

    groupByInvite: (code: string) => {
      const row = get('select * from groups where invite_code = ?', code)
      return row && toGroup(row)
    },

    expiredDemoGroups: (before: string) =>
      all('select id from groups where is_demo = 1 and created_at < ?', before).map(
        (row) => row.id as string,
      ),

    audioIds: (groupId: string) =>
      all('select id from messages where group_id = ? and has_audio = 1', groupId).map(
        (row) => row.id as string,
      ),

    deleteGroup: (id: string) => run('delete from groups where id = ?', id),

    createMember(member: Omit<MemberRow, 'id' | 'profileId'> & { profileId?: string }, at: string): MemberRow {
      const id = randomUUID()
      run(
        'insert into members (id, group_id, name, language, phone, call_opt_in, is_admin, created_at, profile_id) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id,
        member.groupId,
        member.name,
        member.language,
        member.phone ?? null,
        member.callOpptIn ? 1 : 0,
        member.isAdmin ? 1 : 0,
        at,
        member.profileId ?? id,
      )
      return { ...member, id, profileId: member.profileId ?? id }
    },

    updateMember: (member: MemberRow) =>
      run(
        'update members set name = ?, language = ?, phone = ?, call_opt_in = ? where id = ?',
        member.name,
        member.language,
        member.phone ?? null,
        member.callOpptIn ? 1 : 0,
        member.id,
      ),

    members: (groupId: string) =>
      all('select * from members where group_id = ? order by created_at, rowid', groupId).map(
        toMember,
      ),

    memberships: (profileId: string) =>
      all('select * from members where profile_id = ? order by created_at, rowid', profileId).map(toMember),

    contacts: (profileId: string) =>
      all(`select distinct other.* from members other
        join members mine on mine.group_id = other.group_id
        where mine.profile_id = ? and other.profile_id != ?
        order by other.name`, profileId, profileId).map(toMember),

    createSession(memberId: string): string {
      const token = randomBytes(32).toString('base64url')
      run('insert into sessions values (?, ?)', hashToken(token), memberId)
      return token
    },

    memberByToken(token: string): MemberRow | undefined {
      const row = get(
        'select m.* from sessions s join members m on m.id = s.member_id where s.token_hash = ?',
        hashToken(token),
      )
      return row && toMember(row)
    },

    insertMessage: (message: MessageRow) =>
      run(
        'insert into messages values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        message.id,
        message.groupId,
        message.memberId,
        message.status,
        message.kind,
        message.language,
        message.text,
        message.hasAudio ? 1 : 0,
        message.decisionId ?? null,
        message.createdAt,
      ),

    postMessage: (id: string, kind: IntentKind, text: string, decisionId: string | undefined) =>
      run(
        "update messages set status = 'posted', kind = ?, text = ?, decision_id = ? where id = ?",
        kind,
        text,
        decisionId ?? null,
        id,
      ),

    deleteMessage: (id: string) => run('delete from messages where id = ?', id),

    message(id: string): MessageRow | undefined {
      const row = get('select * from messages where id = ?', id)
      return row && toMessage(row)
    },

    messages: (groupId: string, memberId: string) =>
      all(
        `select * from (select rowid as position, * from messages
         where group_id = ? and (status = 'posted' or member_id = ?)
         order by position desc limit 200) order by position`,
        groupId,
        memberId,
      ).map(toMessage),

    decisionMessages: (groupId: string) =>
      all(
        "select id, decision_id from messages where group_id = ? and status = 'posted' and decision_id is not null order by rowid",
        groupId,
      ).map((row) => ({ id: row.id as string, decisionId: row.decision_id as string })),

    decisions(groupId: string): StoredDecision[] {
      return all(
        'select * from decisions where group_id = ? order by created_at, rowid',
        groupId,
      ).map((row) => {
        const versions = all(
          'select * from decision_versions where decision_id = ? order by number',
          row.id,
        )
        return {
          authorId: row.author_id,
          languages: versions.map((version) => version.language),
          decision: {
            id: row.id,
            groupId,
            status: row.status,
            dependsOn: JSON.parse(row.depends_on),
            versions: versions.map(toVersion),
          },
        }
      })
    },

    insertDecision: (decision: Decision, authorId: string, at: string) =>
      run(
        'insert into decisions values (?, ?, ?, ?, ?, ?)',
        decision.id,
        decision.groupId,
        authorId,
        decision.status,
        JSON.stringify(decision.dependsOn),
        at,
      ),

    saveDecision(decision: Decision, language: Language): void {
      run(
        'update decisions set status = ?, depends_on = ? where id = ?',
        decision.status,
        JSON.stringify(decision.dependsOn),
        decision.id,
      )
      for (const version of decision.versions) {
        run(
          `insert into decision_versions values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           on conflict (decision_id, number) do update set
           votes = excluded.votes, acknowledgements = excluded.acknowledgements`,
          decision.id,
          version.number,
          version.text,
          language,
          JSON.stringify(version.eligibleMemberIds),
          JSON.stringify(version.affectedMemberIds),
          JSON.stringify(version.votes),
          JSON.stringify(version.acknowledgements),
          version.createdAt,
          version.reason ?? null,
        )
      }
    },

    translations(groupId: string, text: string): Translations {
      const result: Translations = {}
      for (const row of all(
        'select * from group_translations where group_id = ? and text = ?',
        groupId,
        text,
      )) {
        result[row.language as Language] = row.result
      }
      return result
    },

    saveTranslations(groupId: string, text: string, translations: Translations): void {
      for (const [language, result] of Object.entries(translations)) {
        run(
          'insert or replace into group_translations values (?, ?, ?, ?)',
          groupId,
          text,
          language,
          result,
        )
      }
    },

    calls: (groupId: string) =>
      all('select * from calls where group_id = ? order by rowid', groupId).map(toCall),

    call(id: string): CallRow | undefined {
      const row = get('select * from calls where id = ?', id)
      return row && toCall(row)
    },

    insertCall: (call: CallRow) =>
      run(
        'insert or ignore into calls values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        call.id,
        call.groupId,
        call.memberId,
        call.decisionId,
        call.version,
        call.status,
        call.step,
        call.attempt,
        call.provider,
        call.prompt,
        call.notBefore,
        call.updatedAt,
      ),

    updateCall: (call: CallRow) =>
      run(
        'update calls set status = ?, step = ?, attempt = ?, prompt = ?, updated_at = ? where id = ?',
        call.status,
        call.step,
        call.attempt,
        call.prompt,
        call.updatedAt,
        call.id,
      ),

    groupsWithActiveCalls: () =>
      all(
        "select distinct group_id from calls where status in ('queued', 'ringing', 'answered')",
      ).map((row) => row.group_id as string),

    notify: (groupId: string, entry: Omit<NotificationView, 'id' | 'read'>) =>
      run(
        'insert or ignore into notifications values (?, ?, ?, ?, ?, ?, 0, ?)',
        randomUUID(),
        groupId,
        entry.memberId,
        entry.decisionId,
        entry.version,
        entry.kind,
        entry.createdAt,
      ),

    notifications: (memberId: string): NotificationView[] =>
      all(
        'select * from notifications where member_id = ? order by rowid desc limit 100',
        memberId,
      ).map((row) => ({
        id: row.id,
        memberId: row.member_id,
        decisionId: row.decision_id,
        version: row.version,
        kind: row.kind,
        read: Boolean(row.is_read),
        createdAt: row.created_at,
      })),

    readNotification: (id: string, memberId: string) =>
      run('update notifications set is_read = 1 where id = ? and member_id = ?', id, memberId),

    readDecisionNotifications: (decisionId: string, memberId: string) =>
      run(
        'update notifications set is_read = 1 where decision_id = ? and member_id = ?',
        decisionId,
        memberId,
      ),

    settings(groupId: string): Partial<Record<SettingKey, string>> {
      return Object.fromEntries(
        all('select key, value from settings where group_id = ?', groupId).map((row) => [
          row.key,
          row.value,
        ]),
      )
    },

    saveSetting: (groupId: string, key: SettingKey, value: string) =>
      value
        ? run('insert or replace into settings values (?, ?, ?)', groupId, key, value)
        : run('delete from settings where group_id = ? and key = ?', groupId, key),

    event: (groupId: string, memberId: string | null, type: string, detail: unknown, at: string) =>
      run(
        'insert into events (group_id, member_id, type, detail, created_at) values (?, ?, ?, ?, ?)',
        groupId,
        memberId,
        type,
        JSON.stringify(detail),
        at,
      ),

    insertDialInPin: (pin: DialInPinRow) =>
      run(
        'insert into dial_in_pins (id, group_id, member_id, decision_id, version, salt, digest, expires_at, closed_at, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, null, ?)',
        pin.id,
        pin.groupId,
        pin.memberId,
        pin.decisionId,
        pin.version,
        pin.salt,
        pin.digest,
        pin.expiresAt,
        pin.createdAt,
      ),

    openDialInPins: (at: string): DialInPinRow[] =>
      all('select * from dial_in_pins where closed_at is null and expires_at > ?', at).map(toDialInPin),

    closeDialInPins: (memberId: string, decisionId: string, at: string) =>
      run(
        'update dial_in_pins set closed_at = ? where member_id = ? and decision_id = ? and closed_at is null',
        at,
        memberId,
        decisionId,
      ),

    closeDialInPin: (id: string, at: string) =>
      run('update dial_in_pins set closed_at = ? where id = ? and closed_at is null', at, id),

    dialInCall: (callUuid: string): DialInCallRow | undefined => {
      const row = get('select * from dial_in_calls where call_uuid = ?', callUuid)
      return row && toDialInCall(row)
    },

    insertDialInCall: (call: DialInCallRow) =>
      run(
        'insert into dial_in_calls (call_uuid, group_id, member_id, decision_id, version, pin_id, language, step, status, outcome, pin_tries, strikes, retries, turns, turn, reason, started_at, expires_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        call.callUuid,
        call.groupId ?? null,
        call.memberId ?? null,
        call.decisionId ?? null,
        call.version ?? null,
        call.pinId ?? null,
        call.language,
        call.step,
        call.status,
        call.outcome ?? null,
        call.pinTries,
        call.strikes,
        call.retries,
        call.turns,
        call.turn,
        call.reason ?? null,
        call.startedAt,
        call.expiresAt,
        call.updatedAt,
      ),

    updateDialInCall: (call: DialInCallRow) =>
      run(
        'update dial_in_calls set group_id = ?, member_id = ?, decision_id = ?, version = ?, pin_id = ?, language = ?, step = ?, status = ?, outcome = ?, pin_tries = ?, strikes = ?, retries = ?, turns = ?, turn = ?, reason = ?, updated_at = ? where call_uuid = ?',
        call.groupId ?? null,
        call.memberId ?? null,
        call.decisionId ?? null,
        call.version ?? null,
        call.pinId ?? null,
        call.language,
        call.step,
        call.status,
        call.outcome ?? null,
        call.pinTries,
        call.strikes,
        call.retries,
        call.turns,
        call.turn,
        call.reason ?? null,
        call.updatedAt,
        call.callUuid,
      ),

    deleteDialInBefore: (before: string) => {
      run('delete from dial_in_pins where expires_at < ?', before)
      run('delete from dial_in_calls where started_at < ?', before)
    },
  }
}

export type Store = ReturnType<typeof createStore>
