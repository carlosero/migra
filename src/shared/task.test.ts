import { describe, expect, it } from 'vitest'
import {
  addTasksBodySchema,
  cleanTitle,
  MAX_TASKS_PER_REQUEST,
  newTaskSchema,
  TITLE_MAX_LENGTH,
  taskPatchSchema,
} from './task'
import { titleKey } from './text'

const ID = '0b6e4f5a-6d1c-4f3e-9a51-2b7c8d9e0f12'

function message(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.success ? null : result.error?.issues[0]?.message
}

describe('titles', () => {
  it.each([
    ['  vender   el carro ', 'Vender el carro'],
    ['ñandú de peluche', 'Ñandú de peluche'],
    ['¿llamar al banco?', '¿llamar al banco?'],
    ['éxito', 'Éxito'],
    ['', ''],
  ])('cleans «%s» as «%s»', (input, expected) => {
    expect(cleanTitle(input)).toBe(expected)
  })

  it('keeps at most 120 characters, without cutting one in half', () => {
    expect([...cleanTitle(`${'a'.repeat(119)}🐕🐕`)]).toHaveLength(TITLE_MAX_LENGTH)
    expect(cleanTitle(`${'a'.repeat(119)}🐕🐕`).endsWith('🐕')).toBe(true)
  })

  it.each([
    ['Sacar el pasaporte', 'sacar el pasaporte'],
    ['  SACAR el PASAPORTE. ', 'sacar el pasaporte'],
    ['Pasaje a Bogotá', 'pasaje a bogota'],
    ['¡Vacunas!', 'vacunas'],
    ['...', ''],
  ])('the key of «%s» is «%s»', (title, key) => {
    expect(titleKey(title)).toBe(key)
  })
})

describe('what can be added', () => {
  it('cleans what comes and leaves out what does not', () => {
    const result = newTaskSchema.parse({
      id: ID,
      title: '  comprar   transportadoras ',
      notes: '  Medidas:\r\n60 × 40 cm  ',
      dueDate: '2027-01-15',
      labels: [' #allá ', 'Urgente'],
      important: true,
      topic: 'pets',
    })
    expect(result).toEqual({
      id: ID,
      title: 'Comprar transportadoras',
      notes: 'Medidas:\n60 × 40 cm',
      dueDate: '2027-01-15',
      labels: ['allá', 'Urgente'],
      important: true,
      topic: 'pets',
    })
  })

  it.each([
    [{ title: '' }, 'Escribe qué hay que hacer.'],
    [{ title: '   ' }, 'Escribe qué hay que hacer.'],
    [{ title: '¿?' }, 'El título necesita alguna letra o número.'],
    [{ title: 'a'.repeat(121) }, 'El título puede tener como mucho 120 caracteres.'],
    [{ title: 'uno\u0000dos' }, 'El texto lleva un carácter que no se puede guardar.'],
    [{ title: 'Algo', notes: 'x\u0000' }, 'El texto lleva un carácter que no se puede guardar.'],
    [
      { title: 'Algo', notes: 'x'.repeat(4001) },
      'Las notas pueden tener como mucho 4000 caracteres.',
    ],
    [{ title: 'Algo', topic: 'cats' }, 'Ese tema no existe.'],
    [{ title: 'Algo', dueDate: '2027-02-29' }, 'La fecha tiene que ser AAAA-MM-DD y existir.'],
    [{ title: 'Algo', dueDate: '15/01/2027' }, 'La fecha tiene que ser AAAA-MM-DD y existir.'],
    [{ title: 'Algo', labels: ['#'] }, 'Una etiqueta no puede quedar vacía.'],
    [
      { title: 'Algo', labels: ['a'.repeat(25)] },
      'Cada etiqueta puede tener como mucho 24 caracteres.',
    ],
    [
      { title: 'Algo', labels: ['a', 'b', 'c', 'd', 'e', 'f'] },
      'Como mucho 5 etiquetas por pendiente.',
    ],
    [{ title: 'Algo', id: 'no-es-un-uuid' }, 'El id del pendiente no es válido.'],
  ])('rejects %j', (input, expected) => {
    expect(message(newTaskSchema.safeParse(input))).toBe(expected)
  })

  it('accepts a leap day that exists', () => {
    expect(newTaskSchema.parse({ title: 'Algo', dueDate: '2028-02-29' }).dueDate).toBe('2028-02-29')
  })

  it('takes 1 to 50 at a time', () => {
    const many = Array.from({ length: MAX_TASKS_PER_REQUEST + 1 }, (_, i) => ({ title: `T${i}` }))
    expect(message(addTasksBodySchema.safeParse({ tasks: [] }))).toBe(
      'Añade al menos un pendiente.',
    )
    expect(message(addTasksBodySchema.safeParse({ tasks: many }))).toBe(
      'Como mucho 50 pendientes a la vez.',
    )
    expect(addTasksBodySchema.parse({ tasks: many.slice(1) }).tasks).toHaveLength(50)
  })
})

describe('what can change', () => {
  it('keeps only the fields that come', () => {
    expect(taskPatchSchema.parse({ done: true })).toEqual({ done: true })
    expect(taskPatchSchema.parse({ dueDate: null, title: ' otro ' })).toEqual({
      dueDate: null,
      title: 'Otro',
    })
    expect(taskPatchSchema.parse({})).toEqual({})
  })
})
