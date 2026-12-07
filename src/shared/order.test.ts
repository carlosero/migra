import { describe, expect, it } from 'vitest'
import { compareByDate, compareTasks, sortTasks } from './order'
import type { Task } from './task'

const T0 = '2026-12-01T10:00:00.000Z'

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
    createdBy: null,
    createdAt: T0,
    updatedAt: T0,
    ...fields,
  }
}

const order = (tasks: Task[]) => sortTasks(tasks).map((t) => t.id)

describe('compareTasks', () => {
  it('puts the important first, then the dated by nearest date, then by number', () => {
    expect(
      order([
        task('n3', { number: 3 }),
        task('fecha-lejos', { number: 9, dueDate: '2027-03-01' }),
        task('importante-sin-fecha', { number: 7, important: true }),
        task('n1', { number: 1 }),
        task('fecha-cerca', { number: 8, dueDate: '2026-12-15' }),
        task('importante-con-fecha', { number: 10, important: true, dueDate: '2027-01-10' }),
      ]),
    ).toEqual([
      'importante-con-fecha',
      'importante-sin-fecha',
      'fecha-cerca',
      'fecha-lejos',
      'n1',
      'n3',
    ])
  })

  it('leaves those without a number yet at the end, as they came', () => {
    expect(
      order([
        task('nuevo-2', { createdAt: '2026-12-01T10:00:02.000Z' }),
        task('n5', { number: 5 }),
        task('nuevo-1', { createdAt: '2026-12-01T10:00:01.000Z' }),
        task('n2', { number: 2 }),
      ]),
    ).toEqual(['n2', 'n5', 'nuevo-1', 'nuevo-2'])
  })

  it('puts what is done after what is pending, the most recent first', () => {
    expect(
      order([
        task('hecho-antes', { number: 1, doneAt: '2026-12-02T10:00:00.000Z' }),
        task('pendiente', { number: 4 }),
        task('hecho-ahora', { number: 2, doneAt: '2026-12-03T10:00:00.000Z', important: true }),
        task('hecho-a-la-vez', { number: 3, doneAt: '2026-12-02T10:00:00.000Z' }),
      ]),
    ).toEqual(['pendiente', 'hecho-ahora', 'hecho-antes', 'hecho-a-la-vez'])
  })

  it('is a total order: the same tasks give the same list in any order', () => {
    const tasks = [
      task('a', { number: 1, important: true }),
      task('b', { number: 2, dueDate: '2026-12-20' }),
      task('c', { number: 3 }),
      task('d', { number: 4, doneAt: T0 }),
      task('e'),
    ]
    const reversed = [...tasks].reverse()
    expect(order(reversed)).toEqual(order(tasks))
    expect(compareTasks(tasks[0] as Task, tasks[0] as Task)).toBe(0)
  })
})

describe('compareByDate', () => {
  const byDate = (tasks: Task[]) => [...tasks].sort(compareByDate).map((t) => t.id)

  it('goes by date, the nearest first; on the same day, important first, then by number', () => {
    expect(
      byDate([
        task('sin-fecha', { number: 1, important: true }),
        task('dia-20-n5', { number: 5, dueDate: '2026-12-20' }),
        task('dia-20-importante', { number: 9, dueDate: '2026-12-20', important: true }),
        task('dia-9', { number: 7, dueDate: '2026-12-09' }),
        task('dia-20-n2', { number: 2, dueDate: '2026-12-20' }),
        task('sin-numero', { dueDate: '2026-12-20' }),
      ]),
    ).toEqual(['dia-9', 'dia-20-importante', 'dia-20-n2', 'dia-20-n5', 'sin-numero', 'sin-fecha'])
  })
})
