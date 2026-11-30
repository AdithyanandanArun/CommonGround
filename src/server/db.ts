import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const schema = `
create table if not exists accounts (
  id text primary key, name text not null, email text not null unique, password_hash text not null
);
create table if not exists account_sessions (
  token_hash text primary key, account_id text not null references accounts(id), expires_at integer not null
);
create table if not exists groups (
  id text primary key, name text not null, invite_code text not null unique,
  is_demo integer not null default 0, created_at text not null
);
create table if not exists members (
  id text primary key, group_id text not null references groups(id) on delete cascade,
  name text not null, language text not null, phone text, call_opt_in integer not null,
  is_admin integer not null, created_at text not null
);
create index if not exists members_group on members(group_id);
create table if not exists sessions (
  token_hash text primary key, member_id text not null references members(id) on delete cascade
);
create table if not exists visit_snapshots (
 member_id text primary key references members(id) on delete cascade,
 revision integer not null, snapshot text not null
);
create table if not exists account_recovery (
 account_id text not null references accounts(id) on delete cascade,
 code_hash text primary key
);
create table if not exists message_actions (
 message_id text not null references messages(id) on delete cascade,
 position integer not null, kind text not null, text text not null, decision_id text,
 primary key (message_id, position)
);
create table if not exists read_receipts (
  member_id text primary key references members(id) on delete cascade,
  message_rowid integer not null default 0
);
create table if not exists messages (
  id text primary key, group_id text not null references groups(id) on delete cascade,
  member_id text not null, status text not null, kind text not null, language text not null,
  text text not null, has_audio integer not null, decision_id text, created_at text not null
);
create index if not exists messages_group on messages(group_id, created_at);
create table if not exists message_responses (
  message_id text not null references messages(id) on delete cascade,
  member_id text not null references members(id) on delete cascade,
  choice text not null, created_at text not null,
  primary key (message_id, member_id)
);
create table if not exists message_analysis (
  message_id text primary key references messages(id) on delete cascade,
  revision text not null
);
create table if not exists decisions (
  id text primary key, group_id text not null references groups(id) on delete cascade,
  author_id text not null, status text not null, depends_on text not null, created_at text not null
);
create index if not exists decisions_group on decisions(group_id);
create table if not exists decision_versions (
  decision_id text not null references decisions(id) on delete cascade, number integer not null,
  text text not null, language text not null, eligible text not null, affected text not null,
  votes text not null, acknowledgements text not null, created_at text not null, reason text,
  primary key (decision_id, number)
);
create table if not exists translations (
  text text not null, language text not null, result text not null, primary key (text, language)
);
create table if not exists calls (
  id text primary key, group_id text not null references groups(id) on delete cascade,
  member_id text not null, decision_id text not null, version integer not null,
  status text not null, step text not null, attempt integer not null, provider text not null,
  prompt text not null, not_before text not null, updated_at text not null,
  unique (member_id, decision_id, version, attempt)
);
create index if not exists calls_group on calls(group_id);
create table if not exists notifications (
  id text primary key, group_id text not null references groups(id) on delete cascade,
  member_id text not null, decision_id text not null, version integer not null, kind text not null,
  is_read integer not null default 0, created_at text not null,
  unique (member_id, decision_id, version, kind)
);
create table if not exists settings (
  group_id text not null references groups(id) on delete cascade, key text not null,
  value text not null, primary key (group_id, key)
);
-- One sealed Sarvam key per group (see group-keys.ts). Never read back as plaintext.
create table if not exists group_voice_keys (
  group_id text primary key references groups(id) on delete cascade, sealed text not null, updated_at text not null
);
create table if not exists events (
  id integer primary key autoincrement, group_id text not null references groups(id) on delete cascade,
  member_id text, type text not null, detail text not null, created_at text not null
);
`

export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 5000;')
  db.exec(schema)
  // Preserve existing prototype data while linking a person's memberships across groups.
  const columns = db.prepare('pragma table_info(members)').all() as { name: string }[]
  if (!columns.some((column) => column.name === 'profile_id')) {
    db.exec('alter table members add column profile_id text')
    db.exec('update members set profile_id = id where profile_id is null')
  }
  const groupColumns = db.prepare('pragma table_info(groups)').all() as { name: string }[]
  if (!groupColumns.some((column) => column.name === 'creator_member_id')) {
    db.exec('alter table groups add column creator_member_id text')
    db.exec(`update groups set creator_member_id = (select id from members where group_id = groups.id and is_admin = 1 order by created_at, rowid limit 1)`)
  }
  const accountColumns = db.prepare('pragma table_info(accounts)').all() as { name: string }[]
  if (!accountColumns.some((column) => column.name === 'language')) db.exec("alter table accounts add column language text not null default 'en'")
  if (!columns.some((column) => column.name === 'active')) db.exec('alter table members add column active integer not null default 1')
  if (!groupColumns.some((column) => column.name === 'state_revision')) db.exec('alter table groups add column state_revision integer not null default 0')
  const sessionColumns = db.prepare('pragma table_info(sessions)').all() as { name: string }[]
  if (!sessionColumns.some((column) => column.name === 'account_hash')) db.exec('alter table sessions add column account_hash text')
  db.exec('create index if not exists members_profile on members(profile_id)')
  db.exec('create table if not exists schema_migrations (id text primary key)')
  if (!db.prepare('select id from schema_migrations where id = ?').get('english_member_preferences_v1')) {
    transaction(db, () => {
      db.exec("update members set language = 'en'")
      db.prepare('insert into schema_migrations (id) values (?)').run('english_member_preferences_v1')
    })
  }
  return db
}

export function transaction<T>(db: DatabaseSync, action: () => T): T {
  db.exec('begin immediate')
  try {
    const result = action()
    db.exec('commit')
    return result
  } catch (error) {
    db.exec('rollback')
    throw error
  }
}
