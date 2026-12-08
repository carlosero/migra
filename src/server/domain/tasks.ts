import { randomUUID } from 'node:crypto'
import {
  cleanLabels,
  cleanLabelsWith,
  labelForms,
  labelKey,
  uniqueLabels,
} from '../../shared/labels'
import { findTasks, type Unresolved } from '../../shared/match'
import {
  type AddResult,
  type AddTasksResponse,
  MAX_TASKS_PER_HOUSEHOLD,
  type NewTask,
  NOTES_MAX_LENGTH,
  type RevisionResponse,
  type Task,
  type TaskPatch,
  type TaskResponse,
} from '../../shared/task'
import { appendParagraph, charLength, titleKey } from '../../shared/text'
import type { TopicId } from '../../shared/topics'
import { classify } from '../../shared/topics/classify'
import { isUniqueViolation } from '../errors'
import { DAY_MS } from '../maintenance'
import type { Sql } from '../sql'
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

/** Writes the columns that change (and `updated_at`) and gives the task as it is now. */
async function updateColumns(
  tx: Sql,
  householdId: string,
  id: string,
  columns: [column: string, value: unknown][],
  now: string,
): Promise<Task> {
  const all: [string, unknown][] = [...columns, ['updated_at', now]]
  // The column names come from changedColumns, never from the request.
  const assignments = all.map(([column], index) => `${column} = $${index + 3}`)
  return writeTask(
    tx,
    `UPDATE tasks SET ${assignments.join(', ')} WHERE household_id = $1 AND id = $2`,
    [householdId, id, ...all.map(([, value]) => value)],
  )
}

/** Adding would leave the household with more than 2000 tasks: nothing is added. */
class TooManyTasksError extends Error {}

/** Back to pending, a task would share its title with one that is pending: nothing changes. */
class TitleTakenError extends Error {
  constructor(
    readonly task: Task,
    readonly pending: Task,
  ) {
    super('title taken')
  }
}

/** A change, and a paragraph to add at the end of the notes (Claude: «anota en la 12…»). */
export interface TaskChange extends TaskPatch {
  appendNotes?: string
}

/** Tasks named by reference that were not all found: nothing changed. */
export interface NotAllFound {
  kind: 'unresolved'
  unresolved: Unresolved[]
}

/** Marking several as done, or back to pending: each one either changed or was so already. */
export interface DoneByRef {
  kind: 'done'
  revision: number
  changed: Task[]
  unchanged: Task[]
}

/** Back to pending, `task` would share its title with `pending`: nothing changed. */
export interface ReopenTaken {
  kind: 'title_taken'
  task: Task
  pending: Task
}

