import { type KeyboardEvent, type RefObject, useId, useLayoutEffect, useRef, useState } from 'react'
import { NOTES_MAX_LENGTH, type Task, type TaskPatch, TITLE_MAX_LENGTH } from '../../shared/task'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { whoAndWhen } from './describe'
import { noteLinks } from './links'
import { useTasks } from './store'
import styles from './Tasks.module.css'

function sheetTitle(task: Task): string {
  return task.number === null ? 'Pendiente' : `Pendiente #${task.number}`
}

/** Saves what changed in the sheet: `ok` false keeps it open (something to fix). */
type Save = () => { ok: boolean; changed: boolean }

const NOTHING_TO_SAVE: Save = () => ({ ok: true, changed: false })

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

interface SheetFieldsProps {
  task: Task
  timeZone: string
  save: RefObject<Save>
  onDone: () => void
}

function SheetFields({ task, timeZone, save, onDone }: SheetFieldsProps) {
  // What the sheet opened with: only the fields changed here are sent, so
  // what someone else changes meanwhile is not undone.
  const [opened] = useState(() => ({ title: task.title, notes: task.notes }))
  const [title, setTitle] = useState(task.title)
  const [notes, setNotes] = useState(task.notes)
  const [error, setError] = useState<string | null>(null)
  const titleField = useRef<HTMLTextAreaElement>(null)
  const id = useId()

  useLayoutEffect(() => {
    save.current = () => {
      const patch: TaskPatch = {}
      if (title !== opened.title) patch.title = title
      if (notes !== opened.notes) patch.notes = notes
      if (Object.keys(patch).length === 0) return { ok: true, changed: false }
      const store = useTasks.getState()
      const before = store.tasks.find((candidate) => candidate.id === task.id)
      if (store.update(task.id, patch) === 'title_taken') {
        setError('Ya hay un pendiente igual.')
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

  function onTitleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // A title is one line: Intro saves, as «Listo».
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    onDone()
  }

  const links = noteLinks(notes)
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
          value={title}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => {
            setTitle(event.target.value)
            setError(null)
          }}
          onKeyDown={onTitleKeyDown}
        />
        {error ? (
          <p id={`${id}-error`} className={styles.error} role="alert">
            {error}
          </p>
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
          value={notes}
          placeholder="Detalles, enlaces, lo que averiguaste…"
          onChange={(event) => setNotes(event.target.value)}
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
