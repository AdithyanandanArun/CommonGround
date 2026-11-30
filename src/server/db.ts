import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const schema = `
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
create table if not exists messages (
  id text primary key, group_id text not null references groups(id) on delete cascade,
  member_id text not null, status text not null, kind text not null, language text not null,
  text text not null, has_audio integer not null, decision_id text, created_at text not null
);
create index if not exists messages_group on messages(group_id, created_at);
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
-- Translations are cached per group. The unscoped legacy translations table is left untouched and unused.
create table if not exists group_translations (
  group_id text not null references groups(id) on delete cascade, text text not null,
  language text not null, result text not null, primary key (group_id, text, language)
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
create table if not exists events (
  id integer primary key autoincrement, group_id text not null references groups(id) on delete cascade,
  member_id text, type text not null, detail text not null, created_at text not null
);
create table if not exists dial_in_pins (
  id text primary key, group_id text not null references groups(id) on delete cascade,
  member_id text not null, decision_id text not null, version integer not null,
  salt text not null, digest text not null, expires_at text not null, closed_at text,
  created_at text not null
);
create index if not exists dial_in_pins_open on dial_in_pins(closed_at, expires_at);
-- Public sign-in. An account is an opaque id mapped from the provider's user id; the provider id is
-- never sent to clients. Application sessions are opaque nonces stored only as hashes.
create table if not exists accounts (
  id text primary key, subject text not null unique, created_at text not null
);
create table if not exists access_sessions (
  token_hash text primary key, account_id text not null references accounts(id) on delete cascade,
  created_at text not null, expires_at text not null, revoked_at text
);
create index if not exists access_sessions_account on access_sessions(account_id);
create table if not exists dial_in_calls (
  call_uuid text primary key, group_id text, member_id text, decision_id text, version integer,
  pin_id text, language text not null default 'en', step text not null, status text not null,
  outcome text, pin_tries integer not null default 0, strikes integer not null default 0,
  retries integer not null default 0, turns integer not null default 0, turn integer not null default 1,
  reason text, started_at text not null, expires_at text not null, updated_at text not null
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
  db.exec('create index if not exists members_profile on members(profile_id)')
  const groupColumns = db.prepare('pragma table_info(groups)').all() as { name: string }[]
  if (!groupColumns.some((column) => column.name === 'owner_account_id')) {
    db.exec('alter table groups add column owner_account_id text')
  }
  db.exec('create index if not exists groups_owner on groups(owner_account_id)')
  const callColumns = db.prepare('pragma table_info(dial_in_calls)').all() as { name: string }[]
  if (!callColumns.some((column) => column.name === 'turn')) {
    db.exec('alter table dial_in_calls add column turn integer not null default 1')
  }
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
