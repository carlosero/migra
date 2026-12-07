// What the list shows, worked out from the tasks: pure, so it is tested alone.

import { labelKey, uniqueLabels } from '../../shared/labels'
import { sortTasks } from '../../shared/order'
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
