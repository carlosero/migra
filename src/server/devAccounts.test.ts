import { afterEach, describe, expect, it, vi } from 'vitest'
import { hashPassword } from './auth'
import { ensureDevAccounts } from './devAccounts'
import { Accounts } from './domain/accounts'
import { makeTestDatabase, TEST_BCRYPT_COST } from './test-helpers'

const hash = (password: string) => hashPassword(password, TEST_BCRYPT_COST)
const DEV = [
  { name: 'Ana', email: 'demo@migra.test', password: 'migra-desarrollo' },
  { name: 'Luis', email: 'pareja@migra.test', password: 'migra-desarrollo' },
]

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ensureDevAccounts', () => {
  it('creates the two accounts in the same household, once', async () => {
    const sql = await makeTestDatabase()
    const accounts = new Accounts(sql)
    expect(await ensureDevAccounts(accounts, DEV, hash, 'Europe/Madrid')).toEqual([
      'demo@migra.test',
      'pareja@migra.test',
    ])
    const rows = await sql.query<{ name: string; household_id: string }>(
      'SELECT name, household_id FROM users ORDER BY name',
    )
    expect(rows.map((row) => row.name)).toEqual(['Ana', 'Luis'])
    expect(new Set(rows.map((row) => row.household_id)).size).toBe(1)

    expect(await ensureDevAccounts(accounts, DEV, hash, 'Europe/Madrid')).toEqual([])
    expect(await sql.query('SELECT 1 FROM users')).toHaveLength(2)
  })

  it('puts the partner in the household of the first one when only the partner is missing', async () => {
    const sql = await makeTestDatabase()
    const accounts = new Accounts(sql)
    await ensureDevAccounts(accounts, [DEV[0] as (typeof DEV)[0]], hash, 'UTC')
    expect(await ensureDevAccounts(accounts, DEV, hash, 'UTC')).toEqual(['pareja@migra.test'])
    const households = await sql.query<{ n: number }>(
      'SELECT count(DISTINCT household_id)::int AS n FROM users',
    )
    expect(households[0]?.n).toBe(1)
  })

  it('skips an account that is not valid, and says so', async () => {
    const sql = await makeTestDatabase()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const created = await ensureDevAccounts(
      new Accounts(sql),
      [{ name: 'Ana', email: 'no-es-un-correo', password: 'migra-desarrollo' }],
      hash,
      'UTC',
    )
    expect(created).toEqual([])
    expect(warn).toHaveBeenCalledOnce()
  })
})
