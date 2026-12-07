import { type MouseEvent, memo } from 'react'
import { shortDay } from '../../shared/dates'
import type { Task } from '../../shared/task'
import { taskName } from './describe'
import styles from './Tasks.module.css'

interface TaskRowProps {
  task: Task
  /** The household's, for the day it was done. */
  timeZone: string
  flash: boolean
  /** `viaKeyboard`: the row will leave its place, so the focus has to go somewhere. */
  onToggle: (task: Task, viaKeyboard: boolean) => void
  onOpen: (task: Task) => void
}

/** A row: the circle marks it done (or pending again); the title opens its sheet. */
export const TaskRow = memo(function TaskRow({
  task,
  timeZone,
  flash,
  onToggle,
  onOpen,
}: TaskRowProps) {
  const done = task.doneAt !== null
  const classes = [styles.row, done ? styles.done : null, flash ? styles.flash : null]
  return (
    <div className={classes.filter(Boolean).join(' ')} data-task={task.id}>
      {/* biome-ignore lint/a11y/useSemanticElements: a round 50px target that draws its own circle, as in the reference design */}
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={taskName(task)}
        className={styles.check}
        data-check={task.id}
        // A click from the keyboard has no pointer detail.
        onClick={(event: MouseEvent) => onToggle(task, event.detail === 0)}
      >
        <span className={styles.box} />
      </button>
      <div className={styles.main}>
        <button
          type="button"
          className={styles.title}
          aria-haspopup="dialog"
          onClick={() => onOpen(task)}
        >
          {task.title}
        </button>
        {task.doneAt !== null ? (
          <div className={styles.meta}>
            {task.doneBy ? `${task.doneBy} · ` : ''}
            {shortDay(task.doneAt, timeZone)}
          </div>
        ) : null}
      </div>
      <span className={styles.number} aria-hidden="true">
        {task.number === null ? '' : `#${task.number}`}
      </span>
    </div>
  )
})
