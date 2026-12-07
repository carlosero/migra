import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useLocation } from 'wouter'
import { todayIn } from '../../shared/dates'
import type { Task } from '../../shared/task'
import { type TopicId, topicLabel } from '../../shared/topics'
import { useSession } from '../session'
import { AddForm } from '../tasks/AddForm'
import { taskName } from '../tasks/describe'
import { useTasks } from '../tasks/store'
import { TaskRow } from '../tasks/TaskRow'
import { TaskSheet } from '../tasks/TaskSheet'
import tasksStyles from '../tasks/Tasks.module.css'
import { byTopic, type TopicSection } from '../tasks/views'
import { Button } from '../ui/Button'
import { ChevronIcon, MoreIcon } from '../ui/icons'
import { Menu } from '../ui/Menu'
import { showToast } from '../ui/toast'
import { useDocumentTitle } from '../useDocumentTitle'
import styles from './Board.module.css'

/** As long as the highlight of a row lasts (Tasks.module.css, `.flash`). */
const FLASH_MS = 1_300

/** The suitcase, empty: nothing written down yet. */
function EmptySuitcase() {
  return (
    <svg viewBox="0 0 64 64" width="72" height="72" aria-hidden="true" focusable="false">
      <path
        d="M25 22.5V19a3.5 3.5 0 0 1 3.5-3.5h7A3.5 3.5 0 0 1 39 19v3.5"
        fill="none"
        stroke="var(--ink-3)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <rect
        x="13"
        y="22"
        width="38"
        height="28"
        rx="5.5"
        fill="var(--surface)"
        stroke="var(--ink-3)"
        strokeWidth="2"
      />
      <path d="M22 23v26M42 23v26" stroke="var(--line)" strokeWidth="2" />
    </svg>
  )
}

function EmptyBoard() {
  return (
    <section className={styles.empty} aria-labelledby="lista-vacia">
      <EmptySuitcase />
      <h2 id="lista-vacia" className={styles.emptyTitle}>
        Aquí va todo lo de la mudanza
      </h2>
      <p>
        Escribe arriba lo primero que haya que hacer: una línea, un pendiente. La lista lo ordena
        sola por temas.
      </p>
      <p>
        O pídeselo a Claude: <q>apunta vender el carro y comprar los pasajes</q>.
      </p>
    </section>
  )
}

function Progress({ done, total }: { done: number; total: number }) {
  const percent = total === 0 ? 0 : Math.round((done / total) * 100)
  return (
    <div className={tasksStyles.progress}>
      <span className={tasksStyles.bar} aria-hidden="true">
        <i style={{ width: `${percent}%` }} />
      </span>
      <span>{`${done} de ${total} hechos`}</span>
    </div>
  )
}

/** Rows highlighted for a moment: what was just added, found or brought back. */
function useFlash() {
  const [flashing, setFlashing] = useState<ReadonlySet<string>>(() => new Set())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) clearTimeout(timer)
    }
  }, [])

  const flash = useCallback((ids: readonly string[]) => {
    setFlashing((current) => new Set([...current, ...ids]))
    for (const id of ids) {
      clearTimeout(timers.current.get(id))
      timers.current.set(
        id,
        setTimeout(() => {
          timers.current.delete(id)
          setFlashing((current) => {
            const next = new Set(current)
            next.delete(id)
            return next
          })
        }, FLASH_MS),
      )
    }
  }, [])

  return { flashing, flash }
}

/** What a screen reader hears after adding, marking or undoing (the same text twice too). */
function useAnnouncer() {
  const [message, setMessage] = useState({ text: '', count: 0 })
  const announce = useCallback(
    (text: string) => setMessage((current) => ({ text, count: current.count + 1 })),
    [],
  )
  return { message, announce }
}

/** Where the focus goes, or what comes into view, once the list has changed. */
interface AfterChange {
  /** The circle of this task. */
  focus?: string
  /** Or the circle that is now in this place. */
  index?: number
  /** Or the title of this task (its sheet just closed, and it may have moved). */
  title?: string
  /** The row to bring into view. */
  reveal?: string
}

function topicColor(topic: TopicId): CSSProperties {
  return { '--c': `var(--${topic})` } as CSSProperties
}

interface TopicProps {
  section: TopicSection
  open: boolean
  onFold: (topic: TopicId) => void
  row: (task: Task) => ReactNode
}

