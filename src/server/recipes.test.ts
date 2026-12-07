// The SQL recipes of the README, run as they are written there against the
// schema, so the README never drifts from the database.
import { readFileSync } from 'node:fs'
import bcrypt from 'bcryptjs'
import { describe, expect, it } from 'vitest'
import type { Sql } from './sql'
import {
  insertHousehold,
  insertSession,
  insertTask,
  insertUser,
  makeTestDatabase,
  only,
} from './test-helpers'

const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
const recipes = [...readme.matchAll(/```sql\n([\s\S]*?)```/g)].map((match) => match[1] ?? '')
const [resetPassword = '', moveOut = '', deleteAccount = ''] = recipes

const EMAIL = 'persona@example.com'

/** The household of the recipes: the person, someone else and a task of the person. */
async function setUp(sql: Sql, { alone = false } = {}) {
  const household = await insertHousehold(sql, { timezone: 'America/Bogota' })
  const person = await insertUser(sql, household, { email: EMAIL, name: 'Ana' })
  const other = alone ? null : await insertUser(sql, household, { email: 'luis@example.com' })
  await insertSession(sql, person)
  if (other) await insertSession(sql, other)
  const task = await insertTask(sql, household, { createdBy: person })
  return { household, person, other, task }
}

async function personRow(sql: Sql) {
  return sql.query<{ id: string; household_id: string; password_hash: string }>(
    'SELECT id, household_id, password_hash FROM users WHERE email = $1',
    [EMAIL],
  )
}

async function sessionsOf(sql: Sql, userId: string): Promise<number> {
  return only(
    await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM sessions WHERE user_id = $1', [
      userId,
    ]),
  ).n
}

describe('the README recipes', () => {
  it('are three, all about the same placeholder email', () => {
    expect(recipes).toHaveLength(3)
    for (const recipe of recipes) expect(recipe).toContain(`'${EMAIL}'`)
  })

  it('«Poner una contraseña nueva» sets a password the app accepts and ends the sessions', async () => {
    const sql = await makeTestDatabase()
    const { person, other } = await setUp(sql)
    // The lowest bcrypt cost, so the test stays fast; the rest as written.
    expect(resetPassword).toContain("gen_salt('bf', 12)")
    await sql.exec(resetPassword.replace("gen_salt('bf', 12)", "gen_salt('bf', 4)"))
    const row = only(await personRow(sql))
    expect(await bcrypt.compare('la-contraseña-nueva', row.password_hash)).toBe(true)
    expect(await sessionsOf(sql, person)).toBe(0)
    expect(await sessionsOf(sql, other ?? '')).toBe(1)
  })

  it('«Sacar a alguien de su hogar» moves the person to a new, empty household', async () => {
    const sql = await makeTestDatabase()
    const { household, person, task } = await setUp(sql)
    await sql.exec(moveOut)
    const row = only(await personRow(sql))
    expect(row.household_id).not.toBe(household)
    const fresh = only(
      await sql.query<{ name: string; timezone: string; invite_code: string }>(
        'SELECT name, timezone, invite_code FROM households WHERE id = $1',
        [row.household_id],
      ),
    )
    expect(fresh.name).toBe('Nuestra mudanza')
    expect(fresh.timezone).toBe('America/Bogota')
    expect(fresh.invite_code).toMatch(/^[A-Za-z0-9_-]{16}$/)
    // What the person wrote down stays in the household they leave; their sessions stay open.
    const left = only(
      await sql.query<{ household_id: string }>('SELECT household_id FROM tasks WHERE id = $1', [
        task,
      ]),
    )
    expect(left.household_id).toBe(household)
    expect(await sessionsOf(sql, person)).toBe(1)
  })

  it('«Borrar una cuenta» deletes it with its sessions and keeps its tasks in the household', async () => {
    const sql = await makeTestDatabase()
    const { household, person, task } = await setUp(sql)
    await sql.exec(deleteAccount)
    expect(await personRow(sql)).toEqual([])
    expect(await sessionsOf(sql, person)).toBe(0)
    const row = only(
      await sql.query<{ household_id: string; created_by: string | null }>(
        'SELECT household_id, created_by FROM tasks WHERE id = $1',
        [task],
      ),
    )
    expect(row).toEqual({ household_id: household, created_by: null })
  })

  it('«Borrar una cuenta» of the last person deletes the household with its tasks', async () => {
    const sql = await makeTestDatabase()
    await setUp(sql, { alone: true })
    await sql.exec(deleteAccount)
    const [households, tasks] = await Promise.all([
      sql.query<{ n: number }>('SELECT count(*)::int AS n FROM households'),
      sql.query<{ n: number }>('SELECT count(*)::int AS n FROM tasks'),
    ])
    expect(only(households).n).toBe(0)
    expect(only(tasks).n).toBe(0)
  })
})
