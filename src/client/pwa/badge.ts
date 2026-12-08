import { todayIn } from '../../shared/dates'
import type { Task } from '../../shared/task'
import { type TasksState, useTasks } from '../tasks/store'

type BadgeNavigator = Partial<Pick<Navigator, 'setAppBadge' | 'clearAppBadge'>>
type TasksStore = Pick<typeof useTasks, 'getState' | 'subscribe'>
type BadgeDocument = Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>

/** What the icon counts: the pending tasks that are overdue or due today. */
export function dueCount(tasks: readonly Task[], today: string): number {
  let count = 0
  for (const task of tasks) {
    if (task.doneAt === null && task.dueDate !== null && task.dueDate <= today) count++
  }
  return count
}

/**
 * The icon of the installed app shows a number, where the browser allows it
 * (Badging API). Elsewhere, nothing happens.
 */
export function showBadge(count: number, nav: BadgeNavigator = navigator): void {
  if (!nav.setAppBadge || !nav.clearAppBadge) return
  const done = count > 0 ? nav.setAppBadge(count) : nav.clearAppBadge()
  // Not installed, or not allowed: the badge is only a nicety.
  done.catch(() => {})
}

export interface WatchBadgeOptions {
  nav?: BadgeNavigator
  doc?: BadgeDocument
  now?: () => number
}

/**
 * Keeps the badge in step with the household: what is overdue or due today
 * (in the household's time zone) once it is loaded, again on coming back to
 * the app (the day may have changed meanwhile), and nothing after leaving the
 * account.
 */
export function watchBadge(
  store: TasksStore = useTasks,
  { nav, doc = document, now = Date.now }: WatchBadgeOptions = {},
): () => void {
  let shown: number | null = null
  const follow = (state: TasksState) => {
    let count: number
    if (state.status === 'ready' && state.base) {
      count = dueCount(state.tasks, todayIn(state.base.household.timezone, now()))
    } else if (state.status === 'idle' && shown !== null) {
      count = 0
    } else {
      return
    }
    if (count === shown) return
    shown = count
    showBadge(count, nav)
  }
  const onVisible = () => {
    if (doc.visibilityState === 'visible') follow(store.getState())
  }
  follow(store.getState())
  const unsubscribe = store.subscribe(follow)
  doc.addEventListener('visibilitychange', onVisible)
  return () => {
    unsubscribe()
    doc.removeEventListener('visibilitychange', onVisible)
  }
}
