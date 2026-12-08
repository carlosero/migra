// How the names that come from outside the app (Claude, through the MCP) are
// matched with the household: a task by its number or its title, a topic by
// its id or its name.

import { labelKey } from './labels'
import type { Task } from './task'
import { plainText, titleKey } from './text'
import { TOPICS, type TopicId } from './topics'

/** What a name points to among the tasks. */
export type TaskMatch =
  | { kind: 'found'; task: Task }
  | { kind: 'ambiguous'; candidates: Task[] }
  | { kind: 'not_found' }

/** «12» or «#12»: a number, and nothing else. */
const TASK_NUMBER = /^#?\s*(\d{1,9})$/

/** One of several, or the ones `prefer` keeps; still several, none is chosen. */
function choose(matches: Task[], prefer?: (task: Task) => boolean): TaskMatch {
  const [only] = matches
  if (!only) return { kind: 'not_found' }
  if (matches.length === 1) return { kind: 'found', task: only }
  const preferred = prefer ? matches.filter(prefer) : []
  const [first] = preferred
  if (first && preferred.length === 1) return { kind: 'found', task: first }
  return { kind: 'ambiguous', candidates: preferred.length > 1 ? preferred : matches }
}

/** A task with the key and the words of its title. */
interface Titled {
  task: Task
  key: string
  words: ReadonlySet<string>
}

/**
 * The references among some tasks. The keys of the titles are worked out once,
 * the first time a title is needed, and not again for each reference: with
 * 2000 tasks and 50 references, that is the difference between milliseconds
 * and seconds inside the household's lock.
 */
function matcher(tasks: readonly Task[]) {
  let titled: Titled[] | undefined
  const titles = (): Titled[] => {
    titled ??= tasks.map((task) => {
      const key = titleKey(task.title)
      return { task, key, words: new Set(key.split(' ')) }
    })
    return titled
  }
  return (ref: string, prefer?: (task: Task) => boolean): TaskMatch => {
    const text = ref.trim()
    const number = TASK_NUMBER.exec(text)
    if (number) {
      const task = tasks.find((candidate) => candidate.number === Number(number[1]))
      return task ? { kind: 'found', task } : { kind: 'not_found' }
    }
    const key = titleKey(text)
    if (!key) return { kind: 'not_found' }
    const same = titles().filter((one) => one.key === key)
    if (same.length > 0)
      return choose(
        same.map((one) => one.task),
        prefer,
      )
    const words = key.split(' ')
    const containing = titles().filter((one) => words.every((word) => one.words.has(word)))
    return choose(
      containing.map((one) => one.task),
      prefer,
    )
  }
}

/**
 * The task a reference means. `12` or `#12` is the number. Otherwise the same
 * title (by `titleKey`: capitals, accents and signs aside); if none, the ones
 * that have every word of it, in any order. Among several, the ones `prefer`
 * keeps (the pending ones when marking as done); one is that one, several are
 * ambiguous and come back as candidates.
 */
export function findTask(
  tasks: readonly Task[],
  ref: string,
  prefer?: (task: Task) => boolean,
): TaskMatch {
  return matcher(tasks)(ref, prefer)
}

/** A reference that did not point to exactly one task. */
export interface Unresolved {
  ref: string
  match: Exclude<TaskMatch, { kind: 'found' }>
}

/**
 * Several references at once («12», «los pasajes»), for a change that is all
 * or nothing: the tasks found (each once, in the order named) and the
 * references that found none or several.
 */
export function findTasks(
  tasks: readonly Task[],
  refs: readonly string[],
  prefer?: (task: Task) => boolean,
): { found: Task[]; unresolved: Unresolved[] } {
  const find = matcher(tasks)
  const found = new Map<string, Task>()
  const unresolved: Unresolved[] = []
  for (const ref of refs) {
    const match = find(ref, prefer)
    if (match.kind === 'found') found.set(match.task.id, match.task)
    else unresolved.push({ ref: ref.trim(), match })
  }
  return { found: [...found.values()], unresolved }
}

/** «mascotas» → «mascota», «legales» → «legal»: enough for the names of the topics. */
function singular(word: string): string {
  if (word.length > 4 && /[lrndz]es$/.test(word)) return word.slice(0, -2)
  if (word.length > 3 && word.endsWith('s')) return word.slice(0, -1)
  return word
}

const singularKey = (text: string) => plainText(text).split(' ').map(singular).join(' ')

const TOPIC_KEYS = TOPICS.map((topic) => ({
  id: topic.id,
  keys: [singularKey(topic.id), singularKey(topic.label)],
}))

/** A topic by its id or its name, whatever the capitals, accents or plural («mascota», «Envios», `pets`). */
export function findTopic(text: string): TopicId | null {
  const key = singularKey(text)
  if (!key) return null
  return TOPIC_KEYS.find((topic) => topic.keys.includes(key))?.id ?? null
}

/**
 * The search of the app and of list_tasks, read once for all the tasks:
 * whether a task is what was searched, without capitals, accents or signs.
 * «#12» is its number; «#urg», a label that starts so; anything else, every
 * word in its title, notes or labels («12» also finds #12).
 */
export function queryMatcher(query: string): (task: Task) => boolean {
  const text = query.trim()
  const number = /^#(\d+)$/.exec(text)
  if (number) {
    const wanted = Number(number[1])
    return (task) => task.number === wanted
  }
  if (text.startsWith('#')) {
    const key = labelKey(text.replace(/^#+/, ''))
    if (key === '') return () => true
    return (task) => task.labels.some((label) => labelKey(label).startsWith(key))
  }
  const words = plainText(text).split(' ').filter(Boolean)
  if (words.length === 0) return () => true
  const bare = /^\d+$/.test(text) ? Number(text) : null
  return (task) => {
    if (bare !== null && task.number === bare) return true
    const haystack = plainText([task.title, task.notes, ...task.labels].join(' '))
    return words.every((word) => haystack.includes(word))
  }
}

/** Whether one task is what was searched (see queryMatcher). */
export function matchesQuery(task: Task, query: string): boolean {
  return queryMatcher(query)(task)
}