/** A topic: its colour, what is left, its progress, and what is done folded at the end. */
function Topic({ section, open, onFold, row }: TopicProps) {
  const { topic, label, pending, done } = section
  const total = pending.length + done.length
  const heading = `tema-${topic}`
  return (
    <section className={tasksStyles.section} style={topicColor(topic)} aria-labelledby={heading}>
      <h2 id={heading}>
        <span className={tasksStyles.dot} />
        {label} <span className={tasksStyles.count}>· {pending.length}</span>
        <span className={tasksStyles.frac}>
          <span aria-hidden="true">{`${done.length}/${total}`}</span>
          <span className="sr-only">{`, ${done.length} de ${total} hechos`}</span>
        </span>
      </h2>
      <div className={tasksStyles.card}>
        {pending.map(row)}
        {done.length > 0 ? (
          <>
            <button
              type="button"
              className={tasksStyles.fold}
              aria-expanded={open}
              onClick={() => onFold(topic)}
            >
              <ChevronIcon open={open} />
              {`Hechos · ${done.length}`} <span className="sr-only">({label})</span>
            </button>
            {open ? done.map(row) : null}
          </>
        ) : null}
      </div>
    </section>
  )
}

function checks(root: HTMLElement | null): HTMLElement[] {
  return root ? [...root.querySelectorAll<HTMLElement>('[data-check]')] : []
}

