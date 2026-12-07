import { randomBytes } from 'node:crypto'
import { PGlite, type PGliteInterface } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import type { Hono } from 'hono'
import { beforeAll, onTestFinished } from 'vitest'
import type { SessionInfo } from '../shared/api'
import { createApp } from './app'
import { hashPassword } from './auth'
import { loadConfig } from './config'
import { Accounts } from './domain/accounts'
import { type AuthLimiters, defaultAuthLimiters } from './limits'
import { migrate } from './migrations'
import type { AppEnv } from './routes/auth'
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

export const TEST_NAME = 'Ana'
export const TEST_EMAIL = 'ana@example.com'
export const TEST_PASSWORD = 'una-contrasena-de-prueba'
export const TEST_TIMEZONE = 'Europe/Madrid'
/** The lowest bcrypt cost: the tests hash many passwords. */
export const TEST_BCRYPT_COST = 4

export interface TestAppOptions {
  production?: boolean
  /** Extra environment for loadConfig, e.g. { MIGRA_SIGNUP: 'closed' }. */
  env?: NodeJS.ProcessEnv
  clientDir?: string | null
  start?: number
}

export interface NewTestAccount {
  name?: string
  email?: string
  password?: string
  timezone?: string
}

export interface TestApp {
  app: Hono<AppEnv>
  sql: Sql
  limiters: AuthLimiters
  clock: { now: number }
  /** Creates an account (with its own household) and returns its session cookie. */
  register: (account?: NewTestAccount) => Promise<string>
  /** Logs in with an existing account and returns its session cookie. */
  login: (email?: string, password?: string) => Promise<string>
}

/** The app wired for tests: fresh database, controllable clock, fresh limiters, cheap bcrypt. */
export async function makeTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const clock = { now: options.start ?? Date.UTC(2026, 11, 7, 12) }
  const config = loadConfig(
    { NODE_ENV: options.production ? 'production' : 'test', ...options.env },
    options.clientDir ?? null,
  )
  const sql = await makeTestDatabase()
  const limiters = defaultAuthLimiters()
  const app = createApp({
    config,
    sql,
    limiters,
    now: () => clock.now,
    bcryptCost: TEST_BCRYPT_COST,
  })

  async function register(account: NewTestAccount = {}): Promise<string> {
    const body = {
      name: account.name ?? TEST_NAME,
      email: account.email ?? TEST_EMAIL,
      password: account.password ?? TEST_PASSWORD,
      timezone: account.timezone ?? TEST_TIMEZONE,
    }
    // Every test account comes from its own address, so the sign-up limit never gets in the way.
    const headers = { 'cf-connecting-ip': `192.0.2.${(registered++ % 250) + 1}` }
    const res = await app.request('/api/auth/register', jsonInit('POST', body, headers))
    if (res.status !== 201) throw new Error(`register failed with ${res.status}`)
    return sessionCookie(res)
  }
  let registered = 0

  async function login(email = TEST_EMAIL, password = TEST_PASSWORD): Promise<string> {
    const res = await app.request('/api/auth/login', jsonInit('POST', { email, password }))
    if (res.status !== 200) throw new Error(`login failed with ${res.status}`)
    return sessionCookie(res)
  }

  return { app, sql, limiters, clock, register, login }
}

/**
 * Creates an account inside an existing household (as joining with an
 * invitation does) and returns its session cookie.
 */
export async function addMember(
  test: TestApp,
  householdId: string,
  account: NewTestAccount = {},
): Promise<string> {
  const email = account.email ?? 'luis@example.com'
  const password = account.password ?? TEST_PASSWORD
  const passwordHash = await hashPassword(password, TEST_BCRYPT_COST)
  const accounts = new Accounts(test.sql, () => test.clock.now)
  const created = await accounts.createInHousehold(
    { name: account.name ?? 'Luis', email, passwordHash },
    householdId,
  )
  if (created === 'email_taken') throw new Error(`${email} already has an account`)
  return test.login(email, password)
}

/** The household of the account behind a session cookie. */
export async function householdOf(app: Hono<AppEnv>, cookie: string): Promise<string> {
  const res = await app.request('/api/auth/session', { headers: { cookie } })
  const { user } = (await res.json()) as SessionInfo
  if (!user) throw new Error('no session behind that cookie')
  return user.householdId
}

/** "migra_session=…" from a response's Set-Cookie, ready for a Cookie header. */
export function sessionCookie(res: Response): string {
  const header = res.headers.get('set-cookie') ?? ''
  const pair = header.split(';')[0] ?? ''
  if (!pair.startsWith('migra_session=')) throw new Error('no session cookie in response')
  return pair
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

/**
 * Fills a household quickly: `count` pending tasks («Pendiente 1»,
 * «Pendiente 2»…) written straight to the database and numbered as the
 * household would number them, moving its next number on.
 */
export async function seedTasks(sql: Sql, householdId: string, count: number): Promise<void> {
  const { first } = only(
    await sql.query<{ first: number }>(
      `UPDATE households SET next_number = next_number + $2::int WHERE id = $1
       RETURNING next_number - $2::int AS first`,
      [householdId, count],
    ),
  )
  await sql.query(
    `INSERT INTO tasks (id, household_id, number, title, title_key, topic)
     SELECT gen_random_uuid(), $1, n, 'Pendiente ' || n, 'pendiente ' || n, 'other'
       FROM generate_series($2::int, $3::int) AS n`,
    [householdId, first, first + count - 1],
  )
}
