import { type CSSProperties, type MouseEvent, memo } from 'react'
import { dateGroup, dueLabel, shortDay } from '../../shared/dates'
import type { Task } from '../../shared/task'
import { topicLabel } from '../../shared/topics'
import { taskName } from './describe'
import styles from './Tasks.module.css'

interface TaskRowProps {
  task: Task
  /** The household's, for the day it was done. */
  timeZone: string
  /** Today in the household, 'YYYY-MM-DD': how its date reads. */
  today: string
  flash: boolean
  /** `viaKeyboard`: the row will leave its place, so the focus has to go somewhere. */
  onToggle: (task: Task, viaKeyboard: boolean) => void
  onOpen: (task: Task) => void
  /** A label touched: the list shows only what has it. */
  onLabel: (label: string) => void
  /** «Por fecha»: the row says its topic, which no heading does. */
  showTopic?: boolean
}

/** Its date as the row says it: in the warning colour if it is late (with the word too). */
function Due({ date, today }: { date: string; today: string }) {
  const group = dateGroup(date, today)
  const tone = group === 'overdue' ? styles.over : group === 'today' ? styles.today : null
  return (
    <span className={tone ? `${styles.due} ${tone}` : styles.due}>{dueLabel(date, today)}</span>
  )
}

/** A row: the circle marks it done (or pending again); the title opens its sheet. */
export const TaskRow = memo(function TaskRow({
  task,
  timeZone,
  today,
  flash,
  onToggle,
  onOpen,
  onLabel,
  showTopic = false,
}: TaskRowProps) {
  const done = task.doneAt !== null
  const classes = [styles.row, done ? styles.done : null, flash ? styles.flash : null]
  const topic = { '--c': `var(--${task.topic})` } as CSSProperties
  const meta = showTopic || done || task.dueDate !== null || task.labels.length > 0
  return (
    <div className={classes.filter(Boolean).join(' ')} style={topic} data-task={task.id}>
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
          data-title={task.id}
          onClick={() => onOpen(task)}
        >
          <span className={styles.titleText}>
            {task.important ? (
              <>
                <span className={styles.star} role="img" aria-label="Importante">
                  ★
                </span>{' '}
              </>
            ) : null}
            {task.title}
          </span>
        </button>
        {meta ? (
          <div className={styles.meta}>
            {showTopic ? (
              <span className={styles.topicName}>
                <span className={styles.dot} />
                {topicLabel(task.topic)}
              </span>
            ) : null}
            {task.dueDate !== null && !done ? <Due date={task.dueDate} today={today} /> : null}
            {task.labels.map((label) => (
              <button
                key={label}
                type="button"
                className={styles.chip}
                aria-label={`Ver solo #${label}`}
                onClick={() => onLabel(label)}
              >
                #{label}
              </button>
            ))}
            {task.doneAt !== null ? (
              <span>
                {task.doneBy ? `${task.doneBy} · ` : ''}
                {shortDay(task.doneAt, timeZone)}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <span className={styles.number} aria-hidden="true">
        {task.number === null ? '' : `#${task.number}`}
      </span>
    </div>
  )
})
