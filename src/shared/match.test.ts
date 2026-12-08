import { describe, expect, it } from 'vitest'
import { findTask, findTasks, findTopic, matchesQuery, queryMatcher, type TaskMatch } from './match'
import type { Task } from './task'

function task(number: number, title: string, fields: Partial<Task> = {}): Task {
  return {
    id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
    number,
    title,
    topic: 'other',
    notes: '',
    dueDate: null,
    important: false,
    labels: [],
    doneAt: null,
    doneBy: null,
    createdBy: 'Ana',
    createdAt: '2026-12-03T10:00:00.000Z',
    updatedAt: '2026-12-03T10:00:00.000Z',
    ...fields,
  }
}

const done = { doneAt: '2026-12-05T10:00:00.000Z', doneBy: 'Ana' }
const pending = (candidate: Task) => candidate.doneAt === null

/** What a match says, by number: 12, [12, 13] or null. */
function numbers(match: TaskMatch): number | (number | null)[] | null {
  if (match.kind === 'found') return match.task.number
  if (match.kind === 'ambiguous') return match.candidates.map((candidate) => candidate.number)
  return null
}

describe('findTask: what a reference given by Claude means among the tasks', () => {
  const tasks = [
    task(3, 'Comprar los pasajes', done),
    task(7, 'Vender el carro'),
    task(9, 'Certificado de salud de los perros'),
    task(12, 'Comprar los pasajes'),
    task(14, 'Vender la bicicleta'),
    task(15, 'Vender el sofá'),
    task(21, '¡Pasaportes, ya!'),
  ]

  it.each([
    ['12', 12],
    ['#12', 12],
    ['  # 7 ', 7],
    ['3', 3],
    ['99', null],
    ['0', null],
  ])('«%s» is the number: %s', (ref, expected) => {
    expect(numbers(findTask(tasks, ref))).toEqual(expected)
  })

  it.each([
    ['vender el carro', 7],
    ['VENDER EL CARRO.', 7],
    ['pasaportes ya', 21],
    ['certificado de salud de los perros', 9],
  ])('«%s» is the same title: #%s', (ref, expected) => {
    expect(numbers(findTask(tasks, ref))).toEqual(expected)
  })

  it.each([
    ['carro', 7],
    ['perros salud', 9],
    ['bicicleta', 14],
    ['sofa', 15],
  ])('«%s» has every word of only one: #%s', (ref, expected) => {
    expect(numbers(findTask(tasks, ref))).toEqual(expected)
  })

  it('chooses none when several fit, and says which', () => {
    expect(numbers(findTask(tasks, 'vender'))).toEqual([7, 14, 15])
    expect(numbers(findTask(tasks, 'pasajes'))).toEqual([3, 12])
  })

  it('keeps the ones that `prefer` keeps: the pending one, to mark it as done', () => {
    expect(numbers(findTask(tasks, 'comprar los pasajes', pending))).toBe(12)
    expect(numbers(findTask(tasks, 'pasajes', pending))).toBe(12)
    // Several pending: still ambiguous, among the pending ones.
    expect(numbers(findTask(tasks, 'vender', pending))).toEqual([7, 14, 15])
    // None of them pending: ambiguous among them all.
    const bothDone = [task(3, 'Comprar los pasajes', done), task(4, 'Comprar los pasajes', done)]
    expect(numbers(findTask(bothDone, 'pasajes', pending))).toEqual([3, 4])
  })

  it('prefers the same title over the ones that contain its words', () => {
    const list = [...tasks, task(30, 'Vender')]
    expect(numbers(findTask(list, 'vender'))).toBe(30)
  })

  it.each(['', '   ', '¡!', 'pasajes de avión', 'gato'])('finds nothing for «%s»', (ref) => {
    expect(findTask(tasks, ref)).toEqual({ kind: 'not_found' })
  })
})

