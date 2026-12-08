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

const UNIQUE_VIOLATION = { code: '23505' }
const CHECK_VIOLATION = { code: '23514' }
const FOREIGN_KEY_VIOLATION = { code: '23503' }

async function count(sql: Sql, from: string, params: unknown[] = []): Promise<number> {
  return only(await sql.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${from}`, params)).n
}

async function revision(sql: Sql, householdId: string): Promise<number> {
  const row = only(
    await sql.query<{ revision: string }>('SELECT revision FROM households WHERE id = $1', [
      householdId,
    ]),
  )
  return Number(row.revision)
}

/** A household with Ana and Luis in it. */
async function couple(sql: Sql) {
  const household = await insertHousehold(sql)
  const ana = await insertUser(sql, household, { email: 'ana@example.com', name: 'Ana' })
  const luis = await insertUser(sql, household, { email: 'luis@example.com', name: 'Luis' })
  return { household, ana, luis }
}

describe('tasks', () => {
  it('number each task once per household', async () => {
    const sql = await makeTestDatabase()
    const here = await insertHousehold(sql)
    const there = await insertHousehold(sql)
    await insertTask(sql, here, { number: 1, title: 'Uno' })
    await expect(insertTask(sql, here, { number: 1, title: 'Otro' })).rejects.toMatchObject(
      UNIQUE_VIOLATION,
    )
    await insertTask(sql, there, { number: 1, title: 'Uno' })
    await expect(insertTask(sql, here, { number: 0, title: 'Cero' })).rejects.toMatchObject(
      CHECK_VIOLATION,
    )
  })

  it('keep a title pending only once per household', async () => {
    const sql = await makeTestDatabase()
    const { household, ana } = await couple(sql)
    const other = await insertHousehold(sql)
    await insertTask(sql, household, { title: 'Vender el carro', titleKey: 'vender el carro' })
    await expect(
      insertTask(sql, household, { title: 'Vender el Carro', titleKey: 'vender el carro' }),
    ).rejects.toMatchObject(UNIQUE_VIOLATION)
    // Another household, something done or something deleted do not count.
    await insertTask(sql, other, { title: 'Vender el carro', titleKey: 'vender el carro' })
    await insertTask(sql, household, { titleKey: 'pasajes', title: 'Pasajes', doneBy: ana })
    await insertTask(sql, household, { titleKey: 'pasajes', title: 'Pasajes' })
    await insertTask(sql, household, {
      titleKey: 'cajas',
      title: 'Cajas',
      deletedAt: '2026-12-01T00:00:00Z',
    })
    await insertTask(sql, household, { titleKey: 'cajas', title: 'Cajas' })
  })

  it('accept only the ten topics', async () => {
    const sql = await makeTestDatabase()
    const household = await insertHousehold(sql)
    for (const topic of [
      'legal',
      'money',
      'health',
      'pets',
      'selling',
      'shipping',
      'travel',
      'home',
      'shopping',
      'other',
    ]) {
      await insertTask(sql, household, { topic, title: `Algo de ${topic}` })
    }
    await expect(
      insertTask(sql, household, { topic: 'mascotas', title: 'Perros' }),
    ).rejects.toMatchObject(CHECK_VIOLATION)
  })

  it.each([
    ['an empty title', { title: '', titleKey: 'x' }],
    ['a title of 121 characters', { title: 'a'.repeat(121) }],
    ['an empty title key', { title: 'Algo', titleKey: '' }],
    ['notes of 4001 characters', { notes: 'a'.repeat(4001) }],
    ['6 labels', { labels: ['a', 'b', 'c', 'd', 'e', 'f'] }],
    ['a label of 25 characters', { labels: ['a'.repeat(25)] }],
    ['an empty label', { labels: [''] }],
  ])('refuse %s', async (_, fields) => {
    const sql = await makeTestDatabase()
    const household = await insertHousehold(sql)
    await expect(insertTask(sql, household, fields)).rejects.toMatchObject(CHECK_VIOLATION)
  })

  it('accept the longest title, notes and labels', async () => {
    const sql = await makeTestDatabase()
    const household = await insertHousehold(sql)
    await insertTask(sql, household, {
      title: 'a'.repeat(120),
      notes: 'b'.repeat(4000),
      labels: ['c'.repeat(24), 'd', 'e', 'f', 'g'],
    })
  })

  it('keep who did it only while it is done', async () => {
    const sql = await makeTestDatabase()
    const { household, ana } = await couple(sql)
    await expect(
      sql.query(
        `INSERT INTO tasks (id, household_id, number, title, title_key, topic, done_by)
         VALUES (gen_random_uuid(), $1, 99, 'Algo', 'algo', 'other', $2)`,
        [household, ana],
      ),
    ).rejects.toMatchObject(CHECK_VIOLATION)
  })
})

describe('households and accounts', () => {
  it.each([
    ['an empty name', "''", "'Europe/Madrid'", "'AAAAAAAAAAAAAAAA'"],
    ['a name of 61 characters', `'${'a'.repeat(61)}'`, "'Europe/Madrid'", "'AAAAAAAAAAAAAAAA'"],
    ['an empty time zone', "'Casa'", "''", "'AAAAAAAAAAAAAAAA'"],
    ['a short invitation code', "'Casa'", "'Europe/Madrid'", "'AAAA'"],
    ['an invitation code with other characters', "'Casa'", "'Europe/Madrid'", "'AAAAAAAAAAAAAAA+'"],
  ])('refuse a household with %s', async (_, name, timezone, code) => {
    const sql = await makeTestDatabase()
    await expect(
      sql.query(
        `INSERT INTO households (name, timezone, invite_code) VALUES (${name}, ${timezone}, ${code})`,
      ),
    ).rejects.toMatchObject(CHECK_VIOLATION)
  })

  it('give every household its own invitation code', async () => {
    const sql = await makeTestDatabase()
    await insertHousehold(sql, { inviteCode: 'AAAAAAAAAAAAAAAA' })
    await expect(insertHousehold(sql, { inviteCode: 'AAAAAAAAAAAAAAAA' })).rejects.toMatchObject(
      UNIQUE_VIOLATION,
    )
  })

  it.each([
    ['an email with capitals', { email: 'Ana@example.com' }],
    ['an email with spaces around', { email: ' ana@example.com' }],
    ['an empty email', { email: '' }],
    ['an empty name', { name: '' }],
    ['a name of 41 characters', { name: 'a'.repeat(41) }],
    ['a password that is not a bcrypt hash', { passwordHash: 'la-clave' }],
  ])('refuse an account with %s', async (_, fields) => {
    const sql = await makeTestDatabase()
    const household = await insertHousehold(sql)
    await expect(insertUser(sql, household, fields)).rejects.toMatchObject(CHECK_VIOLATION)
  })

  it('give every email one account', async () => {
    const sql = await makeTestDatabase()
    const household = await insertHousehold(sql)
    await insertUser(sql, household, { email: 'ana@example.com' })
    await expect(insertUser(sql, household, { email: 'ana@example.com' })).rejects.toMatchObject(
      UNIQUE_VIOLATION,
    )
  })

  it('keep a household while someone is in it', async () => {
    const sql = await makeTestDatabase()
    const { household } = await couple(sql)
    await expect(
      sql.query('DELETE FROM households WHERE id = $1', [household]),
    ).rejects.toMatchObject(FOREIGN_KEY_VIOLATION)
  })
})

describe('deleting an account', () => {
  it('deletes its sessions and leaves what it wrote down without an author', async () => {
    const sql = await makeTestDatabase()
    const { household, ana, luis } = await couple(sql)
    await insertSession(sql, ana)
    await insertSession(sql, luis)
    const task = await insertTask(sql, household, { createdBy: ana, doneBy: ana })
    await sql.query('DELETE FROM users WHERE id = $1', [ana])
    expect(await count(sql, 'sessions')).toBe(1)
    const row = only(
      await sql.query<{ created_by: string | null; done_by: string | null }>(
        'SELECT created_by, done_by FROM tasks WHERE id = $1',
        [task],
      ),
    )
    expect(row).toEqual({ created_by: null, done_by: null })
  })
})

describe('users_password_changed', () => {
  it('ends every session of the account whose password changes, and only those', async () => {
    const sql = await makeTestDatabase()
    const { ana, luis } = await couple(sql)
    await insertSession(sql, ana)
    await insertSession(sql, ana)
    await insertSession(sql, luis)
    await sql.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
      `$2b$04$${'b'.repeat(53)}`,
      ana,
    ])
    expect(await count(sql, 'sessions WHERE user_id = $1', [ana])).toBe(0)
    expect(await count(sql, 'sessions WHERE user_id = $1', [luis])).toBe(1)
  })

  it('revokes the personal tokens of that account too, and only those', async () => {
    const sql = await makeTestDatabase()
    const { ana, luis } = await couple(sql)
    for (const [user, hash] of [
      [ana, 'a1'],
      [ana, 'a2'],
      [luis, 'l1'],
    ]) {
      await sql.query(
        "INSERT INTO personal_tokens (user_id, name, token_hash) VALUES ($1, 'Pruebas', $2)",
        [user, hash],
      )
    }
    await sql.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
      `$2b$04$${'b'.repeat(53)}`,
      ana,
    ])
    expect(await count(sql, 'personal_tokens WHERE user_id = $1', [ana])).toBe(0)
    expect(await count(sql, 'personal_tokens WHERE user_id = $1', [luis])).toBe(1)
  })

  it('keeps the sessions when the password stays the same', async () => {
    const sql = await makeTestDatabase()
    const { ana } = await couple(sql)
    await insertSession(sql, ana)
    await sql.query('UPDATE users SET password_hash = password_hash, name = $1 WHERE id = $2', [
      'Ana María',
      ana,
    ])
    expect(await count(sql, 'sessions')).toBe(1)
  })
})

describe('users_left_household', () => {
  it('deletes the household, with its tasks, when the last one leaves', async () => {
    const sql = await makeTestDatabase()
    const household = await insertHousehold(sql)
    const ana = await insertUser(sql, household)
    await insertTask(sql, household, { createdBy: ana })
    await sql.query('DELETE FROM users WHERE id = $1', [ana])
    expect(await count(sql, 'households')).toBe(0)
    expect(await count(sql, 'tasks')).toBe(0)
  })

  it('raises the revision when someone leaves and others stay', async () => {
    const sql = await makeTestDatabase()
    const { household, ana } = await couple(sql)
    await insertTask(sql, household, { createdBy: ana })
    const before = await revision(sql, household)
    await sql.query('DELETE FROM users WHERE id = $1', [ana])
    expect(await revision(sql, household)).toBe(before + 1)
    expect(await count(sql, 'tasks')).toBe(1)
  })

  it('does the same when someone moves to another household', async () => {
    const sql = await makeTestDatabase()
    const { household, ana, luis } = await couple(sql)
    const elsewhere = await insertHousehold(sql)
    const before = await revision(sql, household)
    await sql.query('UPDATE users SET household_id = $1 WHERE id = $2', [elsewhere, ana])
    expect(await revision(sql, household)).toBe(before + 1)

    await sql.query('UPDATE users SET household_id = $1 WHERE id = $2', [elsewhere, luis])
    expect(await count(sql, 'households WHERE id = $1', [household])).toBe(0)
    expect(await count(sql, 'users WHERE household_id = $1', [elsewhere])).toBe(2)
  })

  it('does nothing when the household stays the same', async () => {
    const sql = await makeTestDatabase()
    const { household, ana } = await couple(sql)
    const before = await revision(sql, household)
    await sql.query('UPDATE users SET household_id = household_id, name = $1 WHERE id = $2', [
      'Ana María',
      ana,
    ])
    expect(await revision(sql, household)).toBe(before)
  })
})
