import { randomUUID } from 'node:crypto'
import { cleanLabels, uniqueLabels } from '../../shared/labels'
import {
  type AddResult,
  type AddTasksResponse,
  MAX_TASKS_PER_HOUSEHOLD,
  type NewTask,
  type RevisionResponse,
  type Task,
  type TaskPatch,
  type TaskResponse,
} from '../../shared/task'
import { titleKey } from '../../shared/text'
import type { TopicId } from '../../shared/topics'
import { classify } from '../../shared/topics/classify'
import { DAY_MS } from '../maintenance'
import type { Sql } from '../sql'
import { isUniqueViolation } from './accounts'
import { bumpRevision } from './households'

/** How long a deleted task can still come back with «Deshacer». */
export const DELETED_TASK_TTL_MS = 7 * DAY_MS

/** The unique index that keeps each title pending only once per household. */
const PENDING_TITLE_INDEX = 'tasks_pending_title'

interface TaskRow {
  id: string
  number: number
  title: string
  topic: TopicId
  notes: string
  /** 'YYYY-MM-DD', read as text. */
  due_date: string | null
  important: boolean
  labels: string[]
  done_at: Date | string | null
  /** The name of who did it; null if that account no longer exists. */
  done_by: string | null
  /** The name of who wrote it down; null if that account no longer exists. */
  created_by: string | null
  created_at: Date | string
  updated_at: Date | string
}

// A task as the API shows it, read from `t`: the table, or the rows a write returns.
const COLUMNS = `t.id, t.number, t.title, t.topic, t.notes, t.due_date::text AS due_date,
  t.important, t.labels, t.done_at, doer.name AS done_by, creator.name AS created_by,
  t.created_at, t.updated_at`
const PEOPLE = `LEFT JOIN users creator ON creator.id = t.created_by
  LEFT JOIN users doer ON doer.id = t.done_by`

function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString()
}

function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    topic: row.topic,
    notes: row.notes,
    dueDate: row.due_date,
    important: row.important,
    labels: row.labels,
    doneAt: row.done_at === null ? null : iso(row.done_at),
    doneBy: row.done_by,
    createdBy: row.created_by,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }
}

/** The tasks of a household that are not deleted, by number, inside the caller's transaction. */
export async function tasksOf(tx: Sql, householdId: string): Promise<Task[]> {
  const rows = await tx.query<TaskRow>(
    `SELECT ${COLUMNS} FROM tasks t ${PEOPLE}
      WHERE t.household_id = $1 AND t.deleted_at IS NULL
      ORDER BY t.number`,
    [householdId],
  )
  return rows.map(toTask)
}

/** A task of the household, deleted or not. */
async function findTask(
  tx: Sql,
  householdId: string,
  id: string,
): Promise<{ task: Task; deleted: boolean } | null> {
  const [row] = await tx.query<TaskRow & { deleted: boolean }>(
    `SELECT ${COLUMNS}, t.deleted_at IS NOT NULL AS deleted FROM tasks t ${PEOPLE}
      WHERE t.household_id = $1 AND t.id = $2`,
    [householdId, id],
  )
  return row ? { task: toTask(row), deleted: row.deleted } : null
}

/** The pending task of the household with this title key, if there is one. */
async function findPending(tx: Sql, householdId: string, key: string): Promise<Task | null> {
  const [row] = await tx.query<TaskRow>(
    `SELECT ${COLUMNS} FROM tasks t ${PEOPLE}
      WHERE t.household_id = $1 AND t.title_key = $2
        AND t.done_at IS NULL AND t.deleted_at IS NULL`,
    [householdId, key],
  )
  return row ? toTask(row) : null
}

/** Whether any household has a task with this id. It says nothing else about it. */
async function idTaken(tx: Sql, id: string): Promise<boolean> {
  const rows = await tx.query('SELECT 1 FROM tasks WHERE id = $1', [id])
  return rows.length > 0
}

/** Runs an INSERT or UPDATE of one task and gives the task it wrote, as the API shows it. */
async function writeTask(tx: Sql, statement: string, params: readonly unknown[]): Promise<Task> {
  const [row] = await tx.query<TaskRow>(
    `WITH t AS (${statement} RETURNING *) SELECT ${COLUMNS} FROM t ${PEOPLE}`,
    params,
  )
  if (!row) throw new Error('The write returned no task')
  return toTask(row)
}

/** Where a new task goes: the topic it brings (Claude says it) or the one its title suggests. */
function topicFor(entry: NewTask): TopicId {
  return entry.topic ?? classify(entry.title)
}

/**
 * The household's labels, each once and as it was written first: those of its
 * tasks, pending or done (a deleted task's do not count).
 */