describe('findTasks: several references, for a change that is all or nothing', () => {
  const tasks = [
    task(3, 'Comprar los pasajes', done),
    task(7, 'Vender el carro'),
    task(12, 'Comprar los pasajes'),
    task(14, 'Vender la bicicleta'),
  ]

  it('finds each once, in the order named', () => {
    const { found, unresolved } = findTasks(tasks, ['carro', '#12', '7', 'bicicleta'], pending)
    expect(found.map((one) => one.number)).toEqual([7, 12, 14])
    expect(unresolved).toEqual([])
  })

  it('says which found none and which found several, with the candidates', () => {
    const { found, unresolved } = findTasks(tasks, [' gato ', 'vender', '12', '99'])
    expect(found.map((one) => one.number)).toEqual([12])
    expect(
      unresolved.map(({ ref, match }) => [
        ref,
        match.kind,
        match.kind === 'ambiguous' ? match.candidates.map((one) => one.number) : [],
      ]),
    ).toEqual([
      ['gato', 'not_found', []],
      ['vender', 'ambiguous', [7, 14]],
      ['99', 'not_found', []],
    ])
  })

  it('keeps the ones `prefer` keeps among several', () => {
    const { found } = findTasks(tasks, ['pasajes'], pending)
    expect(found.map((one) => one.number)).toEqual([12])
    const back = findTasks(tasks, ['pasajes'], (candidate) => candidate.doneAt !== null)
    expect(back.found.map((one) => one.number)).toEqual([3])
  })
})

describe('matchesQuery: the search of the app and of list_tasks', () => {
  const notes = task(5, 'Certificado de salud', {
    notes: 'Pedir cita en el veterinario',
    labels: ['urgente', 'Allá'],
  })

  it.each([
    ['', true],
    ['#5', true],
    ['5', true],
    ['#6', false],
    ['veterinario', true],
    ['SALUD cita', true],
    ['salud gato', false],
    ['#urg', true],
    ['#alla', true],
    ['#casa', false],
  ])('«%s» → %s', (query, expected) => {
    expect(matchesQuery(notes, query)).toBe(expected)
  })

  it('does not take a task still without a number for a bare number', () => {
    const fresh = task(0, 'Llamar al banco 7 veces', { number: null })
    expect(matchesQuery(fresh, '5')).toBe(false)
    expect(matchesQuery(fresh, '7')).toBe(true)
    expect(matchesQuery(fresh, '#7')).toBe(false)
  })

  it('reads the query once for a whole list', () => {
    const list = [notes, task(6, 'Vender el carro', { labels: ['urgente'] }), task(7, 'Salud')]
    expect(list.filter(queryMatcher('salud')).map((one) => one.number)).toEqual([5, 7])
    expect(list.filter(queryMatcher('#urg')).map((one) => one.number)).toEqual([5, 6])
    expect(list.filter(queryMatcher('  ')).map((one) => one.number)).toEqual([5, 6, 7])
  })
})

describe('findTopic: a topic by its id or its name', () => {
  it.each([
    ['legal', 'legal'],
    ['Legales', 'legal'],
    ['dinero', 'money'],
    ['money', 'money'],
    ['Salud', 'health'],
    ['mascota', 'pets'],
    ['MASCOTAS', 'pets'],
    ['pets', 'pets'],
    ['pet', 'pets'],
    ['Ventas', 'selling'],
    ['venta', 'selling'],
    ['Envíos', 'shipping'],
    ['envios', 'shipping'],
    ['envio', 'shipping'],
    ['viaje', 'travel'],
    ['Viajes', 'travel'],
    ['casa', 'home'],
    ['home', 'home'],
    ['compras', 'shopping'],
    ['Compra', 'shopping'],
    ['otros', 'other'],
    ['Otro', 'other'],
    ['  salud ', 'health'],
  ])('«%s» is %s', (text, expected) => {
    expect(findTopic(text)).toBe(expected)
  })

  it.each(['', 'trámites', 'perros', 'ropa', 'legal dinero'])('«%s» is no topic', (text) => {
    expect(findTopic(text)).toBeNull()
  })
})
