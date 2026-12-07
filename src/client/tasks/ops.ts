// The changes the list makes, as data: applied at once to what the screen
// shows (optimistic) and sent to the server in order. Pure, so the same
// change can be applied again over a newer copy of the household.

import type { HouseholdSnapshot } from '../../shared/household'
import { sortTasks } from '../../shared/order'
import type {
  AddOutcome,
  AddTasksResponse,
  NewTaskInput,
  RevisionResponse,
  Task,
  TaskPatch,
  TaskResponse,
} from '../../shared/task'
import { titleKey } from '../../shared/text'
import { DEFAULT_TOPIC, type TopicId } from '../../shared/topics'

/** A task to add, already clean, always with its id. */
export type NewEntry = Omit<NewTaskInput, 'id' | 'title'> & {
  id: string
  title: string
  /**
   * The topic the list expects for it, to show it there at once. Only for the
   * screen: the server decides, so it is not sent (see addInput).
   */
  guess?: TopicId
}

/** `by`: the name of whoever makes the change, shown until the server answers. */
export type TaskOp =
  | { kind: 'add'; at: string; by: string | null; entries: NewEntry[] }
  | { kind: 'patch'; at: string; by: string | null; id: string; patch: TaskPatch }
  | { kind: 'delete'; id: string }
  /** «Deshacer» a delete: the task as it was, to show it back at once. */
  | { kind: 'restore'; task: Task }

export type OpResponse = AddTasksResponse | TaskResponse | RevisionResponse

/** Whether another pending task already has this title. */
export function titleTaken(tasks: readonly Task[], title: string, exceptId?: string): boolean {
  const key = titleKey(title)
  return tasks.some(
    (task) => task.id !== exceptId && task.doneAt === null && titleKey(task.title) === key,
  )
}

/** The same rules as the server: a pending title is never repeated, a known id is a retry. */
function applyAdd(tasks: Task[], op: Extract<TaskOp, { kind: 'add' }>): Task[] {
  const next = [...tasks]
  // Each new one a millisecond after the previous: those without a number keep their order.
  let arrival = Date.parse(op.at)
  for (const entry of op.entries) {
    if (next.some((task) => task.id === entry.id)) continue
    if (titleTaken(next, entry.title)) continue
    next.push({
      id: entry.id,
      number: null,
      title: entry.title,
      topic: entry.topic ?? entry.guess ?? DEFAULT_TOPIC,
      notes: entry.notes ?? '',
      dueDate: entry.dueDate ?? null,
      important: entry.important ?? false,
      labels: entry.labels ?? [],
      doneAt: null,
      doneBy: null,
      createdBy: op.by,
      createdAt: new Date(arrival++).toISOString(),
      updatedAt: op.at,
    })
  }
  return next
}

function applyPatch(tasks: Task[], op: Extract<TaskOp, { kind: 'patch' }>): Task[] {
  const current = tasks.find((task) => task.id === op.id)
  if (!current) return tasks
  const { done, title, topic, notes, dueDate, important, labels } = op.patch
  const changed: Task = {
    ...current,
    title: title ?? current.title,
    topic: topic ?? current.topic,
    notes: notes ?? current.notes,
    dueDate: dueDate === undefined ? current.dueDate : dueDate,
    important: important ?? current.important,
    labels: labels ?? current.labels,
    doneAt: done === undefined ? current.doneAt : done ? (current.doneAt ?? op.at) : null,
    doneBy:
      done === undefined
        ? current.doneBy
        : done
          ? current.doneAt === null
            ? op.by
            : current.doneBy
          : null,
    updatedAt: op.at,
  }
  // Two pending tasks never share a title: the server will refuse it.
  if (changed.doneAt === null && titleTaken(tasks, changed.title, op.id)) return tasks
  return tasks.map((task) => (task.id === op.id ? changed : task))
}

