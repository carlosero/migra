import { create } from 'zustand'
import { todayIn } from '../../shared/dates'
import { parseEntry } from '../../shared/entry'
import { type HouseholdSnapshot, householdTag } from '../../shared/household'
import { cleanTitle, MAX_TASKS_PER_REQUEST, type Task, type TaskPatch } from '../../shared/task'
import { titleKey } from '../../shared/text'
import { classify } from '../../shared/topics/classify'
import { ApiError, householdApi, tasksApi } from '../api'
import { browserTimeZone, useSession } from '../session'
import { deviceStorage, type KeyValueStorage } from '../storage'
import { showToast } from '../ui/toast'
import { newTaskId } from './ids'
import {
  type AddFeedback,
  addInput,
  applyOp,
  applyOps,
  applyResponse,
  describeAdd,
  inStep,
  type NewEntry,
  type OpResponse,
  type TaskOp,
  titleTaken,
} from './ops'
import { type Queued, readSaved, saveBase, saveQueue } from './outbox'
import { householdLabels } from './views'

export type TasksStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface TasksState {
  status: TasksStatus
  /** Whose household it is (the account's id). */
  account: string | null
  /** The last copy of the household known from the server. */
  base: HouseholdSnapshot | null
  /** Changes made here and not yet confirmed, in order. */
  queue: Queued[]
  /** What the screen shows: the tasks of `base` with `queue` applied. */
  tasks: Task[]
  /** Failed attempts in a row to reach the server; the changes wait meanwhile. */
  failures: number
  /** The server could not be reached the last time (or the browser lost the connection). */
  offline: boolean
  /** The changes waiting were held back (no connection). */
  backlog: boolean

  /** Opens the household of an account, and catches up with the server. */
  open(account: string | null): void
  load(): Promise<void>
  /** Adds what was typed in «Añadir…», one task per line; says what happened to each. */
  add(text: string): AddFeedback[]
  /** Marks as done, or back to pending; returns the task as it is now. */
  toggle(id: string): Task | null
  update(id: string, patch: TaskPatch): 'ok' | 'title_taken' | 'not_found'
  /** Returns the deleted task, for «Deshacer». */
  remove(id: string): Task | null
  /** Brings back a deleted task as it was («Deshacer»). */
  restore(task: Task): void
  /** Sends what is waiting now, then catches up (the connection or the app is back, «Reintentar»). */
  retry(): void
  /** The browser says the connection is gone. */
  connectionLost(): void
  /** The browser says the connection is back: what waits goes now. */
  connectionBack(): void
  /** The session is back after it ended: carry on. */
  resume(): void
  /** Another account, or none: forget everything in memory (what the device keeps stays). */
  reset(): void
}

export interface TasksDeps {
  household: Pick<typeof householdApi, 'get'>
  tasks: typeof tasksApi
  now: () => number
  newId: () => string
  notify: (text: string) => void
  /** Whether the browser says there is a network (`navigator.onLine`). */
  online: () => boolean
  /** The name of whoever uses the app: shown on what they add or do until the server answers. */
  me: () => string | null
  /** Where each account's household and changes are kept between visits. */
  storage: KeyValueStorage | null
}

/**
 * Waits between attempts while the server cannot be reached, growing up to a
 * minute. Coming back to the app, the connection coming back and a new change
 * try again at once.
 */
export const RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 20_000, 40_000, 60_000] as const
/** A change the server keeps failing on (500) is given up after this many tries. */
const SERVER_ERROR_TRIES = 3

/**
 * The server cannot be reached: no network, or it is down for a moment (the
 * proxy in front of it answers, as while a new version starts).
 */
function unreachable(status: number): boolean {
  return (
    status === 0 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    (status >= 520 && status <= 530)
  )
}

/** The server asks to wait a moment (too many requests, or it took too long). */
function busy(status: number): boolean {
  return status === 408 || status === 429
}

/** The ETag of a copy of the household, to ask only for what changed since. */
function tagOf(base: HouseholdSnapshot | null): string | undefined {
  return base ? householdTag(base.household.id, base.revision) : undefined
}

