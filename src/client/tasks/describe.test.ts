import { describe, expect, it } from 'vitest'
import { makeTask } from '../test/householdServer'
import { taskName, whoAndWhen } from './describe'

describe('how a task is told', () => {
  it('names it by its number once it has one', () => {
    expect(taskName(makeTask(12, 'Vender el carro'))).toBe('#12 Vender el carro')
    expect(taskName({ number: null, title: 'Vender el carro' })).toBe('Vender el carro')
  })

  it.each([
    [{}, 'UTC', 'Apuntado por Ana el 3 dic'],
    [
      { doneAt: '2026-12-05T23:30:00.000Z', doneBy: 'Luis' },
      'UTC',
      'Apuntado por Ana el 3 dic · Hecho por Luis el 5 dic',
    ],
    // The day is the household's: half past eleven at night in UTC is the 6th further east.
    [
      { doneAt: '2026-12-05T23:30:00.000Z', doneBy: 'Luis' },
      'Europe/Madrid',
      'Apuntado por Ana el 3 dic · Hecho por Luis el 6 dic',
    ],
    // Accounts that no longer exist.
    [
      { createdBy: null, doneAt: '2026-12-05T10:00:00.000Z', doneBy: null },
      'UTC',
      'Apuntado el 3 dic · Hecho el 5 dic',
    ],
  ])('%j in %s', (fields, timeZone, text) => {
    expect(whoAndWhen(makeTask(1, 'Vender el carro', fields), timeZone)).toBe(text)
  })
})
