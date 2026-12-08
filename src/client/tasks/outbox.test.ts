import { describe, expect, it } from 'vitest'
import type { HouseholdSnapshot } from '../../shared/household'
import { makeTask } from '../test/householdServer'
import { memoryStorage } from '../test/storage'
import { type Queued, readSaved, saveBase, saveQueue, waitingChanges } from './outbox'

const T0 = '2026-12-07T12:00:00.000Z'

const pasaporte = makeTask(1, 'Sacar el pasaporte', {
  topic: 'legal',
  dueDate: '2027-01-15',
  labels: ['Acá'],
  important: true,
})

const base: HouseholdSnapshot = {
  revision: 4,
  household: {
    id: 'hogar-1',
    name: 'Nuestra mudanza',
    moveDate: '2027-03-01',
    context: 'De acá para allá.',
    timezone: 'America/Bogota',
  },
  members: [{ id: 'cuenta-de-ana', name: 'Ana' }],
  tasks: [pasaporte],
}

const queue: Queued[] = [
  {
    seq: 1,
    op: {
      kind: 'add',
      at: T0,
      by: 'Ana',
      entries: [
        { id: 'b', title: 'Vender el carro', guess: 'selling' },
        { id: 'c', title: 'Comprar los pasajes', labels: ['Allá'], dueDate: '2027-02-01' },
      ],
    },
  },
  { seq: 2, op: { kind: 'patch', at: T0, by: null, id: pasaporte.id, patch: { done: true } } },
  { seq: 3, op: { kind: 'patch', at: T0, by: 'Ana', id: 'b', patch: { dueDate: null } } },
  { seq: 4, op: { kind: 'delete', id: pasaporte.id } },
  { seq: 5, op: { kind: 'restore', task: pasaporte } },
]

describe('the household kept on the device', () => {
  it('keeps the copy of the household and the changes waiting, per account', () => {
    const storage = memoryStorage()
    expect(readSaved(storage, 'ana')).toBeNull()

    saveBase(storage, 'ana', base)
    saveQueue(storage, 'ana', queue)
    expect(readSaved(storage, 'ana')).toEqual({ base, queue })
    expect(readSaved(storage, 'luis')).toBeNull()
    expect(Object.keys(storage.contents())).toEqual([
      'migra:v1:ana:household',
      'migra:v1:ana:outbox',
    ])
  })

  it('keeps the changes even without a copy of the household', () => {
    const storage = memoryStorage()
    saveQueue(storage, 'ana', queue)
    expect(readSaved(storage, 'ana')).toEqual({ base: null, queue })
    saveQueue(storage, 'ana', [])
    expect(readSaved(storage, 'ana')).toBeNull()
  })

  it('leaves aside what does not look right', () => {
    const storage = memoryStorage({
      'migra:v1:ana:household': { ...base, revision: -1 },
      'migra:v1:ana:outbox': [{ seq: 1, op: { kind: 'sell', id: 'a' } }],
      'migra:v1:luis:household': { ...base, tasks: [{ ...pasaporte, topic: 'bakery' }] },
      'migra:v1:eva:household': { ...base, tasks: [{ ...pasaporte, number: 0 }] },
      'migra:v1:eva:outbox': [{ seq: 1, op: { kind: 'patch', at: T0, id: 'a', patch: {} } }],
    })
    expect(readSaved(storage, 'ana')).toBeNull()
    expect(readSaved(storage, 'luis')).toBeNull()
    expect(readSaved(storage, 'eva')).toBeNull()
    storage.setItem('migra:v1:ana:outbox', 'no es JSON')
    expect(readSaved(storage, 'ana')).toBeNull()
  })

  it('drops what it does not know of what was kept', () => {
    const storage = memoryStorage({
      'migra:v1:ana:household': { ...base, extra: 'x' },
      'migra:v1:ana:outbox': [{ seq: 1, op: { kind: 'delete', id: 'a', extra: 'x' } }],
    })
    expect(readSaved(storage, 'ana')).toEqual({
      base,
      queue: [{ seq: 1, op: { kind: 'delete', id: 'a' } }],
    })
  })

  it('works without storage, keeping nothing', () => {
    saveBase(null, 'ana', base)
    saveQueue(null, 'ana', queue)
    expect(readSaved(null, 'ana')).toBeNull()
  })
})

describe('waitingChanges', () => {
  it.each([
    [[], 0],
    [queue.slice(0, 1), 2],
    [queue, 6],
    [queue.slice(3), 2],
  ] as const)('counts %#: each task added and each change', (waiting, count) => {
    expect(waitingChanges(waiting)).toBe(count)
  })
})