function applyRestore(tasks: Task[], op: Extract<TaskOp, { kind: 'restore' }>): Task[] {
  if (tasks.some((task) => task.id === op.task.id)) return tasks
  if (op.task.doneAt === null && titleTaken(tasks, op.task.title)) return tasks
  return [...tasks, op.task]
}

/** What is sent to the server to add an entry. */
export function addInput({ guess: _guess, ...entry }: NewEntry): NewTaskInput {
  return entry
}

/** Applies one change to the tasks, as the server will. */
export function applyOp(tasks: Task[], op: TaskOp): Task[] {
  switch (op.kind) {
    case 'add':
      return applyAdd(tasks, op)
    case 'patch':
      return applyPatch(tasks, op)
    case 'delete':
      return tasks.filter((task) => task.id !== op.id)
    case 'restore':
      return applyRestore(tasks, op)
  }
}

export function applyOps(tasks: Task[], ops: readonly TaskOp[]): Task[] {
  return ops.reduce(applyOp, tasks)
}

/** The server's answer to a change, folded into the last copy known from it. */
export function applyResponse(
  base: HouseholdSnapshot,
  op: TaskOp,
  response: OpResponse,
): HouseholdSnapshot {
  let tasks = base.tasks
  const upsert = (task: Task) => {
    const index = tasks.findIndex((other) => other.id === task.id)
    tasks = index >= 0 ? tasks.with(index, task) : [...tasks, task]
  }
  switch (op.kind) {
    case 'add':
      for (const result of (response as AddTasksResponse).results) upsert(result.task)
      break
    case 'patch':
    case 'restore':
      upsert((response as TaskResponse).task)
      break
    case 'delete':
      tasks = tasks.filter((task) => task.id !== op.id)
      break
  }
  return { ...base, revision: response.revision, tasks }
}

/**
 * Whether the server's revision after a change is the one expected from that
 * change alone. If not, something else changed the household meanwhile
 * (Claude, someone else) and the copy must be fetched again in full.
 */
export function inStep(base: HouseholdSnapshot, op: TaskOp, response: OpResponse): boolean {
  let changed: boolean
  switch (op.kind) {
    case 'add':
      changed = (response as AddTasksResponse).results.some((r) => r.outcome === 'added')
      break
    case 'patch': {
      const before = base.tasks.find((task) => task.id === op.id)
      const after = (response as TaskResponse).task
      changed = !before || JSON.stringify(before) !== JSON.stringify(after)
      break
    }
    case 'delete':
      changed = base.tasks.some((task) => task.id === op.id)
      break
    case 'restore':
      changed = !base.tasks.some((task) => task.id === op.task.id)
      break
  }
  return response.revision === base.revision + (changed ? 1 : 0)
}

export interface AddFeedback {
  /** The task the entry ended in: the new one, or the one that was already there. */
  id: string
  title: string
  topic: TopicId
  outcome: AddOutcome
}

/** What an «add» did to each entry, to tell the user and highlight the rows. */
export function describeAdd(before: Task[], op: Extract<TaskOp, { kind: 'add' }>): AddFeedback[] {
  const after = applyAdd(before, op)
  const feedback: AddFeedback[] = []
  for (const entry of op.entries) {
    const key = titleKey(entry.title)
    const task =
      after.find((candidate) => candidate.id === entry.id) ??
      after.find((candidate) => candidate.doneAt === null && titleKey(candidate.title) === key)
    if (!task || feedback.some((done) => done.id === task.id)) continue
    const added = !before.some((candidate) => candidate.id === task.id)
    feedback.push({
      id: task.id,
      title: task.title,
      topic: task.topic,
      outcome: added ? 'added' : 'unchanged',
    })
  }
  return feedback
}

export interface TasksView {
  /** What is pending, in the order of the list. */
  pending: Task[]
  /** What is done, the most recent first. */
  done: Task[]
  total: number
}

export function viewTasks(tasks: readonly Task[]): TasksView {
  const sorted = sortTasks(tasks)
  const pending = sorted.filter((task) => task.doneAt === null)
  return { pending, done: sorted.slice(pending.length), total: sorted.length }
}