async function labelsOf(tx: Sql, householdId: string): Promise<string[]> {
  const rows = await tx.query<{ labels: string[] }>(
    `SELECT labels FROM tasks
      WHERE household_id = $1 AND deleted_at IS NULL AND cardinality(labels) > 0
      ORDER BY created_at, number`,
    [householdId],
  )
  return uniqueLabels(rows.flatMap((row) => row.labels))
}

function sameLabels(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((label, index) => label === b[index])
}

/**
 * The columns a patch really changes, with their new values: only the fields
 * that come and are different. Marking as done records when and who, unless
 * it was done already; back to pending clears both.
 */
function changedColumns(
  task: Task,
  patch: TaskPatch,
  userId: string,
  now: string,
): [column: string, value: unknown][] {
  const columns: [string, unknown][] = []
  if (patch.title !== undefined && patch.title !== task.title) {
    columns.push(['title', patch.title], ['title_key', titleKey(patch.title)])
  }
  if (patch.topic !== undefined && patch.topic !== task.topic) columns.push(['topic', patch.topic])
  if (patch.notes !== undefined && patch.notes !== task.notes) columns.push(['notes', patch.notes])
  if (patch.dueDate !== undefined && patch.dueDate !== task.dueDate) {
    columns.push(['due_date', patch.dueDate])
  }
  if (patch.important !== undefined && patch.important !== task.important) {
    columns.push(['important', patch.important])
  }
  if (patch.labels !== undefined && !sameLabels(patch.labels, task.labels)) {
    columns.push(['labels', patch.labels])
  }
  if (patch.done === true && task.doneAt === null) {
    columns.push(['done_at', now], ['done_by', userId])
  }
  if (patch.done === false && task.doneAt !== null) {
    columns.push(['done_at', null], ['done_by', null])
  }
  return columns
}

/** Adding would leave the household with more than 2000 tasks: nothing is added. */
class TooManyTasksError extends Error {}

/** What a change did: `changed` raises the revision of the household. */
interface Change<T> {
  changed: boolean
  value: T
}

/** The row of the household, locked for the change. */
interface LockedHousehold {
  revision: number
  nextNumber: number
}

/**
 * The tasks of each household, for the API and the MCP alike. Every change
 * locks the household's row first (`FOR UPDATE`), so the changes of a
 * household happen one after another and never share a number or a revision,
 * and raises its revision once when it really changed something.
 */
