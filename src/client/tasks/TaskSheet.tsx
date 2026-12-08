import {
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { cleanLabels } from '../../shared/labels'
import {
  LABEL_MAX_LENGTH,
  LABELS_MAX,
  NOTES_MAX_LENGTH,
  type Task,
  type TaskPatch,
  TITLE_MAX_LENGTH,
} from '../../shared/task'
import { TOPICS, type TopicId } from '../../shared/topics'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { whoAndWhen } from './describe'
import { noteLinks } from './links'
import { useTasks } from './store'
import styles from './Tasks.module.css'
import { householdLabels, suggestLabels } from './views'

function sheetTitle(task: Task): string {
  return task.number === null ? 'Pendiente' : `Pendiente #${task.number}`
}

/** Saves what changed in the sheet: `ok` false keeps it open (something to fix). */
type Save = () => { ok: boolean; changed: boolean }

const NOTHING_TO_SAVE: Save = () => ({ ok: true, changed: false })

/** A day as the date field gives it, in the years the list can show. */
const DAY = /^(20\d\d)-\d\d-\d\d$/

interface TaskSheetProps {
  /** The task open in the sheet; null while it is closed. */
  task: Task | null
  timeZone: string
  /** The sheet closed; `changed` if it saved something. */
  onClose: (changed: boolean) => void
  onDelete: (task: Task) => void
}

/**
 * A task in full: a sheet from the bottom on the phone, a dialog on the
 * computer. «Listo», Esc or a tap outside save it; only what changed is sent.
 */
export function TaskSheet({ task, timeZone, onClose, onDelete }: TaskSheetProps) {
  const save = useRef<Save>(NOTHING_TO_SAVE)

  function close() {
    const result = save.current()
    if (result.ok) onClose(result.changed)
  }

  return (
    <Dialog
      open={task !== null}
      sheet
      title={task ? sheetTitle(task) : ''}
      hideTitle
      initialFocus="dialog"
      onClose={close}
      footer={
        task ? (
          <>
            <Button variant="ghost" className={styles.deleteButton} onClick={() => onDelete(task)}>
              Borrar
            </Button>
            <Button variant="primary" onClick={close}>
              Listo
            </Button>
          </>
        ) : null
      }
    >
      {task ? (
        <SheetFields key={task.id} task={task} timeZone={timeZone} save={save} onDone={close} />
      ) : null}
    </Dialog>
  )
}

/** What can be changed in the sheet; the date as the field has it ('' for none). */
interface Draft {
  title: string
  topic: TopicId
  dueDate: string
  important: boolean
  labels: string[]
  notes: string
}

/** As tall as what the box says, so that none of it is hidden (borders: 1 px). */
function fitToText(input: HTMLTextAreaElement) {
  input.style.height = 'auto'
  if (input.scrollHeight > input.clientHeight) input.style.height = `${input.scrollHeight + 2}px`
}

function draftOf(task: Task): Draft {
  return {
    title: task.title,
    topic: task.topic,
    dueDate: task.dueDate ?? '',
    important: task.important,
    labels: task.labels,
    notes: task.notes,
  }
}

function sameLabels(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((label, index) => label === b[index])
}

interface SheetFieldsProps {
  task: Task
  timeZone: string
  save: RefObject<Save>
  onDone: () => void
}

function SheetFields({ task, timeZone, save, onDone }: SheetFieldsProps) {
  // What the sheet opened with: only the fields changed here are sent, so
  // what someone else changes meanwhile is not undone.
  const [opened] = useState(() => draftOf(task))
  const [draft, setDraft] = useState(opened)
  // A label being written: it is added with Intro or a comma, or on closing.
  const [labelText, setLabelText] = useState('')
  const [titleError, setTitleError] = useState<string | null>(null)
  const [dateError, setDateError] = useState<string | null>(null)
  const titleField = useRef<HTMLTextAreaElement>(null)
  const dateField = useRef<HTMLInputElement>(null)
  const labelField = useRef<HTMLInputElement>(null)
  const labelsBox = useRef<HTMLDivElement>(null)
  const focusLabelField = useRef(false)
  const id = useId()

  const tasks = useTasks((s) => s.tasks)
  const known = useMemo(() => householdLabels(tasks), [tasks])

  const change = (fields: Partial<Draft>) => setDraft((current) => ({ ...current, ...fields }))

  // The whole title in sight (120 characters are four lines on a phone): when
  // the sheet opens or the screen turns, and with each change (onChange).
  useEffect(() => {
    const input = titleField.current
    if (!input || typeof ResizeObserver === 'undefined') return
    let width = -1
    const observer = new ResizeObserver(() => {
      // Only a new width: the height that fitToText sets comes back here too.
      if (input.clientWidth === width) return
      width = input.clientWidth
      fitToText(input)
    })
    observer.observe(input)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    save.current = () => {
      const labels = labelText.trim()
        ? cleanLabels([...draft.labels, ...labelText.split(',')], known)
        : draft.labels
      const patch: TaskPatch = {}
      if (draft.title !== opened.title) patch.title = draft.title
      if (draft.topic !== opened.topic) patch.topic = draft.topic
      if (draft.dueDate !== opened.dueDate) {
        if (draft.dueDate !== '' && !DAY.test(draft.dueDate)) {
          setDateError('Esa fecha no vale.')
          dateField.current?.focus()
          return { ok: false, changed: false }
        }
        patch.dueDate = draft.dueDate || null
      }
      if (draft.important !== opened.important) patch.important = draft.important
      if (!sameLabels(labels, opened.labels)) patch.labels = labels
      if (draft.notes !== opened.notes) patch.notes = draft.notes
      if (Object.keys(patch).length === 0) return { ok: true, changed: false }
      const store = useTasks.getState()
      const before = store.tasks.find((candidate) => candidate.id === task.id)
      if (store.update(task.id, patch) === 'title_taken') {
        setTitleError('Ya hay un pendiente igual.')
        titleField.current?.focus()
        return { ok: false, changed: false }
      }
      const after = useTasks.getState().tasks.find((candidate) => candidate.id === task.id)
      return { ok: true, changed: after !== before }
    }
    return () => {
      save.current = NOTHING_TO_SAVE
    }
  })

  // After adding or taking away a label, the focus stays in the field (which
  // comes back when one of five is taken away). With the fifth there is no
  // field: the focus goes to the last label, to take it away.
  useEffect(() => {
    if (!focusLabelField.current) return
    focusLabelField.current = false
    const removers = labelsBox.current?.querySelectorAll<HTMLElement>('button')
    ;(labelField.current ?? removers?.[removers.length - 1])?.focus()
  })

  function addLabels(text: string) {
    setDraft((current) => ({
      ...current,
      labels: cleanLabels([...current.labels, ...text.split(',')], known),
    }))
    setLabelText('')
    focusLabelField.current = true
  }

  function removeLabel(label: string) {
    change({ labels: draft.labels.filter((other) => other !== label) })
    focusLabelField.current = true
  }

  function onTitleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // A title is one line: Intro saves, as «Listo».
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    onDone()
  }

  function onLabelKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault()
      if (labelText.trim()) addLabels(labelText)
    } else if (event.key === 'Backspace' && labelText === '' && draft.labels.length > 0) {
      event.preventDefault()
      change({ labels: draft.labels.slice(0, -1) })
    }
  }

  const links = noteLinks(draft.notes)
  const room = draft.labels.length < LABELS_MAX
  const suggestions = room ? suggestLabels(known, labelText, draft.labels) : []
  return (
    <div className={styles.sheetForm}>
      <div className={styles.field}>
        <label htmlFor={`${id}-title`} className={styles.label}>
          {sheetTitle(task)}
        </label>
        <textarea
          ref={titleField}
          id={`${id}-title`}
          className={styles.input}
          rows={2}
          maxLength={TITLE_MAX_LENGTH}
          value={draft.title}
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? `${id}-title-error` : undefined}
          onChange={(event) => {
            change({ title: event.target.value })
            setTitleError(null)
            fitToText(event.target)
          }}
          onKeyDown={onTitleKeyDown}
        />
        {titleError ? (
          <p id={`${id}-title-error`} className={styles.error} role="alert">
            {titleError}
          </p>
        ) : null}
      </div>

      <fieldset className={styles.choices}>
        <legend className={styles.label}>Tema</legend>
        <div className={styles.topics}>
          {TOPICS.map((topic) => (
            <button
              key={topic.id}
              type="button"
              style={{ '--c': `var(--${topic.id})` } as CSSProperties}
              aria-pressed={draft.topic === topic.id}
              onClick={() => change({ topic: topic.id })}
            >
              <span className={styles.dot} />
              {topic.label}
            </button>
          ))}
        </div>
      </fieldset>

      <div className={styles.field}>
        <label htmlFor={`${id}-due`} className={styles.label}>
          Fecha
        </label>
        <div className={styles.dateRow}>
          <input
            ref={dateField}
            id={`${id}-due`}
            type="date"
            className={styles.input}
            min="2000-01-01"
            max="2099-12-31"
            value={draft.dueDate}
            aria-invalid={dateError ? true : undefined}
            aria-describedby={dateError ? `${id}-due-error` : undefined}
            onChange={(event) => {
              change({ dueDate: event.target.value })
              setDateError(null)
            }}
          />
          {draft.dueDate ? (
            <Button
              variant="link"
              onClick={() => {
                change({ dueDate: '' })
                setDateError(null)
                dateField.current?.focus()
              }}
            >
              Quitar
            </Button>
          ) : null}
        </div>
        {dateError ? (
          <p id={`${id}-due-error`} className={styles.error} role="alert">
            {dateError}
          </p>
        ) : null}
      </div>

      <div className={styles.field}>
        <button
          type="button"
          className={styles.important}
          aria-pressed={draft.important}
          onClick={() => change({ important: !draft.important })}
        >
          <span className={styles.importantStar} aria-hidden="true">
            ★
          </span>
          Importante
        </button>
      </div>

      <div className={styles.field}>
        {room ? (
          <label htmlFor={`${id}-labels`} className={styles.label}>
            Etiquetas
          </label>
        ) : (
          <span className={styles.label}>Etiquetas</span>
        )}
        <div ref={labelsBox} className={styles.labelsEdit}>
          {draft.labels.map((label) => (
            <span key={label} className={styles.labelChip}>
              #{label}
              <button
                type="button"
                aria-label={`Quitar #${label}`}
                onClick={() => removeLabel(label)}
              >
                ✕
              </button>
            </span>
          ))}
          {room ? (
            <input
              ref={labelField}
              id={`${id}-labels`}
              value={labelText}
              maxLength={LABEL_MAX_LENGTH + 1}
              placeholder={draft.labels.length === 0 ? 'acá, urgente…' : undefined}
              autoComplete="off"
              enterKeyHint="done"
              onChange={(event) => setLabelText(event.target.value)}
              onKeyDown={onLabelKeyDown}
            />
          ) : null}
        </div>
        {suggestions.length > 0 ? (
          <div className={styles.suggestions}>
            {suggestions.map((label) => (
              <button key={label} type="button" onClick={() => addLabels(label)}>
                <span aria-hidden="true">+</span>
                <span className="sr-only">Añadir</span> #{label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className={styles.field}>
        <label htmlFor={`${id}-notes`} className={styles.label}>
          Notas
        </label>
        <textarea
          id={`${id}-notes`}
          className={styles.input}
          rows={4}
          maxLength={NOTES_MAX_LENGTH}
          value={draft.notes}
          placeholder="Detalles, enlaces, lo que averiguaste…"
          onChange={(event) => change({ notes: event.target.value })}
        />
        {links.length > 0 ? (
          <div className={styles.links}>
            {links.map((link) => (
              <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer">
                {link.text}
              </a>
            ))}
          </div>
        ) : null}
      </div>
      <p className={styles.who}>{whoAndWhen(task, timeZone)}</p>
    </div>
  )
}
