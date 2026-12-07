import { describe, expect, it } from 'vitest'
import { canonicalTimeZone, householdTag } from './household'

describe('canonicalTimeZone', () => {
  it.each([
    ['Europe/Madrid', 'Europe/Madrid'],
    ['America/Bogota', 'America/Bogota'],
    ['  America/Lima ', 'America/Lima'],
    ['europe/madrid', 'Europe/Madrid'],
    ['UTC', 'UTC'],
  ])('accepts %s as %s', (value, expected) => {
    expect(canonicalTimeZone(value)).toBe(expected)
  })

  it.each([
    undefined,
    null,
    42,
    '',
    'Mars/Olympus',
    '+05:00',
    'Europe/Madrid; DROP',
    'a'.repeat(80),
  ])('rejects %s', (value) => {
    expect(canonicalTimeZone(value)).toBeNull()
  })
})

describe('householdTag', () => {
  it('names the household and its revision, quoted as an ETag', () => {
    expect(householdTag('h-1', 7)).toBe('"h-1.7"')
    expect(householdTag('h-1', 7)).not.toBe(householdTag('h-2', 7))
  })
})
