import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Link, useLocation } from 'wouter'
import { countdown, todayIn } from '../../shared/dates'
import { labelKey } from '../../shared/labels'
import type { Task } from '../../shared/task'
import { type TopicId, topicLabel } from '../../shared/topics'
import { usePwa } from '../pwa/state'
import { useSession } from '../session'
import { type ListView, savedView, saveView } from '../storage'
import { AddForm } from '../tasks/AddForm'
import { taskName } from '../tasks/describe'
import { waitingChanges } from '../tasks/outbox'
import { ShortcutsHelp } from '../tasks/ShortcutsHelp'
import { finePointer, type Shortcut, useShortcuts } from '../tasks/shortcuts'
import { useTasks } from '../tasks/store'
import { TaskRow } from '../tasks/TaskRow'
import { TaskSheet } from '../tasks/TaskSheet'
import tasksStyles from '../tasks/Tasks.module.css'
import {
  byDate,
  byTopic,
  type DateSection,
  filterTasks,
  householdLabels,
  isFiltering,
  type TopicSection,
} from '../tasks/views'
import { Button, buttonClass } from '../ui/Button'
import { ChevronIcon, CloseIcon, MoreIcon, SearchIcon } from '../ui/icons'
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
      <div className={styles.emptyActions}>
        <Link href="/ajustes#hogar" className={buttonClass()}>
          Invitar a tu pareja
        </Link>
        <Link href="/ajustes#claude" className={buttonClass()}>
          Conectar Claude
        </Link>
      </div>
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
  /** Or the chip of the label chosen, above the list. */
  filter?: true
  /** The row to bring into view. */
  reveal?: string
}

function topicColor(topic: TopicId): CSSProperties {
  return { '--c': `var(--${topic})` } as CSSProperties
}

interface TopicProps {
  section: TopicSection
  open: boolean
  /** Searching: what is done and matches is shown, without folding. */
  searching: boolean
  /** Searching or with a label: the progress, of the whole topic, is left out. */
  filtering: boolean
  onFold: (topic: TopicId) => void
  row: (task: Task) => ReactNode
}