/** «/»: the household's list. */
export function Board() {
  useDocumentTitle(null)
  const account = useSession((s) => s.user?.id ?? null)
  const logout = useSession((s) => s.logout)
  const [, navigate] = useLocation()

  const status = useTasks((s) => s.status)
  const tasks = useTasks((s) => s.tasks)
  const hasCopy = useTasks((s) => s.base !== null)
  const timeZone = useTasks((s) => s.base?.household.timezone ?? 'UTC')
  const today = todayIn(timeZone)
  const sections = useMemo(() => byTopic(tasks), [tasks])
  const doneCount = useMemo(() => tasks.filter((task) => task.doneAt !== null).length, [tasks])

  // The topics whose «Hechos» are open.
  const [openDone, setOpenDone] = useState<ReadonlySet<TopicId>>(() => new Set())
  const [sheetId, setSheetId] = useState<string | null>(null)
  const sheetTask = sheetId ? (tasks.find((task) => task.id === sheetId) ?? null) : null
  const { flashing, flash } = useFlash()
  const { message, announce } = useAnnouncer()
  const list = useRef<HTMLDivElement>(null)
  const after = useRef<AfterChange | null>(null)

  useEffect(() => {
    if (account) useTasks.getState().open(account)
  }, [account])

  // Its task is gone (deleted by someone else): the sheet closes, and does not
  // open by itself if the task comes back.
  useEffect(() => {
    if (sheetId && !sheetTask) setSheetId(null)
  }, [sheetId, sheetTask])

  // Once the list shows a change: the focus, and what has to be seen.
  useEffect(() => {
    const wanted = after.current
    if (!wanted) return
    after.current = null
    const all = checks(list.current)
    // The element of a task marked with `data-<name>`.
    const find = (name: 'task' | 'title', id: string) =>
      list.current
        ? [...list.current.querySelectorAll<HTMLElement>(`[data-${name}]`)].find(
            (element) => element.dataset[name] === id,
          )
        : undefined
    if (wanted.reveal) find('task', wanted.reveal)?.scrollIntoView?.({ block: 'nearest' })
    const title = wanted.title ? find('title', wanted.title) : null
    const same = wanted.focus ? all.find((check) => check.dataset.check === wanted.focus) : null
    const target =
      title ??
      same ??
      (wanted.index !== undefined && wanted.index >= 0 && all.length > 0
        ? all[Math.min(wanted.index, all.length - 1)]
        : null)
    target?.focus({ preventScroll: !wanted.reveal })
  })

  const add = useCallback(
    (text: string): boolean => {
      const feedback = useTasks.getState().add(text)
      if (feedback.length === 0) return false
      const tasksNow = useTasks.getState().tasks
      const named = (id: string, title: string) => {
        const task = tasksNow.find((candidate) => candidate.id === id)
        return task ? taskName(task) : title
      }
      const added = feedback.filter((entry) => entry.outcome === 'added')
      const there = feedback.filter((entry) => entry.outcome === 'unchanged')
      flash(feedback.map((entry) => entry.id))
      const last = feedback.at(-1)
      if (last) after.current = { reveal: last.id }

      const said: string[] = []
      if (added.length === 1 && added[0]) {
        said.push(`Añadido a ${topicLabel(added[0].topic)}: ${added[0].title}`)
      }
      if (added.length > 1) said.push(`Añadidos ${added.length} pendientes`)
      if (there.length === 1 && there[0]) {
        const name = named(there[0].id, there[0].title)
        showToast(`Ya estaba: ${name}`)
        said.push(`Ya estaba en la lista: ${name}`)
      }
      if (there.length > 1) {
        showToast(`${there.length} ya estaban en la lista`)
        said.push(`${there.length} ya estaban en la lista`)
      }
      announce(said.join('. '))
      return true
    },
    [announce, flash],
  )

  const undoDone = useCallback(
    (id: string) => {
      const task = useTasks.getState().tasks.find((candidate) => candidate.id === id)
      if (!task || task.doneAt === null) return
      const now = useTasks.getState().toggle(id)
      if (!now || now.doneAt !== null) return
      flash([id])
      after.current = { focus: id, reveal: id }
      announce(`${taskName(now)}: pendiente otra vez`)
    },
    [announce, flash],
  )

  const toggle = useCallback(
    (task: Task, viaKeyboard: boolean) => {
      const index = checks(list.current).findIndex((check) => check.dataset.check === task.id)
      const now = useTasks.getState().toggle(task.id)
      // Refused (its title is pending again): the store said why.
      if (!now || (now.doneAt === null) === (task.doneAt === null)) return
      if (now.doneAt !== null) {
        if (viaKeyboard) after.current = { index }
        announce(`${taskName(now)}: hecho`)
        showToast('Hecho', { label: 'Deshacer', onAction: () => undoDone(now.id) })
      } else {
        flash([now.id])
        if (viaKeyboard) after.current = { focus: now.id, index }
        announce(`${taskName(now)}: pendiente otra vez`)
      }
    },
    [announce, flash, undoDone],
  )

  const open = useCallback((task: Task) => setSheetId(task.id), [])

  const closeSheet = useCallback(
    (changed: boolean) => {
      if (sheetId) {
        // Its row may have moved (another topic, now important…): the focus follows it.
        after.current = { title: sheetId, ...(changed ? { reveal: sheetId } : {}) }
        if (changed) flash([sheetId])
        // Something done moved to another topic: its «Hechos» open, to see it there.
        const task = useTasks.getState().tasks.find((candidate) => candidate.id === sheetId)
        if (task && task.doneAt !== null) {
          setOpenDone((current) =>
            current.has(task.topic) ? current : new Set(current).add(task.topic),
          )
        }
      }
      setSheetId(null)
    },
    [flash, sheetId],
  )

  const fold = useCallback((topic: TopicId) => {
    setOpenDone((current) => {
      const next = new Set(current)
      if (!next.delete(topic)) next.add(topic)
      return next
    })
  }, [])

  const remove = useCallback(
    (task: Task) => {
      const index = checks(list.current).findIndex((check) => check.dataset.check === task.id)
      const removed = useTasks.getState().remove(task.id)
      setSheetId(null)
      if (!removed) return
      after.current = { index }
      announce(`${taskName(removed)}: borrado`)
      showToast('Borrado', {
        label: 'Deshacer',
        onAction: () => {
          useTasks.getState().restore(removed)
          if (removed.doneAt !== null) setOpenDone((current) => new Set(current).add(removed.topic))
          flash([removed.id])
          after.current = { focus: removed.id, reveal: removed.id }
          announce(`${taskName(removed)}: vuelve a la lista`)
        },
      })
    },
    [announce, flash],
  )

  const row = (task: Task) => (
    <TaskRow
      key={task.id}
      task={task}
      timeZone={timeZone}
      today={today}
      flash={flashing.has(task.id)}
      onToggle={toggle}
      onOpen={open}
    />
  )

  let content: ReactNode
  if (!hasCopy && tasks.length === 0 && (status === 'idle' || status === 'loading')) {
    content = (
      <p className={tasksStyles.problem} role="status">
        Cargando la lista…
      </p>
    )
  } else if (!hasCopy && tasks.length === 0 && status === 'error') {
    content = (
      <div className={tasksStyles.problem}>
        <p>No se pudo cargar la lista.</p>
        <Button onClick={() => useTasks.getState().retry()}>Reintentar</Button>
      </div>
    )
  } else if (tasks.length === 0) {
    content = <EmptyBoard />
  } else {
    content = sections.map((section) => (
      <Topic
        key={section.topic}
        section={section}
        open={openDone.has(section.topic)}
        onFold={fold}
        row={row}
      />
    ))
  }

  return (
    <main className={styles.page}>
      <header className={styles.appbar}>
        <h1 className={styles.title}>Migra</h1>
        <Menu
          label="Menú"
          icon={<MoreIcon />}
          items={[
            { label: 'Ajustes', onSelect: () => navigate('/ajustes') },
            { label: 'Salir', onSelect: () => void logout() },
          ]}
        />
      </header>
      {tasks.length > 0 ? <Progress done={doneCount} total={tasks.length} /> : null}
      <AddForm onAdd={add} />
      <div ref={list}>{content}</div>
      <p className="sr-only" aria-live="polite">
        <span key={message.count}>{message.text}</span>
      </p>
      <TaskSheet task={sheetTask} timeZone={timeZone} onClose={closeSheet} onDelete={remove} />
    </main>
  )
}
