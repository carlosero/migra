// The order of the list: what matters most comes first.
import type { Task } from './task'

/** Pending before done; then by number, and those without one yet last, as they came. */
function byNumber(a: Task, b: Task): number {
  if (a.number !== b.number) {
    if (a.number === null) return 1
    if (b.number === null) return -1
    return a.number - b.number
  }
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0
}

/**
 * Pending: important first; then those with a date, the nearest first; then by
 * number. Done: the most recently done first.
 */
export function compareTasks(a: Task, b: Task): number {
  const aDone = a.doneAt !== null
  const bDone = b.doneAt !== null
  if (aDone !== bDone) return aDone ? 1 : -1
  if (a.doneAt !== null && b.doneAt !== null) {
    if (a.doneAt !== b.doneAt) return a.doneAt > b.doneAt ? -1 : 1
    return byNumber(a, b)
  }
  if (a.important !== b.important) return a.important ? -1 : 1
  if (a.dueDate !== b.dueDate) {
    if (a.dueDate === null) return 1
    if (b.dueDate === null) return -1
    return a.dueDate < b.dueDate ? -1 : 1
  }
  return byNumber(a, b)
}

/** A sorted copy. */
export function sortTasks(tasks: readonly Task[]): Task[] {
  return [...tasks].sort(compareTasks)
}

/**
 * «Por fecha», within a group (all pending): the nearest date first, those
 * without one last; on the same day, important first; then by number.
 */
export function compareByDate(a: Task, b: Task): number {
  if (a.dueDate !== b.dueDate) {
    if (a.dueDate === null) return 1
    if (b.dueDate === null) return -1
    return a.dueDate < b.dueDate ? -1 : 1
  }
  if (a.important !== b.important) return a.important ? -1 : 1
  return byNumber(a, b)
}
