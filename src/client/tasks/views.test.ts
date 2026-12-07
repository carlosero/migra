import { describe, expect, it } from 'vitest'
import { makeTask } from '../test/householdServer'
import {
  byDate,
  byTopic,
  filterTasks,
  householdLabels,
  isFiltering,
  matchesQuery,
  NO_FILTER,
  suggestLabels,
} from './views'

describe('the list by topic', () => {
  it('goes topic by topic in their order, leaving out the empty ones', () => {
    const sections = byTopic([
      makeTask(1, 'Comprar un colchón', { topic: 'shopping' }),
      makeTask(2, 'Vacunas de los perros', { topic: 'pets' }),
      makeTask(3, 'Apostillar los títulos', { topic: 'legal' }),
      makeTask(4, 'Certificado de salud', { topic: 'pets', important: true }),
      makeTask(5, 'Microchip', { topic: 'pets', doneAt: '2026-12-05T10:00:00.000Z' }),
    ])
    expect(
      sections.map((s) => [s.label, s.pending.map((t) => t.number), s.done.map((t) => t.number)]),
    ).toEqual([
      ['Legal', [3], []],
      ['Mascotas', [4, 2], [5]],
      ['Compras', [1], []],
    ])
  })

  it('keeps a topic whose tasks are all done, for its «Hechos»', () => {
    const [section] = byTopic([
      makeTask(1, 'Microchip', { topic: 'pets', doneAt: '2026-12-05T10:00:00.000Z' }),
    ])
    expect(section).toMatchObject({ topic: 'pets', pending: [], done: [{ number: 1 }] })
  })
})

describe('labels', () => {
  const tasks = [
    makeTask(2, 'B', { labels: ['urgente', 'ACÁ'], createdAt: '2026-12-04T10:00:00.000Z' }),
    makeTask(1, 'A', { labels: ['acá'], createdAt: '2026-12-03T10:00:00.000Z' }),
    makeTask(3, 'C', {
      labels: ['allá'],
      createdAt: '2026-12-05T10:00:00.000Z',
      doneAt: '2026-12-06T10:00:00.000Z',
    }),
  ]

  it('are the household’s, each once and as written first, done tasks too', () => {
    expect(householdLabels(tasks)).toEqual(['acá', 'urgente', 'allá'])
  })

  it('are suggested by how they start, leaving out those the task has', () => {
    const all = householdLabels(tasks)
    expect(suggestLabels(all, '', [])).toEqual(['acá', 'urgente', 'allá'])
    expect(suggestLabels(all, 'A', [])).toEqual(['acá', 'allá'])
    expect(suggestLabels(all, '#urg', [])).toEqual(['urgente'])
    expect(suggestLabels(all, 'a', ['Acá'])).toEqual(['allá'])
    expect(suggestLabels(all, 'x', [])).toEqual([])
    expect(suggestLabels(all, '', [], 2)).toEqual(['acá', 'urgente'])
  })
})

describe('the list by date', () => {
  // A Monday.
  const TODAY = '2026-12-07'

  it('has only what is pending, in its groups: «Esta semana» goes from tomorrow to Sunday', () => {
    const sections = byDate(
      [
        makeTask(1, 'Sin fecha'),
        makeTask(2, 'El lunes que viene', { dueDate: '2026-12-14' }),
        makeTask(3, 'El domingo', { dueDate: '2026-12-13' }),
        makeTask(4, 'Hoy', { dueDate: TODAY }),
        makeTask(5, 'Atrasado', { dueDate: '2026-12-05' }),
        makeTask(6, 'Hecho', { dueDate: TODAY, doneAt: '2026-12-06T10:00:00.000Z' }),
        makeTask(7, 'Mañana', { dueDate: '2026-12-08' }),
      ],
      TODAY,
    )
    expect(sections.map((s) => [s.group, s.label, s.tasks.map((t) => t.number)])).toEqual([
      ['overdue', 'Atrasados', [5]],
      ['today', 'Hoy', [4]],
      ['week', 'Esta semana', [7, 3]],
      ['later', 'Más adelante', [2]],
      ['none', 'Sin fecha', [1]],
    ])
  })

  it('goes by date in each group; on the same day, important first, then by number', () => {
    const [week] = byDate(
      [
        makeTask(9, 'B', { dueDate: '2026-12-10' }),
        makeTask(3, 'C', { dueDate: '2026-12-10' }),
        makeTask(8, 'A', { dueDate: '2026-12-10', important: true }),
        makeTask(1, 'D', { dueDate: '2026-12-12' }),
        makeTask(2, 'E', { dueDate: '2026-12-09' }),
      ],
      TODAY,
    )
    expect(week?.tasks.map((t) => t.number)).toEqual([2, 8, 3, 9, 1])
  })

  it('leaves out the groups with nothing, and everything when all is done', () => {
    expect(byDate([makeTask(1, 'A', { doneAt: '2026-12-06T10:00:00.000Z' })], TODAY)).toEqual([])
  })
})

describe('searching and filtering', () => {
  const tasks = [
    makeTask(1, 'Apostillar los títulos', { topic: 'legal', doneAt: '2026-12-05T10:00:00.000Z' }),
    makeTask(2, 'Vender el carro', { topic: 'selling', labels: ['Acá'] }),
    makeTask(12, 'Renovar los pasaportes', { topic: 'legal', labels: ['allá', 'urgente'] }),
    makeTask(112, 'Pagar 12 meses de seguro', { notes: 'Llamar a la aseguradora ANTES' }),
  ]
  const found = (query: string, label: string | null = null) =>
    filterTasks(tasks, { query, label }).map((t) => t.number)

  it.each([
    ['#12', [12]],
    ['  #112 ', [112]],
    ['12', [12, 112]],
    ['titulos', [1]],
    ['TÍTULO', [1]],
    ['vender carro', [2]],
    ['carro vender', [2]],
    ['aseguradora antes', [112]],
    ['pasaportes urgente', [12]],
    ['aca', [2]],
    ['#ac', [2]],
    ['#ALL', [12]],
    ['#', [1, 2, 12, 112]],
    ['', [1, 2, 12, 112]],
    ['  ', [1, 2, 12, 112]],
    ['¿?', [1, 2, 12, 112]],
    ['#99', []],
    ['mudanza', []],
  ])('%j finds %j', (query, numbers) => {
    expect(found(query)).toEqual(numbers)
  })

  it('takes a label by its key, also with a search', () => {
    expect(found('', 'urgente')).toEqual([12])
    expect(found('', 'aca')).toEqual([2])
    expect(found('carro', 'aca')).toEqual([2])
    expect(found('pasaportes', 'aca')).toEqual([])
  })

  it('says when it filters', () => {
    expect(isFiltering(NO_FILTER)).toBe(false)
    expect(isFiltering({ query: '   ', label: null })).toBe(false)
    expect(isFiltering({ query: 'a', label: null })).toBe(true)
    expect(isFiltering({ query: '', label: 'aca' })).toBe(true)
    expect(matchesQuery(makeTask(5, 'Algo'), '#5')).toBe(true)
  })
})