export interface RemovedByRef {
  kind: 'removed'
  revision: number
  removed: Task[]
}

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
        // Worked out once: per task it would cost as much as all of them.
        const known = labelForms(await labelsOf(tx, householdId))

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
          const labels = cleanLabelsWith(entry.labels ?? [], known)
          for (const label of labels) {
            const key = labelKey(label)
            if (!known.has(key)) known.set(key, label)
          }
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
   * Done by the caller; back to pending clears who and when. `appendNotes`
   * adds a paragraph at the end of the notes (after `notes`, if both come).
   * A patch that changes nothing keeps the revision. Null if the task is not
   * in the household (or is deleted); `title_taken` if it would be pending
   * with the title of another pending task; `notes_too_long` if the notes
   * would pass 4000 characters.
   */
  async update(
    householdId: string,
    userId: string,
    id: string,
    patch: TaskChange,
  ): Promise<TaskResponse | 'title_taken' | 'notes_too_long' | null> {
    try {
      const result = await this.change(
        householdId,
        async (tx): Promise<Change<Task | 'notes_too_long' | null>> => {
          const found = await findTask(tx, householdId, id)
          if (!found || found.deleted) return { changed: false, value: null }
          const { appendNotes, ...fields } = patch
          if (appendNotes !== undefined) {
            fields.notes = appendParagraph(fields.notes ?? found.task.notes, appendNotes)
            if (charLength(fields.notes) > NOTES_MAX_LENGTH) {
              return { changed: false, value: 'notes_too_long' }
            }
          }
          const now = this.timestamp()
          const labels =
            fields.labels && cleanLabels(fields.labels, await labelsOf(tx, householdId))
          const columns = changedColumns(found.task, { ...fields, labels }, userId, now)
          if (columns.length === 0) return { changed: false, value: found.task }
          return { changed: true, value: await updateColumns(tx, householdId, id, columns, now) }
        },
      )
      if (!result?.value) return null
      if (result.value === 'notes_too_long') return 'notes_too_long'
      return { revision: result.revision, task: result.value }
    } catch (error) {
      if (isUniqueViolation(error, PENDING_TITLE_INDEX)) return 'title_taken'
      throw error
    }
  }

  /**
   * Marks as done (or back to pending) the tasks named by number or title, as
   * one change: all of them have to be found, or nothing changes. Among
   * several with the same name, the one that can change is chosen. Null if
   * the household is gone.
   */
  async completeByRef(
    householdId: string,
    userId: string,
    refs: readonly string[],
    done: boolean,
  ): Promise<DoneByRef | NotAllFound | ReopenTaken | null> {
    try {
      const result = await this.change(
        householdId,
        async (tx): Promise<Change<Omit<DoneByRef, 'revision'> | NotAllFound>> => {
          const all = await tasksOf(tx, householdId)
          const { found, unresolved } = findTasks(
            all,
            refs,
            (task) => (task.doneAt === null) === done,
          )
          if (unresolved.length > 0) {
            return { changed: false, value: { kind: 'unresolved', unresolved } }
          }
          const now = this.timestamp()
          const changed: Task[] = []
          const unchanged: Task[] = []
          for (const task of found) {
            const columns = changedColumns(task, { done }, userId, now)
            if (columns.length === 0) {
              unchanged.push(task)
              continue
            }
            if (!done) {
              const pending = await findPending(tx, householdId, titleKey(task.title))
              if (pending) throw new TitleTakenError(task, pending)
            }
            changed.push(await updateColumns(tx, householdId, task.id, columns, now))
          }
          return { changed: changed.length > 0, value: { kind: 'done', changed, unchanged } }
        },
      )
      if (!result) return null
      if (result.value.kind === 'unresolved') return result.value
      return { ...result.value, revision: result.revision }
    } catch (error) {
      if (error instanceof TitleTakenError) {
        return { kind: 'title_taken', task: error.task, pending: error.pending }
      }
      throw error
    }
  }

  /**
   * Deletes (softly, as «Borrar» in the app) the tasks named by number or
   * title, as one change: all of them have to be found, or nothing changes.
   * A name that fits several is ambiguous, even if only one is pending: what
   * is deleted from here cannot be undone in the app. Null if the household
   * is gone.
   */
  async removeByRef(
    householdId: string,
    refs: readonly string[],
  ): Promise<RemovedByRef | NotAllFound | null> {
    const result = await this.change(
      householdId,
      async (tx): Promise<Change<Omit<RemovedByRef, 'revision'> | NotAllFound>> => {
        const all = await tasksOf(tx, householdId)
        const { found, unresolved } = findTasks(all, refs)
        if (unresolved.length > 0) {
          return { changed: false, value: { kind: 'unresolved', unresolved } }
        }
        await tx.query(
          `UPDATE tasks SET deleted_at = $3
            WHERE household_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL`,
          [householdId, found.map((task) => task.id), this.timestamp()],
        )
        return { changed: found.length > 0, value: { kind: 'removed', removed: found } }
      },
    )
    if (!result) return null
    if (result.value.kind === 'unresolved') return result.value
    return { ...result.value, revision: result.revision }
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
