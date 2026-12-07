import { DAY_MS } from '../maintenance'
import type { Sql } from '../sql'

/** How long a deleted task can still come back with «Deshacer». */
export const DELETED_TASK_TTL_MS = 7 * DAY_MS

/** The tasks of each household. */
export class Tasks {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = Date.now,
  ) {}

  /** Removes for good the tasks deleted more than 7 days ago; returns how many. */
  async purgeDeleted(): Promise<number> {
    const rows = await this.sql.query<{ id: string }>(
      'DELETE FROM tasks WHERE deleted_at <= $1 RETURNING id',
      [new Date(this.now() - DELETED_TASK_TTL_MS).toISOString()],
    )
    return rows.length
  }
}
