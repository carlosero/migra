import { describe, expect, it } from 'vitest'
import type { HouseholdSnapshot } from '../../shared/household'
import type { Task } from '../../shared/task'
import {
  addInput,
  applyOp,
  applyOps,
  applyResponse,
  describeAdd,
  inStep,
  type TaskOp,
  titleTaken,
  viewTasks,
} from './ops'

const T0 = '2026-12-07T10:00:00.000Z'
const T1 = '2026-12-07T11:00:00.000Z'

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

function snapshot(tasks: Task[], revision = 3): HouseholdSnapshot {
  return {
    revision,
    household: {
      id: 'hogar-1',
      name: 'Nuestra mudanza',
      moveDate: null,
      context: '',
      timezone: 'UTC',
    },
    members: [{ id: 'ana', name: 'Ana' }],
    tasks,
  }
}

const pasaporte = task('pasaporte', { number: 1, title: 'Sacar el pasaporte' })
const pasajes = task('pasajes', {
  number: 2,
  title: 'Comprar los pasajes',
  doneAt: T0,
  doneBy: 'Luis',
})

const add = (...titles: string[]): Extract<TaskOp, { kind: 'add' }> => ({
  kind: 'add',
  at: T1,
  by: 'Ana',
  entries: titles.map((title, i) => ({ id: `nuevo-${i}`, title, guess: 'travel' })),
})

describe('adding', () => {
  it('adds at once, without a number, in the topic expected and in order', () => {
    const tasks = applyOp([pasaporte], add('Vender el carro', 'Reservar hotel'))
    expect(tasks.map((t) => [t.title, t.number, t.topic, t.createdBy])).toEqual([
      ['Sacar el pasaporte', 1, 'other', 'Ana'],
      ['Vender el carro', null, 'travel', 'Ana'],
      ['Reservar hotel', null, 'travel', 'Ana'],
    ])
    expect(tasks[1]?.createdAt).toBe(T1)
    expect((tasks[2]?.createdAt ?? '') > (tasks[1]?.createdAt ?? '')).toBe(true)
  })

  it('never repeats a pending title, nor an id it already has', () => {
    const op = add('sacar el PASAPORTE.', 'Vender', 'vender')
    const tasks = applyOp([pasaporte], op)
    expect(tasks.map((t) => t.title)).toEqual(['Sacar el pasaporte', 'Vender'])
    expect(applyOp(tasks, op)).toEqual(tasks)
  })

  it('adds again what is done', () => {
    expect(applyOp([pasajes], add('Comprar los pasajes')).map((t) => t.doneAt)).toEqual([T0, null])
  })

  it('says what happened to each entry, pointing at the task that was already there', () => {
    expect(
      describeAdd([pasaporte], add('Vender el carro', 'Sacar el pasaporte', 'vender el carro')),
    ).toEqual([
      { id: 'nuevo-0', title: 'Vender el carro', topic: 'travel', outcome: 'added' },
      { id: 'pasaporte', title: 'Sacar el pasaporte', topic: 'other', outcome: 'unchanged' },
    ])
  })

  it('does not send the topic it guessed: the server decides', () => {
    expect(addInput({ id: 'x', title: 'Vender', guess: 'selling' })).toEqual({
      id: 'x',
      title: 'Vender',
    })
  })
})

describe('changing', () => {
  const patch = (id: string, fields: Extract<TaskOp, { kind: 'patch' }>['patch']): TaskOp => ({
    kind: 'patch',
    at: T1,
    by: 'Ana',
    id,
    patch: fields,
  })

  it('marks as done by whoever does it, and keeps who did it when marked again', () => {
    const [done] = applyOp([pasaporte], patch('pasaporte', { done: true }))
    expect(done).toMatchObject({ doneAt: T1, doneBy: 'Ana', updatedAt: T1 })
    const [again] = applyOp([pasajes], patch('pasajes', { done: true }))
    expect(again).toMatchObject({ doneAt: T0, doneBy: 'Luis' })
  })

  it('unmarks, forgetting who and when', () => {
    const [back] = applyOp([pasajes], patch('pasajes', { done: false }))
    expect(back).toMatchObject({ doneAt: null, doneBy: null })
  })

  it('changes only the fields that come; a date can be taken away', () => {
    const dated = task('x', { dueDate: '2027-01-15', notes: 'algo' })
    const [changed] = applyOps(
      [dated],
      [patch('x', { important: true }), patch('x', { dueDate: null })],
    )
    expect(changed).toMatchObject({ important: true, dueDate: null, notes: 'algo', title: 'x' })
  })

  it('does not rename, nor bring back to pending, onto a title already pending', () => {
    const otro = task('otro', { title: 'Comprar los pasajes' })
    expect(
      applyOp([pasaporte, otro], patch('pasaporte', { title: 'comprar los pasajes' })),
    ).toEqual([pasaporte, otro])
    expect(applyOp([pasajes, otro], patch('pasajes', { done: false }))).toEqual([pasajes, otro])
    expect(titleTaken([pasaporte], 'SACAR el pasaporte')).toBe(true)
    expect(titleTaken([pasaporte], 'Sacar el pasaporte', 'pasaporte')).toBe(false)
    expect(titleTaken([pasajes], 'Comprar los pasajes')).toBe(false)
  })

  it('leaves alone what is no longer there', () => {
    expect(applyOp([pasaporte], patch('nada', { done: true }))).toEqual([pasaporte])
  })
})

