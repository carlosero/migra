// What the list shows, worked out from the tasks: pure, so it is tested alone.

import { type DateGroup, dateGroup } from '../../shared/dates'
import { labelKey, uniqueLabels } from '../../shared/labels'
import { matchesQuery, queryMatcher } from '../../shared/match'
import { compareByDate, sortTasks } from '../../shared/order'
import type { Task } from '../../shared/task'
import { TOPICS, type TopicId } from '../../shared/topics'

export interface TopicSection {
  topic: TopicId
  label: string
  /** What is pending, in the order of the list. */
  pending: Task[]
  /** What is done, the most recent first. */
  done: Task[]
}

/** The list by topic, in their order; a topic with nothing (pending or done) is not shown. */
export function byTopic(tasks: readonly Task[]): TopicSection[] {
  const sorted = sortTasks(tasks)
  return TOPICS.flatMap(({ id, label }) => {
    const mine = sorted.filter((task) => task.topic === id)
    if (mine.length === 0) return []
    const pending = mine.filter((task) => task.doneAt === null)
    return [{ topic: id, label, pending, done: mine.slice(pending.length) }]
  })
}

export interface DateSection {
  group: DateGroup
  label: string
  /** Pending only: by date; on the same day, important first, then by number. */
  tasks: Task[]
}

const DATE_GROUPS: readonly (readonly [DateGroup, string])[] = [
  ['overdue', 'Atrasados'],
  ['today', 'Hoy'],
  ['week', 'Esta semana'],
  ['later', 'Más adelante'],
  ['none', 'Sin fecha'],
]

/** «Por fecha»: what is pending, by when it is due; a group with nothing is not shown. */
export function byDate(tasks: readonly Task[], today: string): DateSection[] {
  const pending = tasks.filter((task) => task.doneAt === null).sort(compareByDate)
  return DATE_GROUPS.flatMap(([group, label]) => {
    const mine = pending.filter((task) => dateGroup(task.dueDate, today) === group)
    return mine.length > 0 ? [{ group, label, tasks: mine }] : []
  })
}

// The search is the same for the app and for Claude.
export { matchesQuery }

/** What the search and a chosen label leave on the list. */
export interface ListFilter {
  /** As written in «Buscar». */
  query: string
  /** The labelKey of the label chosen, or null. */
  label: string | null
}

export const NO_FILTER: ListFilter = { query: '', label: null }

export function isFiltering(filter: ListFilter): boolean {
  return filter.label !== null || filter.query.trim() !== ''
}

/** The tasks that have the label chosen and match the search. */
export function filterTasks(tasks: readonly Task[], filter: ListFilter): Task[] {
  if (!isFiltering(filter)) return [...tasks]
  const matches = queryMatcher(filter.query)
  return tasks.filter(
    (task) =>
      (filter.label === null || task.labels.some((label) => labelKey(label) === filter.label)) &&
      matches(task),
  )
}

/** The household's labels (on its tasks, done ones too): each once, as it was written first. */
export function householdLabels(tasks: readonly Task[]): string[] {
  const oldestFirst = [...tasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  return uniqueLabels(oldestFirst.flatMap((task) => task.labels))
}

/** While typing a label: the household's that start the same way and the task does not have. */
export function suggestLabels(
  all: readonly string[],
  typed: string,
  chosen: readonly string[],
  max = 6,
): string[] {
  const key = labelKey(typed.replace(/^#+/, ''))
  const have = new Set(chosen.map(labelKey))
  return all
    .filter((label) => !have.has(labelKey(label)) && labelKey(label).startsWith(key))
    .slice(0, max)
}
