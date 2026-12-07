import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { insertHousehold, insertUser, makeTestDatabase, only } from '../test-helpers'
import { Tasks } from './tasks'

const NOW = Date.UTC(2026, 11, 7, 12)

describe('Tasks', () => {
  it('answers null, writing nothing, for a household that no longer exists', async () => {
    const sql = await makeTestDatabase()
    const tasks = new Tasks(sql, () => NOW)
    const gone = randomUUID()
    const user = randomUUID()
    expect(await tasks.add(gone, user, [{ title: 'Sacar el pasaporte' }])).toBeNull()
    expect(await tasks.update(gone, user, randomUUID(), { done: true })).toBeNull()
    expect(await tasks.remove(gone, randomUUID())).toBeNull()
    expect(await tasks.restore(gone, randomUUID())).toBeNull()
    expect(await sql.query('SELECT id FROM tasks')).toEqual([])
  })

  it('numbers the changes that arrive at once one after another, in one revision each', async () => {
    const sql = await makeTestDatabase()
    const household = await insertHousehold(sql)
    const ana = await insertUser(sql, household)
    const tasks = new Tasks(sql, () => NOW)
    const results = await Promise.all([
      tasks.add(household, ana, [{ title: 'Uno' }, { title: 'Dos' }]),
      tasks.add(household, ana, [{ title: 'Tres' }]),
      tasks.add(household, ana, [{ title: 'Cuatro' }]),
    ])
    const numbers = results.flatMap((result) =>
      result && result !== 'too_many_tasks' ? result.results.map((r) => r.task.number) : [],
    )
    expect(numbers).toHaveLength(4)
    expect(new Set(numbers)).toEqual(new Set([1, 2, 3, 4]))
    const row = only(
      await sql.query<{ revision: number; next_number: number }>(
        'SELECT revision::int AS revision, next_number FROM households WHERE id = $1',
        [household],
      ),
    )
    expect(row).toEqual({ revision: 3, next_number: 5 })
  })
})