/** A topic: its colour, what is left, its progress, and what is done folded at the end. */
function Topic({ section, open, searching, filtering, onFold, row }: TopicProps) {
  const { topic, label, pending, done } = section
  const total = pending.length + done.length
  const heading = `tema-${topic}`
  return (
    <section className={tasksStyles.section} style={topicColor(topic)} aria-labelledby={heading}>
      <h2 id={heading}>
        <span className={tasksStyles.dot} />
        {label} <span className={tasksStyles.count}>· {pending.length}</span>
        {filtering ? null : (
          <span className={tasksStyles.frac}>
            <span aria-hidden="true">{`${done.length}/${total}`}</span>
            <span className="sr-only">{`, ${done.length} de ${total} hechos`}</span>
          </span>
        )}
      </h2>
      <div className={tasksStyles.card}>
        {pending.map(row)}
        {done.length > 0 && searching ? (
          <>
            <p className={tasksStyles.fold}>{`Hechos · ${done.length}`}</p>
            {done.map(row)}
          </>
        ) : null}
        {done.length > 0 && !searching ? (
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

interface DateGroupProps {
  section: DateSection
  /** «Sin fecha» goes folded: whether it is open. */
  open: boolean
  /** Filtering: «Sin fecha» is shown, without folding. */
  filtering: boolean
  onFold: () => void
  row: (task: Task) => ReactNode
}

/** A group of «Por fecha»: «Atrasados», «Hoy», «Esta semana», «Más adelante» or «Sin fecha». */
function DateGroup({ section, open, filtering, onFold, row }: DateGroupProps) {
  const { group, label, tasks } = section
  const heading = `fecha-${group}`
  const folds = group === 'none' && !filtering
  const classes = [tasksStyles.section, group === 'overdue' ? tasksStyles.overdue : null]
  return (
    <section className={classes.filter(Boolean).join(' ')} aria-labelledby={heading}>
      <h2 id={heading}>
        {folds ? (
          <button
            type="button"
            className={tasksStyles.foldHeading}
            aria-expanded={open}
            onClick={onFold}
          >
            <ChevronIcon open={open} />
            {label} <span className={tasksStyles.count}>· {tasks.length}</span>
          </button>
        ) : (
          <>
            {label} <span className={tasksStyles.count}>· {tasks.length}</span>
          </>
        )}
      </h2>
      {folds && !open ? null : <div className={tasksStyles.card}>{tasks.map(row)}</div>}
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
  const updateReady = usePwa((s) => s.updateReady)
  const offline = useTasks((s) => s.offline)
  const backlog = useTasks((s) => s.backlog)
  const waiting = useTasks((s) => waitingChanges(s.queue))
  const hasCopy = useTasks((s) => s.base !== null)
  const timeZone = useTasks((s) => s.base?.household.timezone ?? 'UTC')
  const moveDate = useTasks((s) => s.base?.household.moveDate ?? null)
  const today = todayIn(timeZone)
  const daysLeft = countdown(moveDate, today)
  const doneCount = useMemo(() => tasks.filter((task) => task.doneAt !== null).length, [tasks])

  // By topic or by date, as chosen last on this device.
  const [view, setView] = useState<ListView>(savedView)
  const viewNow = useRef(view)
  viewNow.current = view
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  // The label chosen, by its labelKey.
  const [label, setLabel] = useState<string | null>(null)
  const labels = useMemo(() => householdLabels(tasks), [tasks])
  // As the household writes it; null once no task has it, and then it does not filter.
  const chosen =
    label === null ? null : (labels.find((candidate) => labelKey(candidate) === label) ?? null)
  const filter = useMemo(
    () => ({ query, label: chosen === null ? null : label }),
    [query, label, chosen],
  )
  const filtering = isFiltering(filter)
  const searchingFor = query.trim() !== ''
  const shown = useMemo(() => filterTasks(tasks, filter), [tasks, filter])
  const sections = useMemo(() => byTopic(shown), [shown])
  const dateSections = useMemo(() => byDate(shown, today), [shown, today])

  // The topics whose «Hechos» are open, and whether «Sin fecha» is.
  const [openDone, setOpenDone] = useState<ReadonlySet<TopicId>>(() => new Set())
  const [openNoDate, setOpenNoDate] = useState(false)
  const [sheetId, setSheetId] = useState<string | null>(null)
  const sheetTask = sheetId ? (tasks.find((task) => task.id === sheetId) ?? null) : null
  const { flashing, flash } = useFlash()
  const { message, announce } = useAnnouncer()
  const list = useRef<HTMLDivElement>(null)
  const after = useRef<AfterChange | null>(null)
  const searchButton = useRef<HTMLButtonElement>(null)
  const addField = useRef<HTMLTextAreaElement>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const searchField = useRef<HTMLInputElement>(null)
  const filterChip = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (account) useTasks.getState().open(account)
  }, [account])

  // Its task is gone (deleted by someone else): the sheet closes, and does not
  // open by itself if the task comes back.
  useEffect(() => {
    if (sheetId && !sheetTask) setSheetId(null)
  }, [sheetId, sheetTask])

  // No task has the label chosen any more: it stops filtering.
  useEffect(() => {
    if (label !== null && chosen === null) setLabel(null)
  }, [label, chosen])

  useEffect(() => {
    if (searching) searchField.current?.focus()
  }, [searching])

  // Once the list shows a change: the focus, and what has to be seen.
  useEffect(() => {
    const wanted = after.current
    if (!wanted) return
    after.current = null
    if (wanted.filter) {
      filterChip.current?.focus()
      return
    }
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

  /** Where a task is now, open: its «Hechos» if it is done, «Sin fecha» if it has no date. */
  const unfold = useCallback((task: Task) => {
    if (task.doneAt !== null) {
      setOpenDone((current) =>
        current.has(task.topic) ? current : new Set(current).add(task.topic),
      )
    } else if (task.dueDate === null && viewNow.current === 'date') {
      setOpenNoDate(true)
    }
  }, [])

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
      // What was added is seen: the search and the filter go.
      setSearching(false)
      setQuery('')
      setLabel(null)
      const last = feedback.at(-1)
      const lastTask = last && tasksNow.find((task) => task.id === last.id)
      if (lastTask) unfold(lastTask)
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
    [announce, flash, unfold],
  )

  const undoDone = useCallback(
    (id: string) => {
      const task = useTasks.getState().tasks.find((candidate) => candidate.id === id)
      if (!task || task.doneAt === null) return
      const now = useTasks.getState().toggle(id)
      if (!now || now.doneAt !== null) return
      unfold(now)
      flash([id])
      after.current = { focus: id, reveal: id }
      announce(`${taskName(now)}: pendiente otra vez`)
    },
    [announce, flash, unfold],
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
        // It may have gone where things are folded (another topic, now without a date).
        const task = useTasks.getState().tasks.find((candidate) => candidate.id === sheetId)
        if (task) unfold(task)
      }
      setSheetId(null)
    },
    [flash, sheetId, unfold],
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
          unfold(removed)
          flash([removed.id])
          after.current = { focus: removed.id, reveal: removed.id }
          announce(`${taskName(removed)}: vuelve a la lista`)
        },
      })
    },
    [announce, flash, unfold],
  )

  const chooseView = (next: ListView) => {
    setView(next)
    saveView(next)
  }

  const closeSearch = () => {
    setSearching(false)
    setQuery('')
    searchButton.current?.focus()
  }

  const chooseLabel = useCallback(
    (name: string) => {
      setLabel(labelKey(name))
      after.current = { filter: true }
      announce(`Solo #${name}`)
    },
    [announce],
  )

  // The keyboard on the list (tasks/shortcuts.ts): never while typing, nor
  // with a sheet, a dialog or a menu on top.
  useShortcuts((shortcut: Shortcut): boolean => {
    if (shortcut === 'help') {
      setHelpOpen(true)
      return true
    }
    if (shortcut === 'add') {
      if (!addField.current) return false
      addField.current.focus()
      return true
    }
    const all = checks(list.current)
    const focused = document.activeElement
    // The row with the focus, on its circle or anywhere else in it.
    const row = focused?.closest<HTMLElement>('[data-task]') ?? null
    const index = row ? all.findIndex((check) => row.contains(check)) : -1
    if (shortcut === 'next' || shortcut === 'previous') {
      // From nowhere (the page itself), the arrows go to the first or the last row.
      if (index < 0 && focused && focused !== document.body) return false
      const next =
        index < 0
          ? shortcut === 'next'
            ? all[0]
            : all.at(-1)
          : all[shortcut === 'next' ? index + 1 : index - 1]
      if (!next) return index >= 0
      next.focus()
      return true
    }
    const id = row?.dataset.task
    const task = id ? tasks.find((candidate) => candidate.id === id) : undefined
    if (!task) return false
    if (shortcut === 'edit') open(task)
    else remove(task)
    return true
  })

  const clearLabel = () => {
    setLabel(null)
    searchButton.current?.focus()
    announce('Sin filtro')
  }

  // «Por fecha» rows say their topic.
  const rows = (showTopic: boolean) => (task: Task) => (
    <TaskRow
      key={task.id}
      task={task}
      timeZone={timeZone}
      today={today}
      flash={flashing.has(task.id)}
      onToggle={toggle}
      onOpen={open}
      onLabel={chooseLabel}
      showTopic={showTopic}
    />
  )

  const pending = `${waiting} ${waiting === 1 ? 'cambio' : 'cambios'} por enviar`
  const notice = offline
    ? waiting > 0
      ? `Sin conexión · ${pending}`
      : 'Sin conexión'
    : backlog && waiting > 0
      ? 'Enviando…'
      : null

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
  } else if (view === 'topic' && sections.length > 0) {
    content = sections.map((section) => (
      <Topic
        key={section.topic}
        section={section}
        open={openDone.has(section.topic)}
        searching={searchingFor}
        filtering={filtering}
        onFold={fold}
        row={rows(false)}
      />
    ))
  } else if (view === 'date' && dateSections.length > 0) {
    content = dateSections.map((section) => (
      <DateGroup
        key={section.group}
        section={section}
        open={openNoDate}
        filtering={filtering}
        onFold={() => setOpenNoDate((current) => !current)}
        row={rows(true)}
      />
    ))
  } else {
    content = (
      <p className={tasksStyles.nothing} role="status">
        {filtering ? 'Nada coincide.' : 'No queda nada pendiente.'}
      </p>
    )
  }

  const toolbar = (
    <>
      <div className={styles.toolbar}>
        <fieldset className={styles.tabs}>
          <legend className="sr-only">Vista</legend>
          <button type="button" aria-pressed={view === 'topic'} onClick={() => chooseView('topic')}>
            Por tema
          </button>
          <button type="button" aria-pressed={view === 'date'} onClick={() => chooseView('date')}>
            Por fecha
          </button>
        </fieldset>
        <button
          ref={searchButton}
          type="button"
          className={styles.iconButton}
          aria-label="Buscar"
          aria-expanded={searching}
          aria-controls="buscar"
          onClick={() => (searching ? closeSearch() : setSearching(true))}
        >
          <SearchIcon />
        </button>
      </div>
      <div id="buscar" className={styles.search} hidden={!searching}>
        <input
          ref={searchField}
          type="search"
          value={query}
          placeholder="Título, notas, #etiqueta o #12"
          aria-label="Buscar"
          autoComplete="off"
          enterKeyHint="search"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            closeSearch()
          }}
        />
        <button
          type="button"
          className={styles.iconButton}
          aria-label="Cerrar la búsqueda"
          onClick={closeSearch}
        >
          <CloseIcon />
        </button>
      </div>
      {chosen !== null ? (
        <div className={styles.filters}>
          <button
            ref={filterChip}
            type="button"
            className={styles.chipOn}
            aria-label={`Quitar el filtro #${chosen}`}
            onClick={clearLabel}
          >
            #{chosen}
            <CloseIcon size={14} />
          </button>
        </div>
      ) : null}
    </>
  )

  return (
    <main className={styles.page}>
      <header className={styles.appbar}>
        <h1 className={styles.title}>Migra</h1>
        {daysLeft ? <span className={styles.countdown}>{daysLeft}</span> : null}
        <Menu
          label="Menú"
          icon={<MoreIcon />}
          items={[
            { label: 'Ajustes', onSelect: () => navigate('/ajustes') },
            ...(finePointer()
              ? [{ label: 'Atajos de teclado', onSelect: () => setHelpOpen(true) }]
              : []),
            { label: 'Salir', onSelect: () => void logout() },
          ]}
        />
      </header>
      <div role="status">
        {notice ? (
          <p className={styles.notice}>
            <span className={styles.noticeDot} aria-hidden="true" />
            {notice}
          </p>
        ) : null}
        {updateReady ? (
          <p className={styles.notice}>
            <span className={`${styles.noticeDot} ${styles.noticeNew}`} aria-hidden="true" />
            Nueva versión
            <button
              type="button"
              className={styles.noticeAction}
              onClick={() => void usePwa.getState().applyUpdate()}
            >
              Actualizar
            </button>
          </p>
        ) : null}
      </div>
      {tasks.length > 0 ? <Progress done={doneCount} total={tasks.length} /> : null}
      <AddForm onAdd={add} fieldRef={addField} />
      {tasks.length > 0 ? toolbar : null}
      <div ref={list}>{content}</div>
      <p className="sr-only" aria-live="polite">
        <span key={message.count}>{message.text}</span>
      </p>
      <TaskSheet task={sheetTask} timeZone={timeZone} onClose={closeSheet} onDelete={remove} />
      <ShortcutsHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
    </main>
  )
}
