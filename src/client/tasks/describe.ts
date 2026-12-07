// How a task is told in words: to a screen reader, in a toast, in its sheet.

import { shortDay } from '../../shared/dates'
import type { Task } from '../../shared/task'

/** «#12 Vender el carro»; without a number until the server gives it one. */
export function taskName(task: Pick<Task, 'number' | 'title'>): string {
  return task.number === null ? task.title : `#${task.number} ${task.title}`
}

/** «Apuntado por Ana el 3 dic · Hecho por Luis el 5 dic», in the household's time zone. */
export function whoAndWhen(task: Task, timeZone: string): string {
  const by = (name: string | null) => (name ? ` por ${name}` : '')
  const created = `Apuntado${by(task.createdBy)} el ${shortDay(task.createdAt, timeZone)}`
  if (task.doneAt === null) return created
  return `${created} · Hecho${by(task.doneBy)} el ${shortDay(task.doneAt, timeZone)}`
}