describe('deleting and «Deshacer»', () => {
  it('takes it away and brings it back as it was, with its number', () => {
    const tasks = applyOp([pasaporte, pasajes], { kind: 'delete', id: 'pasaporte' })
    expect(tasks).toEqual([pasajes])
    const back = applyOp(tasks, { kind: 'restore', task: pasaporte })
    expect(back.find((t) => t.id === 'pasaporte')).toEqual(pasaporte)
    expect(applyOp(back, { kind: 'restore', task: pasaporte })).toEqual(back)
  })

  it('does not bring back a pending title that is pending again meanwhile', () => {
    const again = task('otro', { title: 'Sacar el pasaporte' })
    expect(applyOp([again], { kind: 'restore', task: pasaporte })).toEqual([again])
  })
})

describe('the answer of the server', () => {
  const base = snapshot([pasaporte, pasajes])

  it('takes the numbers and topics the server gave, and its revision', () => {
    const op = add('Vender el carro')
    const sent = { ...task('nuevo-0', { number: 7, title: 'Vender el carro', topic: 'selling' }) }
    const response = { revision: 4, results: [{ task: sent, outcome: 'added' as const }] }
    const after = applyResponse(base, op, response)
    expect(after.revision).toBe(4)
    expect(after.tasks.map((t) => [t.id, t.number])).toEqual([
      ['pasaporte', 1],
      ['pasajes', 2],
      ['nuevo-0', 7],
    ])
    expect(inStep(base, op, response)).toBe(true)
    expect(inStep(base, op, { ...response, revision: 5 })).toBe(false)
  })

  it('expects no new revision when nothing changed', () => {
    const op = add('Sacar el pasaporte')
    const response = { revision: 3, results: [{ task: pasaporte, outcome: 'unchanged' as const }] }
    expect(inStep(base, op, response)).toBe(true)
    expect(inStep(base, { kind: 'delete', id: 'nada' }, { revision: 3 })).toBe(true)
    expect(inStep(base, { kind: 'delete', id: 'pasaporte' }, { revision: 4 })).toBe(true)
    expect(
      inStep(base, { kind: 'restore', task: pasaporte }, { revision: 3, task: pasaporte }),
    ).toBe(true)
  })

  it('replaces the task changed, and removes the one deleted', () => {
    const done = { ...pasaporte, doneAt: T1, doneBy: 'Ana', updatedAt: T1 }
    const op: TaskOp = { kind: 'patch', at: T1, by: 'Ana', id: 'pasaporte', patch: { done: true } }
    expect(applyResponse(base, op, { revision: 4, task: done }).tasks[0]).toEqual(done)
    expect(inStep(base, op, { revision: 4, task: done })).toBe(true)
    expect(applyResponse(base, { kind: 'delete', id: 'pasaporte' }, { revision: 4 }).tasks).toEqual(
      [pasajes],
    )
  })
})

describe('viewTasks', () => {
  it('splits what is pending, in order, from what is done', () => {
    const view = viewTasks([
      pasajes,
      task('b', { number: 5 }),
      task('a', { number: 4, important: true }),
      task('c', { number: 3, doneAt: T1 }),
    ])
    expect(view.pending.map((t) => t.id)).toEqual(['a', 'b'])
    expect(view.done.map((t) => t.id)).toEqual(['c', 'pasajes'])
    expect(view.total).toBe(4)
  })
})
