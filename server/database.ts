import type { Client } from '@libsql/client'
import { createClient } from '@libsql/client/http'

const schema = [
  `CREATE TABLE IF NOT EXISTS conversations (
    owner TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL,
    model TEXT NOT NULL, updated_at TEXT NOT NULL, revision INTEGER NOT NULL,
    PRIMARY KEY (owner, id)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_images (
    id TEXT PRIMARY KEY, owner TEXT, team_id TEXT, conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL, mime_type TEXT NOT NULL, byte_length INTEGER NOT NULL,
    CHECK ((owner IS NULL) <> (team_id IS NULL))
  )`,
  `CREATE INDEX IF NOT EXISTS chat_images_personal ON chat_images(owner, conversation_id, message_id)`,
  `CREATE INDEX IF NOT EXISTS chat_images_team ON chat_images(team_id, conversation_id, message_id)`,
  `CREATE TABLE IF NOT EXISTS chat_image_chunks (
    image_id TEXT NOT NULL, position INTEGER NOT NULL, data BLOB NOT NULL,
    PRIMARY KEY (image_id, position), FOREIGN KEY (image_id) REFERENCES chat_images(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    owner TEXT NOT NULL, conversation_id TEXT NOT NULL, position INTEGER NOT NULL,
    id TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('user', 'assistant')), content TEXT NOT NULL,
    PRIMARY KEY (owner, conversation_id, position),
    UNIQUE (owner, conversation_id, id)
  )`,
  `CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL,
    name TEXT NOT NULL, email TEXT, expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS auth_sessions_expiry ON auth_sessions (expires_at)`,
  `CREATE TABLE IF NOT EXISTS google_embed_signins (
    challenge TEXT PRIMARY KEY NOT NULL, owner TEXT, name TEXT, email TEXT, expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS google_embed_signins_expiry ON google_embed_signins (expires_at)`,
  `CREATE TABLE IF NOT EXISTS openai_signins (
    ticket_hash TEXT PRIMARY KEY NOT NULL, state_hash TEXT NOT NULL, nonce TEXT NOT NULL,
    verifier TEXT NOT NULL, client_id TEXT NOT NULL, redirect_uri TEXT NOT NULL, expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS openai_signins_expiry ON openai_signins (expires_at)`,
  `CREATE TABLE IF NOT EXISTS account_keys (
    owner TEXT NOT NULL, provider TEXT NOT NULL, sealed_key TEXT NOT NULL,
    PRIMARY KEY (owner, provider)
  )`,
  `CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, owner TEXT NOT NULL,
    invite_hash TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS team_members (
    team_id TEXT NOT NULL, account_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
    PRIMARY KEY (team_id, account_id)
  )`,
  `CREATE INDEX IF NOT EXISTS team_members_account ON team_members (account_id)`,
  `CREATE TABLE IF NOT EXISTS team_conversations (
    id TEXT PRIMARY KEY NOT NULL, team_id TEXT NOT NULL, title TEXT NOT NULL, created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS team_conversations_team ON team_conversations (team_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS team_turns (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT NOT NULL, id TEXT NOT NULL,
    author TEXT NOT NULL, question TEXT NOT NULL, model TEXT NOT NULL, answer TEXT,
    status TEXT NOT NULL CHECK (status IN ('pending', 'done', 'failed')), created_at INTEGER NOT NULL,
    UNIQUE (conversation_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS team_turns_conversation ON team_turns (conversation_id, seq)`,
  `CREATE TABLE IF NOT EXISTS team_turn_annotations (
    turn_seq INTEGER PRIMARY KEY NOT NULL, member_id TEXT NOT NULL, mentions TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS team_turn_annotations_member ON team_turn_annotations (member_id, turn_seq)`,
  `CREATE TABLE IF NOT EXISTS team_member_messages (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT NOT NULL, id TEXT NOT NULL,
    member_id TEXT NOT NULL, author TEXT NOT NULL, content TEXT NOT NULL, mentions TEXT NOT NULL,
    UNIQUE (conversation_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS team_member_messages_conversation ON team_member_messages (conversation_id, seq)`,
  `CREATE TABLE IF NOT EXISTS teamflow_links (
    owner TEXT PRIMARY KEY NOT NULL, member_id TEXT NOT NULL UNIQUE
  )`,
  `CREATE TABLE IF NOT EXISTS teamflow_unlinks (
    owner TEXT PRIMARY KEY NOT NULL, member_id TEXT NOT NULL UNIQUE, operation_id TEXT NOT NULL UNIQUE
  )`,
  `CREATE TABLE IF NOT EXISTS teamflow_link_requests (
    state_hash TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL, scope TEXT NOT NULL UNIQUE,
    verifier TEXT NOT NULL, expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS teamflow_link_requests_expiry ON teamflow_link_requests (expires_at)`,
  `CREATE TABLE IF NOT EXISTS teamflow_teams (
    project_id TEXT PRIMARY KEY NOT NULL, team_id TEXT NOT NULL UNIQUE
  )`,
]

let connection: Promise<Client> | undefined

export async function initializeDatabase(client: Client) {
  // Version markers are committed with the schema. Concurrent cold starts
  // can safely run the same idempotent migration on an unversioned database.
  const marker = 'moru_schema_v1'
  const existing = await client.execute({
    sql: "SELECT name FROM sqlite_master WHERE (type = 'table' AND name = ?) OR (type = 'index' AND name = 'conversations_recent_page')",
    args: [marker],
  })
  const present = new Set(existing.rows.map(row => row.name))
  const changes = present.has(marker) ? [] : [...schema, `CREATE TABLE IF NOT EXISTS ${marker} (version INTEGER PRIMARY KEY)`]
  if (!present.has('conversations_recent_page')) changes.push(
    'CREATE INDEX IF NOT EXISTS conversations_recent_page ON conversations(owner, updated_at DESC, id DESC)',
    'DROP INDEX IF EXISTS conversations_recent',
  )
  if (changes.length) await client.batch(changes, 'write')
  return client
}

export function cloudDatabase() {
  const url = process.env.TURSO_DATABASE_URL?.replace(/^libsql:/, 'https:')
  const authToken = process.env.TURSO_AUTH_TOKEN
  if (!url?.startsWith('https://') || !authToken) throw new Error('Missing or invalid Turso configuration')

  if (!connection) {
    const client = createClient({ url, authToken })
    connection = initializeDatabase(client).catch((error: unknown) => {
      client.close()
      connection = undefined
      throw error
    })
  }
  return connection
}
