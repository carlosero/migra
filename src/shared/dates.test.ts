import { describe, expect, it } from 'vitest'
import { shortDay } from './dates'

describe('shortDay', () => {
  it.each([
    ['2026-12-03T15:00:00.000Z', 'UTC', '3 dic'],
    ['2026-12-04T02:00:00.000Z', 'America/Bogota', '3 dic'],
    ['2026-12-31T23:30:00.000Z', 'Europe/Madrid', '1 ene'],
    ['2027-01-01T03:00:00.000Z', 'America/Lima', '31 dic'],
    ['2026-12-03T15:00:00.000Z', 'Marte/Olimpo', '3 dic'],
  ])('%s in %s is «%s»', (iso, zone, expected) => {
    expect(shortDay(iso, zone)).toBe(expected)
  })
})
