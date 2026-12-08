import { describe, expect, it } from 'vitest'
import {
  CONTEXT_MAX_LENGTH,
  canonicalTimeZone,
  householdPatchSchema,
  householdTag,
} from './household'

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

describe('householdPatchSchema', () => {
  const parse = (body: unknown) => householdPatchSchema.safeParse(body)
  const errorOf = (body: unknown) => parse(body).error?.issues[0]?.message

  it.each([
    [{}, {}],
    [{ name: '  Casa   nueva ' }, { name: 'Casa nueva' }],
    [{ timezone: 'europe/madrid' }, { timezone: 'Europe/Madrid' }],
    [{ moveDate: '2027-03-01' }, { moveDate: '2027-03-01' }],
    [{ moveDate: null }, { moveDate: null }],
    [{ context: '  De acá\r\na allá.  ' }, { context: 'De acá\na allá.' }],
    [{ context: '' }, { context: '' }],
    [{ context: 'ñ'.repeat(CONTEXT_MAX_LENGTH) }, { context: 'ñ'.repeat(CONTEXT_MAX_LENGTH) }],
    [{ name: '🏠'.repeat(60) }, { name: '🏠'.repeat(60) }],
  ])('accepts %j as %j', (body, expected) => {
    expect(parse(body).data).toEqual(expected)
  })

  it.each([
    [{ name: '   ' }, 'Escribe un nombre para el hogar.'],
    [{ name: 'a'.repeat(61) }, 'El nombre puede tener como mucho 60 caracteres.'],
    [{ name: 'Casa\u0000' }, 'El texto lleva un carácter que no se puede guardar.'],
    [{ timezone: 'Mars/Olympus' }, 'Esa zona horaria no existe.'],
    [{ timezone: '' }, 'Esa zona horaria no existe.'],
    [{ moveDate: '2027-02-30' }, 'La fecha tiene que ser AAAA-MM-DD y existir.'],
    [{ moveDate: '1/3/2027' }, 'La fecha tiene que ser AAAA-MM-DD y existir.'],
    [
      { context: 'a'.repeat(CONTEXT_MAX_LENGTH + 1) },
      '«Sobre la mudanza» puede tener como mucho 4000 caracteres.',
    ],
  ])('rejects %j: «%s»', (body, message) => {
    expect(errorOf(body)).toBe(message)
  })
})
