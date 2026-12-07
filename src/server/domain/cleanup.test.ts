import { describe, expect, it } from 'vitest'
import { DAY_MS } from '../maintenance'
import {
  insertHousehold,
  insertSession,
  insertTask,
  insertUser,
  makeTestDatabase,
} from '../test-helpers'
import { Accounts } from './accounts'
import { Tasks } from './tasks'

const NOW = Date.UTC(2026, 11, 7, 12)
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString()

describe('the daily cleanup', () => {
  it('deletes the sessions that expired', async () => {
    const sql = await makeTestDatabase()
    const ana = await insertUser(sql, await insertHousehold(sql))
    await insertSession(sql, ana, at(-1000))
    const alive = await insertSession(sql, ana, at(DAY_MS))
    expect(await new Accounts(sql, () => NOW).deleteExpiredSessions()).toBe(1)
    const rows = await sql.query<{ token_hash: string }>('SELECT token_hash FROM sessions')
    expect(rows.map((row) => row.token_hash)).toEqual([alive])
  })

  it('removes for good the tasks deleted more than 7 days ago', async () => {
    const sql = await makeTestDatabase()
    const household = await insertHousehold(sql)
    await insertTask(sql, household, { title: 'Viejo', deletedAt: at(-8 * DAY_MS) })
    const recent = await insertTask(sql, household, {
      title: 'Reciente',
      deletedAt: at(-6 * DAY_MS),
    })
    const kept = await insertTask(sql, household, { title: 'Pendiente' })
    expect(await new Tasks(sql, () => NOW).purgeDeleted()).toBe(1)
    const rows = await sql.query<{ id: string }>('SELECT id FROM tasks ORDER BY number')
    expect(rows.map((row) => row.id)).toEqual([recent, kept])
  })
})
