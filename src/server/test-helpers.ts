import { randomBytes } from 'node:crypto'
import { PGlite, type PGliteInterface } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import type { Hono } from 'hono'
import { beforeAll, onTestFinished } from 'vitest'
import { createApp } from './app'
import { loadConfig } from './config'
import { migrate } from './migrations'
import type { Sql } from './sql'

type PGliteTarget = Pick<PGliteInterface, 'query' | 'exec'>

/** The Sql interface over PGlite (Postgres in WebAssembly), for the tests. */
export function pgliteSql(db: PGliteInterface): Sql {
  let closed = false
  const wrap = (target: PGliteTarget, inTransaction: boolean): Sql => ({
    async query<R>(text: string, params: readonly unknown[] = []) {
      return (await target.query<R>(text, [...params])).rows
    },
    async exec(text) {
      await target.exec(text)
    },
    transaction(fn) {
      if (inTransaction) throw new Error('Nested transactions are not supported')
      return db.transaction((tx) => fn(wrap(tx, true)))
    },
    async close() {
      if (inTransaction || closed) return
      closed = true
      await db.close()
    },
  })
  return wrap(db, false)
}

/** An empty PGlite database with the extensions the migrations need. */
export function emptyDatabase(): Promise<PGliteInterface> {
  return PGlite.create({ extensions: { pgcrypto } })
}

let template: Promise<PGliteInterface> | null = null

/** One migrated database per test file; every test gets its own copy. */
function migratedTemplate(): Promise<PGliteInterface> {
  template ??= (async () => {
    const db = await emptyDatabase()
    await migrate(pgliteSql(db))
    return db
  })()
  return template
}

// Otherwise the first test of each file pays for preparing the template
// (PGlite in WebAssembly and every migration): on a busy CI machine that takes
// longer than a test's own time. Every file that uses these helpers prepares
// it before its tests, with time to spare.
beforeAll(async () => {
  await migratedTemplate()
}, 60_000)

/**
 * A fresh, migrated database. Made inside a test, it is closed when the test
 * ends; made at the top of a file, it lives as long as the file's worker.
 */
export async function makeTestDatabase(): Promise<Sql> {
  const sql = pgliteSql(await (await migratedTemplate()).clone())
  try {
    onTestFinished(() => sql.close())
  } catch {
    // Not inside a test.
  }
  return sql
}

export interface TestAppOptions {
  production?: boolean
  /** Extra environment for loadConfig, e.g. { MIGRA_SIGNUP: 'closed' }. */
  env?: NodeJS.ProcessEnv
  clientDir?: string | null
  start?: number
}

export interface TestApp {
  app: Hono
  sql: Sql
  clock: { now: number }
}

/** The app wired for tests: fresh database and a clock the test controls. */
export async function makeTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const clock = { now: options.start ?? Date.UTC(2026, 11, 7, 12) }
  const config = loadConfig(
    { NODE_ENV: options.production ? 'production' : 'test', ...options.env },
    options.clientDir ?? null,
  )
  const sql = await makeTestDatabase()
  const app = createApp({ config, sql, now: () => clock.now })
  return { app, sql, clock }
}

export function jsonInit(
  method: string,
  body: unknown,
  headers: Record<string, string> = {},
): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }
}

// Rows written straight to the database, for the tests of the schema and of
// what the domain reads. The app itself creates them through the domain.

/** Looks like a bcrypt hash; nobody can log in with it. */
export const FAKE_PASSWORD_HASH = `$2b$04$${'a'.repeat(53)}`

/** A fresh invitation code: 16 base64url characters. */
export function newInviteCode(): string {
  return randomBytes(12).toString('base64url')
}

/** The only row a query returns, or an error if there is none. */
export function only<R>(rows: R[]): R {
  const [row] = rows
  if (row === undefined) throw new Error('the query returned no row')
  return row
}

export async function insertHousehold(
  sql: Sql,
  fields: { name?: string; timezone?: string; inviteCode?: string } = {},
): Promise<string> {
  const row = only(
    await sql.query<{ id: string }>(
      'INSERT INTO households (name, timezone, invite_code) VALUES ($1, $2, $3) RETURNING id',
      [
        fields.name ?? 'Nuestra mudanza',
        fields.timezone ?? 'Europe/Madrid',
        fields.inviteCode ?? newInviteCode(),
      ],
    ),
  )
  return row.id
}

export async function insertUser(
  sql: Sql,
  householdId: string,
  fields: { email?: string; name?: string; passwordHash?: string } = {},
): Promise<string> {
  const row = only(
    await sql.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, name, household_id)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [
        fields.email ?? 'ana@example.com',
        fields.passwordHash ?? FAKE_PASSWORD_HASH,
        fields.name ?? 'Ana',
        householdId,
      ],
    ),
  )
  return row.id
}

export async function insertSession(
  sql: Sql,
  userId: string,
  expiresAt = '2099-01-01T00:00:00Z',
): Promise<string> {
  const tokenHash = randomBytes(32).toString('hex')
  await sql.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [
    tokenHash,
    userId,
    expiresAt,
  ])
  return tokenHash
}

export interface TaskFields {
  number?: number
  title?: string
  titleKey?: string
  topic?: string
  notes?: string
  labels?: string[]
  createdBy?: string | null
  doneBy?: string | null
  doneAt?: string | null
  deletedAt?: string | null
}

let nextTaskNumber = 1

export async function insertTask(
  sql: Sql,
  householdId: string,
  fields: TaskFields = {},
): Promise<string> {
  const title = fields.title ?? 'Sacar los pasaportes'
  const row = only(
    await sql.query<{ id: string }>(
      `INSERT INTO tasks (id, household_id, number, title, title_key, topic, notes, labels,
                          created_by, done_by, done_at, deleted_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [
        householdId,
        fields.number ?? nextTaskNumber++,
        title,
        fields.titleKey ?? title.toLowerCase(),
        fields.topic ?? 'legal',
        fields.notes ?? '',
        fields.labels ?? [],
        fields.createdBy ?? null,
        fields.doneBy ?? null,
        fields.doneAt ?? (fields.doneBy ? '2026-12-01T10:00:00Z' : null),
        fields.deletedAt ?? null,
      ],
    ),
  )
  return row.id
}
