import { describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { HouseholdSnapshot } from '../../shared/household'
import type { Task } from '../../shared/task'
import type { TasksState } from '../tasks/store'
import { dueCount, showBadge, watchBadge } from './badge'

const T0 = '2026-12-05T12:00:00.000Z'
/** Monday 7 December 2026, 20:00 in UTC: already Tuesday in Tokyo. */
const NOW = Date.parse('2026-12-07T20:00:00.000Z')

function task(id: string, fields: Partial<Task> = {}): Task {
  return {
    id,
    number: null,
    title: id,
    topic: 'other',
    notes: '',
    dueDate: null,
    important: false,
    labels: [],
    doneAt: null,
    doneBy: null,
    createdBy: 'Ana',
    createdAt: T0,
    updatedAt: T0,
    ...fields,
  }
}

function fakeNavigator() {
  return {
    setAppBadge: vi.fn(async (_count?: number) => {}),
    clearAppBadge: vi.fn(async () => {}),
  }
}

/** The page, coming and going. */
function fakeDocument() {
  const target = new EventTarget()
  return Object.assign(target, { visibilityState: 'visible' as DocumentVisibilityState })
}

function base(timezone = 'UTC'): HouseholdSnapshot {
  return {
    revision: 1,
    household: { id: 'hogar-1', name: 'Nuestra mudanza', moveDate: null, context: '', timezone },
    members: [],
    tasks: [],
  } as unknown as HouseholdSnapshot
}

/** A tasks store with only what the badge reads: `status`, `base` and `tasks`. */
function fakeTasks(status: TasksState['status'], tasks: Task[] = [], timezone = 'UTC') {
  return createStore<TasksState>(
    () =>
      ({
        status,
        tasks,
        base: status === 'ready' ? base(timezone) : null,
      }) as unknown as TasksState,
  )
}

describe('what the badge counts', () => {
  it.each([
    ['nothing', [], 0],
    [
      'an overdue one and one for today',
      [task('a', { dueDate: '2026-12-01' }), task('b', { dueDate: '2026-12-07' })],
      2,
    ],
    ['one for tomorrow', [task('a', { dueDate: '2026-12-08' })], 0],
    ['one without a date', [task('a')], 0],
    ['an overdue one already done', [task('a', { dueDate: '2026-12-01', doneAt: T0 })], 0],
  ])('%s', (_, tasks, expected) => {
    expect(dueCount(tasks, '2026-12-07')).toBe(expected)
  })
})

describe('the badge', () => {
  it('shows the number, and clears itself at none', () => {
    const nav = fakeNavigator()
    showBadge(3, nav)
    expect(nav.setAppBadge).toHaveBeenLastCalledWith(3)
    showBadge(0, nav)
    expect(nav.clearAppBadge).toHaveBeenCalledOnce()
  })

  it('does nothing where the browser does not allow it', async () => {
    expect(() => showBadge(3, {})).not.toThrow()
    const refused = {
      setAppBadge: vi.fn(() => Promise.reject(new DOMException('No.', 'NotAllowedError'))),
      clearAppBadge: vi.fn(() => Promise.reject(new DOMException('No.', 'NotAllowedError'))),
    }
    showBadge(3, refused)
    showBadge(0, refused)
    // A refusal is not an error of the app (Vitest fails on unhandled rejections).
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(refused.setAppBadge).toHaveBeenCalledOnce()
  })

  it('follows the household: what is due once loaded, and nothing after leaving', () => {
    const nav = fakeNavigator()
    const store = fakeTasks('loading')
    const stop = watchBadge(store, { nav, doc: fakeDocument(), now: () => NOW })
    expect(nav.setAppBadge).not.toHaveBeenCalled()
    expect(nav.clearAppBadge).not.toHaveBeenCalled()

    const overdue = task('a', { dueDate: '2026-12-01' })
    const today = task('b', { dueDate: '2026-12-07' })
    store.setState({ status: 'ready', base: base(), tasks: [overdue, today, task('c')] })
    expect(nav.setAppBadge).toHaveBeenLastCalledWith(2)
    // The same count is not sent again.
    store.setState({ tasks: [overdue, today, task('d')] })
    expect(nav.setAppBadge).toHaveBeenCalledOnce()
    store.setState({ tasks: [overdue, { ...today, doneAt: T0 }] })
    expect(nav.setAppBadge).toHaveBeenLastCalledWith(1)

    // Out of the account: the household is forgotten, and so is the badge.
    store.setState({ status: 'idle', base: null, tasks: [] })
    expect(nav.clearAppBadge).toHaveBeenCalledOnce()

    stop()
    store.setState({ status: 'ready', base: base(), tasks: [overdue] })
    expect(nav.setAppBadge).toHaveBeenCalledTimes(2)
  })

  it('counts in the household’s time zone', () => {
    const nav = fakeNavigator()
    const tomorrow = task('a', { dueDate: '2026-12-08' })
    watchBadge(fakeTasks('ready', [tomorrow], 'Asia/Tokyo'), {
      nav,
      doc: fakeDocument(),
      now: () => NOW,
    })()
    expect(nav.setAppBadge).toHaveBeenLastCalledWith(1)
  })

  it('counts again on coming back to the app: the day may have changed', () => {
    const nav = fakeNavigator()
    const doc = fakeDocument()
    let now = NOW
    const stop = watchBadge(fakeTasks('ready', [task('a', { dueDate: '2026-12-08' })]), {
      nav,
      doc,
      now: () => now,
    })
    expect(nav.clearAppBadge).toHaveBeenCalledOnce()
    now += 12 * 60 * 60 * 1000
    doc.visibilityState = 'hidden'
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(nav.setAppBadge).not.toHaveBeenCalled()
    doc.visibilityState = 'visible'
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(nav.setAppBadge).toHaveBeenLastCalledWith(1)

    stop()
    now += 2 * 24 * 60 * 60 * 1000
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(nav.setAppBadge).toHaveBeenCalledOnce()
  })

  it('leaves the badge alone until the household has been seen', () => {
    const nav = fakeNavigator()
    watchBadge(fakeTasks('idle'), { nav, doc: fakeDocument() })()
    watchBadge(fakeTasks('error'), { nav, doc: fakeDocument() })()
    expect(nav.setAppBadge).not.toHaveBeenCalled()
    expect(nav.clearAppBadge).not.toHaveBeenCalled()
  })
})