const initial = {
  status: 'idle' as TasksStatus,
  account: null as string | null,
  base: null as HouseholdSnapshot | null,
  queue: [] as Queued[],
  tasks: [] as Task[],
  failures: 0,
  offline: false,
  backlog: false,
}

export function createTasksStore(deps: Partial<TasksDeps> = {}) {
  const household = deps.household ?? householdApi
  const api = deps.tasks ?? tasksApi
  const now = deps.now ?? Date.now
  const newId = deps.newId ?? newTaskId
  const notify = deps.notify ?? ((text: string) => showToast(text))
  const online =
    deps.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false)
  const me = deps.me ?? (() => useSession.getState().user?.name ?? null)
  const storage = deps.storage === undefined ? deviceStorage() : deps.storage

  let seq = 0
  let sending = false
  // While the household is being loaded nothing is sent: an answer to a
  // change could otherwise arrive before an older copy.
  let loading = false
  let paused = false
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let serverErrors = 0
  // Something else changed the household: the next catch-up fetches it in full.
  let stale = false
  // Goes up on reset: answers that arrive for a previous session are ignored.
  let generation = 0

  const store = create<TasksState>()((set, get) => {
    const at = (offsetMs = 0) => new Date(now() + offsetMs).toISOString()
    const ops = (queue: Queued[]) => queue.map((queued) => queued.op)

    function setBase(base: HouseholdSnapshot) {
      set((state) => {
        // Another household (the account joined one, or was taken out of
        // this one): what waited was for the one before.
        const queue = state.base && state.base.household.id !== base.household.id ? [] : state.queue
        return {
          base,
          queue,
          tasks: applyOps(base.tasks, ops(queue)),
          backlog: state.backlog && queue.length > 0,
        }
      })
    }

    /**
     * The server answered: whatever it was, there is a connection. Unless the
     * browser has said since that it is gone.
     */
    function reached() {
      if (get().offline && online()) set({ offline: false })
    }

    function enqueue(op: TaskOp) {
      set((state) => ({
        queue: [...state.queue, { seq: ++seq, op }],
        tasks: applyOp(state.tasks, op),
      }))
      // Someone is using the list: worth trying now, even if a retry was due later.
      sendNow()
    }

    function sendNow() {
      clearTimeout(retryTimer)
      retryTimer = undefined
      void flush()
    }

    function drop(failed: Queued) {
      set((state) => {
        const queue = state.queue.filter((queued) => queued.seq !== failed.seq)
        return {
          queue,
          tasks: applyOps(state.base?.tasks ?? [], ops(queue)),
          backlog: state.backlog && queue.length > 0,
        }
      })
    }

    function send(op: TaskOp): Promise<OpResponse> {
      switch (op.kind) {
        case 'add':
          return api.add(op.entries.map(addInput))
        case 'patch':
          return api.patch(op.id, op.patch)
        case 'delete':
          return api.remove(op.id)
        case 'restore':
          return api.restore(op.task.id)
      }
    }

    function scheduleRetry() {
      const failures = get().failures + 1
      const delay = RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length) - 1]
      set({ failures })
      clearTimeout(retryTimer)
      retryTimer = setTimeout(() => {
        retryTimer = undefined
        void flush()
      }, delay)
    }

    /** After a failure: true to go on with the next change, false to stop for now. */
    function recover(error: unknown, failed: Queued | undefined): boolean {
      if (!(error instanceof ApiError)) {
        console.error('No se pudo enviar un cambio de la lista:', error)
        if (!failed) return false
        drop(failed)
        notify('Algo salió mal al guardar un cambio.')
        return true
      }
      // The session ended: the dialog asks to log in again, then resume() carries on.
      if (error.status === 401) {
        paused = true
        return false
      }
      if (unreachable(error.status)) set({ offline: true })
      else reached()
      if (unreachable(error.status) || busy(error.status) || error.status >= 500) {
        // Catching up with the server can wait for the next time.
        if (!failed) return false
        // A change the server itself fails on would block the rest forever.
        if (error.status >= 500 && !unreachable(error.status)) {
          if (++serverErrors >= SERVER_ERROR_TRIES) {
            serverErrors = 0
            drop(failed)
            notify('No se pudo guardar un cambio. Vuelve a probar.')
            return true
          }
        }
        set({ backlog: true })
        scheduleRetry()
        return false
      }
      // The server refused the change for good (gone, title taken, too many…):
      // dropping it undoes it on screen.
      if (!failed) return false
      drop(failed)
      if (error.status !== 404) notify(error.message)
      return true
    }

    async function flush(): Promise<void> {
      if (sending || loading || paused || retryTimer !== undefined) return
      if (get().status !== 'ready') return
      sending = true
      const mine = generation
      try {
        while (mine === generation) {
          const next = get().queue[0]
          try {
            if (next) {
              const response = await send(next.op)
              if (mine !== generation) return
              serverErrors = 0
              set((state) => {
                if (!state.base) return {}
                if (!inStep(state.base, next.op, response)) stale = true
                const base = applyResponse(state.base, next.op, response)
                const queue = state.queue.filter((queued) => queued.seq !== next.seq)
                return {
                  base,
                  queue,
                  tasks: applyOps(base.tasks, ops(queue)),
                  failures: 0,
                  offline: !online(),
                  backlog: state.backlog && queue.length > 0,
                }
              })
            } else {
              // Nothing waiting: catch up with changes made elsewhere (Claude, someone else).
              const fresh = await household.get(stale ? undefined : tagOf(get().base))
              if (mine !== generation) return
              reached()
              stale = false
              if (fresh) setBase(fresh)
              if (get().queue.length === 0) return
            }
          } catch (error) {
            if (mine !== generation || !recover(error, next)) return
          }
        }
      } finally {
        if (mine === generation) sending = false
      }
    }

    return {
      ...initial,

      open(account) {
        if (account === get().account) {
          // Back to the list (from «Ajustes»): catch up.
          const { status } = get()
          if (status === 'idle' || status === 'error') void get().load()
          else get().retry()
          return
        }
        get().reset()
        // What this device kept opens at once, also without a network; the
        // server then sends only what changed since.
        const saved = account ? readSaved(storage, account) : null
        if (saved) {
          seq = Math.max(seq, ...saved.queue.map((queued) => queued.seq))
          set({
            account,
            status: saved.base ? 'ready' : 'idle',
            base: saved.base,
            queue: saved.queue,
            tasks: applyOps(saved.base?.tasks ?? [], ops(saved.queue)),
            backlog: saved.queue.length > 0,
          })
        } else {
          set({ account })
        }
        void get().load()
      },

      async load() {
        const mine = generation
        // With a copy on screen already, only what changed since comes.
        const known = get().status === 'ready' ? tagOf(get().base) : undefined
        if (get().status !== 'ready') set({ status: 'loading' })
        loading = true
        try {
          const snapshot = await household.get(known)
          if (mine !== generation) return
          // Changes still waiting go on top of the newer copy: on the same
          // task the last change of each field wins, as on the server.
          if (snapshot) setBase(snapshot)
          stale = false
          set({ status: 'ready', offline: !online() })
        } catch (error) {
          if (mine !== generation) return
          if (error instanceof ApiError) {
            if (error.status === 401) paused = true
            else if (unreachable(error.status)) set({ offline: true })
          }
          if (get().status !== 'ready') set({ status: 'error' })
        } finally {
          if (mine === generation) loading = false
        }
        // What waits goes now (or starts waiting for its next try).
        if (get().status === 'ready' && get().queue.length > 0) void flush()
      },

      add(text) {
        // «Hoy» is the household's, so «mañana» is the same day for everyone in it.
        const timeZone = get().base?.household.timezone ?? browserTimeZone() ?? 'UTC'
        const today = todayIn(timeZone, now())
        const entries: NewEntry[] = parseEntry(text, today, householdLabels(get().tasks)).map(
          (entry) => ({
            id: newId(),
            title: entry.title,
            ...(entry.labels.length > 0 ? { labels: entry.labels } : {}),
            ...(entry.dueDate ? { dueDate: entry.dueDate } : {}),
            // Shown at once in the topic the server will most likely choose.
            guess: classify(entry.title),
          }),
        )
        const feedback: AddFeedback[] = []
        for (let start = 0; start < entries.length; start += MAX_TASKS_PER_REQUEST) {
          // Each request starts its own milliseconds, so the order of arrival holds.
          const op: TaskOp = {
            kind: 'add',
            at: at(start),
            by: me(),
            entries: entries.slice(start, start + MAX_TASKS_PER_REQUEST),
          }
          feedback.push(...describeAdd(get().tasks, op))
          enqueue(op)
        }
        return feedback
      },

      toggle(id) {
        const task = get().tasks.find((candidate) => candidate.id === id)
        if (!task) return null
        const done = task.doneAt === null
        // Back to pending onto a title already pending: the server would refuse it.
        if (!done && titleTaken(get().tasks, task.title, id)) {
          notify('Ya hay un pendiente igual.')
          return task
        }
        enqueue({ kind: 'patch', at: at(), by: me(), id, patch: { done } })
        return get().tasks.find((candidate) => candidate.id === id) ?? null
      },

      update(id, patch) {
        const task = get().tasks.find((candidate) => candidate.id === id)
        if (!task) return 'not_found'
        // Only what really changes is sent: the last change of each field wins.
        const changes: TaskPatch = {}
        if (patch.title !== undefined) {
          const title = cleanTitle(patch.title)
          if (titleKey(title) && title !== task.title) changes.title = title
        }
        if (patch.notes !== undefined) {
          const notes = patch.notes.replace(/\r\n?/g, '\n').trim()
          if (notes !== task.notes) changes.notes = notes
        }
        if (patch.topic !== undefined && patch.topic !== task.topic) changes.topic = patch.topic
        if (patch.dueDate !== undefined && patch.dueDate !== task.dueDate) {
          changes.dueDate = patch.dueDate
        }
        if (patch.important !== undefined && patch.important !== task.important) {
          changes.important = patch.important
        }
        if (
          patch.labels !== undefined &&
          JSON.stringify(patch.labels) !== JSON.stringify(task.labels)
        ) {
          changes.labels = patch.labels
        }
        if (patch.done !== undefined && patch.done !== (task.doneAt !== null)) {
          changes.done = patch.done
        }
        if (Object.keys(changes).length === 0) return 'ok'
        const pending = changes.done === undefined ? task.doneAt === null : !changes.done
        if (pending && titleTaken(get().tasks, changes.title ?? task.title, id)) {
          return 'title_taken'
        }
        enqueue({ kind: 'patch', at: at(), by: me(), id, patch: changes })
        return 'ok'
      },

      remove(id) {
        const task = get().tasks.find((candidate) => candidate.id === id)
        if (!task) return null
        enqueue({ kind: 'delete', id })
        return task
      },

      restore(task) {
        enqueue({ kind: 'restore', task })
      },

      retry() {
        if (get().status === 'error') {
          clearTimeout(retryTimer)
          retryTimer = undefined
          void get().load()
        } else {
          sendNow()
        }
      },

      connectionLost() {
        set({ offline: true })
      },

      connectionBack() {
        set({ offline: false })
        get().retry()
      },

      resume() {
        paused = false
        if (get().status === 'ready') void flush()
        else void get().load()
      },

      reset() {
        generation++
        clearTimeout(retryTimer)
        retryTimer = undefined
        sending = false
        loading = false
        paused = false
        serverErrors = 0
        stale = false
        set(initial)
      },
    }
  })

  // What changes is kept on the device at once (before the next task), so
  // closing the app right after a change does not lose it.
  let unsaved: { base: boolean; queue: boolean } | null = null
  store.subscribe((state, previous) => {
    // Opening another account (or none) brings its own copy: nothing new to keep.
    if (state.account === null || state.account !== previous.account) return
    const base = state.base !== previous.base
    const queue = state.queue !== previous.queue
    if (!base && !queue) return
    if (!unsaved) {
      unsaved = { base: false, queue: false }
      queueMicrotask(() => {
        const pending = unsaved
        unsaved = null
        const { account, base: copy, queue: waiting } = store.getState()
        if (!pending || account === null) return
        if (pending.base && copy) saveBase(storage, account, copy)
        if (pending.queue) saveQueue(storage, account, waiting)
      })
    }
    unsaved.base ||= base
    unsaved.queue ||= queue
  })
  return store
}

/** The household of the account that is logged in. */
export const useTasks = createTasksStore()
