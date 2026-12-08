import { describe, expect, it } from 'vitest'
import { appendParagraph } from './text'

describe('appendParagraph: what Claude adds at the end of the notes or the context', () => {
  it.each([
    ['', 'Llamar el lunes.', 'Llamar el lunes.'],
    ['Cita el 12.', 'Llevar fotos.', 'Cita el 12.\n\nLlevar fotos.'],
    ['Cita el 12.\n\n', '  Llevar fotos. \n', 'Cita el 12.\n\nLlevar fotos.'],
    ['  Cita el 12.', 'Llevar fotos.', '  Cita el 12.\n\nLlevar fotos.'],
    ['Cita el 12.', '   ', 'Cita el 12.'],
    ['', '', ''],
  ])('«%s» + «%s» → «%s»', (text, extra, expected) => {
    expect(appendParagraph(text, extra)).toBe(expected)
  })
})
