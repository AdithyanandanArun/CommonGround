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

export type GroupRow = { id: string; name: string; inviteCode: string; isDemo: boolean; revision?: number; creatorMemberId?: string }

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

type Row = Record<string, any>

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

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
    revision: row.state_revision ?? 0,
    creatorMemberId: row.creator_member_id ?? undefined,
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
    createGroup(name: string, isDemo: boolean, at: string): GroupRow {
      const group = {
        id: randomUUID(),
        name,
        inviteCode: randomBytes(9).toString('base64url'),
        isDemo,
      }
      run(
        'insert into groups (id, name, invite_code, is_demo, created_at) values (?, ?, ?, ?, ?)',
        group.id,
        name,
        group.inviteCode,
        isDemo ? 1 : 0,
        at,
      )
      return group
    },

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

    unreadCount: (memberId: string, groupId: string) => Number(get(`select count(*) as count from messages where group_id = ? and status = 'posted' and member_id != ? and rowid > coalesce((select message_rowid from read_receipts where member_id = ?), 0)`, groupId, memberId, memberId)?.count ?? 0),
    markRead(memberId: string, groupId: string, messageId: string) {
      const message = get("select rowid as position from messages where id = ? and group_id = ? and status = 'posted'", messageId, groupId)
      if (!message) return false
      run('insert into read_receipts values (?, ?) on conflict(member_id) do update set message_rowid = max(message_rowid, excluded.message_rowid)', memberId, message.position)
      return true
    },
    audioIds: (groupId: string) =>
      all('select id from messages where group_id = ? and has_audio = 1', groupId).map(
        (row) => row.id as string,
      ),

    deleteGroup: (id: string) => {
      run('delete from events where group_id = ?', id)
      const result = run('delete from groups where id = ?', id)
      // Translations are shared by exact text; retain only content still referenced.
      run('delete from translations where text not in (select text from messages union select text from message_actions union select text from decision_versions)')
      return result
    },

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
      if (member.isAdmin) run('update groups set creator_member_id = ? where id = ? and creator_member_id is null', id, member.groupId)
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
      all('select * from members where group_id = ? and active = 1 order by created_at, rowid', groupId).map(
        toMember,
      ),

    membersAt: (groupId: string, at: string) => all('select * from members where group_id = ? and created_at <= ? order by created_at, rowid', groupId, at).map(toMember),
    memberships: (profileId: string) =>
      all('select * from members where profile_id = ? and active = 1 order by created_at, rowid', profileId).map(toMember),

    inactiveMembership: (profileId: string, groupId: string) => { const row = get('select * from members where profile_id = ? and group_id = ? order by created_at limit 1', profileId, groupId); return row && toMember(row) },
    restoreMember: (id: string) => run('update members set active = 1 where id = ?', id),
    formerMembers: (groupId: string) => all('select id, name from members where group_id = ? and active = 0', groupId).map((row) => ({ id: row.id as string, name: row.name as string })),
    contacts: (profileId: string) =>
      all(`select distinct other.* from members other
        join members mine on mine.group_id = other.group_id
        where mine.profile_id = ? and other.profile_id != ? and mine.active = 1 and other.active = 1
        order by other.name`, profileId, profileId).map(toMember),

    createSession(memberId: string): string {
      const token = randomBytes(32).toString('base64url')
      const account = get('select a.token_hash from account_sessions a join members m on m.profile_id = a.account_id where m.id = ? and a.expires_at > ? order by a.expires_at desc limit 1',memberId,Date.now())
      run('insert into sessions (token_hash, member_id, account_hash) values (?, ?, ?)',hash(token),memberId,account?.token_hash as string ?? null)
      return token
    },

    memberByToken(token: string): MemberRow | undefined {
      const row = get(
        'select m.* from sessions s join members m on m.id = s.member_id where s.token_hash = ? and m.active = 1 and ((s.account_hash is null and not exists (select 1 from accounts a where a.id = m.profile_id)) or exists (select 1 from account_sessions a where a.token_hash = s.account_hash and a.expires_at > ?))',
        hash(token), Date.now(),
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

    messageResponses: (messageId: string) => all('select member_id, choice from message_responses where message_id = ? order by created_at, member_id', messageId).map((row) => ({ memberId: row.member_id as string, choice: row.choice as 'agree' | 'object' })),
    respondToMessage: (messageId: string, memberId: string, choice: 'agree' | 'object', at: string) => run('insert into message_responses values (?, ?, ?, ?) on conflict(message_id, member_id) do update set choice = excluded.choice, created_at = excluded.created_at', messageId, memberId, choice, at),
    markAnalyzed: (messageId: string) => run("insert into message_analysis values (?, 'conversation-v2') on conflict(message_id) do update set revision = excluded.revision", messageId),
    needsAnalysis: (messageId: string) => !get("select message_id from message_analysis where message_id = ? and revision = 'conversation-v2'", messageId),
    messageActions: (id: string) => all('select kind, text, decision_id from message_actions where message_id = ? order by position', id).map((row) => ({ kind: row.kind as IntentKind, text: row.text as string, decisionId: row.decision_id as string | undefined })),
    linkAction: (id: string, position: number, kind: IntentKind, text: string, decisionId?: string) => run('insert into message_actions values (?, ?, ?, ?, ?)', id, position, kind, text, decisionId ?? null),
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
        "select id, decision_id from messages where group_id = ? and status = 'posted' and decision_id is not null union select m.id, a.decision_id from message_actions a join messages m on a.message_id = m.id where m.group_id = ? and a.decision_id is not null",
        groupId,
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

    translations(text: string): Translations {
      const result: Translations = {}
      for (const row of all('select * from translations where text = ?', text)) {
        result[row.language as Language] = row.result
      }
      return result
    },

    saveTranslations(text: string, translations: Translations): void {
      for (const [language, result] of Object.entries(translations)) {
        run('insert or replace into translations values (?, ?, ?)', text, language, result)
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

    // Sealed value only; callers open it with the group key box and never return or log the result.
    voiceKey(groupId: string): string | undefined {
      return get('select sealed from group_voice_keys where group_id = ?', groupId)?.sealed as string | undefined
    },

    saveVoiceKey(groupId: string, sealed: string | undefined, at: string): void {
      if (sealed === undefined) run('delete from group_voice_keys where group_id = ?', groupId)
      else run('insert or replace into group_voice_keys (group_id, sealed, updated_at) values (?, ?, ?)', groupId, sealed, at)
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
  }
}

export type Store = ReturnType<typeof createStore>
