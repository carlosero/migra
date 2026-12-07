import { describe, expect, it } from 'vitest'
import { makeTask } from '../test/householdServer'
import { byTopic, householdLabels, suggestLabels } from './views'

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