export class Tasks {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = Date.now,
  ) {}

  private timestamp(): string {
    return new Date(this.now()).toISOString()
  }

  /**
   * Runs `fn` in one transaction with the household locked, and raises its
   * revision if `fn` changed something. Null if the household no longer exists.
   */
  private change<T>(
    householdId: string,
    fn: (tx: Sql, household: LockedHousehold) => Promise<Change<T>>,
  ): Promise<{ revision: number; value: T } | null> {
    return this.sql.transaction(async (tx) => {
      const [row] = await tx.query<{ revision: string; next_number: number }>(
        'SELECT revision, next_number FROM households WHERE id = $1 FOR UPDATE',
        [householdId],
      )
      if (!row) return null
      const current = Number(row.revision)
      const { changed, value } = await fn(tx, { revision: current, nextNumber: row.next_number })
      const revision = changed ? await bumpRevision(tx, householdId) : current
      return { revision, value }
    })
  }

  /**
   * Adds the entries in order, as one change. An id that is already a task of
   * the household (deleted or not) is a harmless retry, and a title that is
   * already pending is a duplicate: both answer `unchanged` with the task that
   * was there. An id of another household is never revealed or touched: the
   * task gets a new one. Each new task takes the household's next number,
   * which only grows. All or nothing: if the household would pass 2000 tasks
   * (counting the done ones), none is added. Null if the household is gone.
   */
  async add(
    householdId: string,
    userId: string,
    entries: readonly NewTask[],
  ): Promise<AddTasksResponse | 'too_many_tasks' | null> {
    try {
      const result = await this.change(householdId, async (tx, household) => {
        const [stats] = await tx.query<{ count: number }>(
          'SELECT count(*)::int AS count FROM tasks WHERE household_id = $1 AND deleted_at IS NULL',
          [householdId],
        )
        let count = stats?.count ?? 0
        let number = household.nextNumber
        const now = this.timestamp()
        const results: AddResult[] = []
        // «aca» and «ACÁ» take the form the household already uses.
        let known = await labelsOf(tx, householdId)

        for (const entry of entries) {
          let id = entry.id
          if (id !== undefined) {
            const retried = await findTask(tx, householdId, id)
            if (retried) {
              results.push({ task: retried.task, outcome: 'unchanged' })
              continue
            }
            if (await idTaken(tx, id)) id = undefined
          }

          const key = titleKey(entry.title)
          const pending = await findPending(tx, householdId, key)
          if (pending) {
            results.push({ task: pending, outcome: 'unchanged' })
            continue
          }

          if (count >= MAX_TASKS_PER_HOUSEHOLD) throw new TooManyTasksError()
          const labels = cleanLabels(entry.labels ?? [], known)
          known = uniqueLabels([...known, ...labels])
          const task = await writeTask(
            tx,
            `INSERT INTO tasks (id, household_id, number, title, title_key, topic, notes, due_date,
                                important, labels, created_by, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)`,
            [
              id ?? randomUUID(),
              householdId,
              number,
              entry.title,
              key,
              topicFor(entry),
              entry.notes ?? '',
              entry.dueDate ?? null,
              entry.important ?? false,
              labels,
              userId,
              now,
            ],
          )
          results.push({ task, outcome: 'added' })
          number++
          count++
        }

        const added = number > household.nextNumber
        if (added) {
          await tx.query('UPDATE households SET next_number = $2 WHERE id = $1', [
            householdId,
            number,
          ])
        }
        return { changed: added, value: results }
      })
      return result && { revision: result.revision, results: result.value }
    } catch (error) {
      if (error instanceof TooManyTasksError) return 'too_many_tasks'
      throw error
    }
  }

  /**
   * Changes only the fields that come, so the last change of each field wins.
   * Done by the caller; back to pending clears who and when. A patch that
   * changes nothing keeps the revision. Null if the task is not in the
   * household (or is deleted); `title_taken` if it would be pending with the
   * title of another pending task.
   */
  async update(
    householdId: string,
    userId: string,
    id: string,
    patch: TaskPatch,
  ): Promise<TaskResponse | 'title_taken' | null> {
    try {
      const result = await this.change(householdId, async (tx): Promise<Change<Task | null>> => {
        const found = await findTask(tx, householdId, id)
        if (!found || found.deleted) return { changed: false, value: null }
        const now = this.timestamp()
        const labels = patch.labels && cleanLabels(patch.labels, await labelsOf(tx, householdId))
        const columns = changedColumns(found.task, { ...patch, labels }, userId, now)
        if (columns.length === 0) return { changed: false, value: found.task }
        columns.push(['updated_at', now])
        // The column names come from changedColumns, never from the request.
        const assignments = columns.map(([column], index) => `${column} = $${index + 3}`)
        const task = await writeTask(
          tx,
          `UPDATE tasks SET ${assignments.join(', ')} WHERE household_id = $1 AND id = $2`,
          [householdId, id, ...columns.map(([, value]) => value)],
        )
        return { changed: true, value: task }
      })
      return result?.value ? { revision: result.revision, task: result.value } : null
    } catch (error) {
      if (isUniqueViolation(error, PENDING_TITLE_INDEX)) return 'title_taken'
      throw error
    }
  }

  /**
   * Deletes softly: the task leaves the household's list, and «Deshacer» can
   * bring it back for 7 days. Deleting what is not there changes nothing and
   * answers the current revision. Null if the household is gone.
   */
  async remove(householdId: string, id: string): Promise<RevisionResponse | null> {
    const result = await this.change(householdId, async (tx) => {
      const rows = await tx.query(
        `UPDATE tasks SET deleted_at = $3
          WHERE household_id = $1 AND id = $2 AND deleted_at IS NULL
          RETURNING id`,
        [householdId, id, this.timestamp()],
      )
      return { changed: rows.length > 0, value: null }
    })
    return result && { revision: result.revision }
  }

  /**
   * «Deshacer» a delete: the task comes back as it was, with its number, its
   * state and who wrote it down. One that is not deleted comes back as is.
   * Null if it is not in the household (or the cleanup already removed it);
   * `title_taken` if it is pending and its title is pending again.
   */
  async restore(householdId: string, id: string): Promise<TaskResponse | 'title_taken' | null> {
    try {
      const result = await this.change(householdId, async (tx): Promise<Change<Task | null>> => {
        const found = await findTask(tx, householdId, id)
        if (!found) return { changed: false, value: null }
        if (!found.deleted) return { changed: false, value: found.task }
        const task = await writeTask(
          tx,
          'UPDATE tasks SET deleted_at = NULL WHERE household_id = $1 AND id = $2',
          [householdId, id],
        )
        return { changed: true, value: task }
      })
      return result?.value ? { revision: result.revision, task: result.value } : null
    } catch (error) {
      if (isUniqueViolation(error, PENDING_TITLE_INDEX)) return 'title_taken'
      throw error
    }
  }

  /** Removes for good the tasks deleted more than 7 days ago; returns how many. */
  async purgeDeleted(): Promise<number> {
    const rows = await this.sql.query<{ id: string }>(
      'DELETE FROM tasks WHERE deleted_at <= $1 RETURNING id',
      [new Date(this.now() - DELETED_TASK_TTL_MS).toISOString()],
    )
    return rows.length
  }
}
