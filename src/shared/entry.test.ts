import { describe, expect, it } from 'vitest'
import { type ParsedEntry, parseEntry, splitEntries } from './entry'

// Monday.
const TODAY = '2026-12-07'

/** The only entry of a line. */
function one(text: string, today = TODAY, existingLabels?: readonly string[]): ParsedEntry {
  const entries = parseEntry(text, today, existingLabels)
  expect(entries).toHaveLength(1)
  return entries[0] as ParsedEntry
}

const LISTS: [string, string[]][] = [
  ['sacar el pasaporte', ['Sacar el pasaporte']],
  ['uno\ndos\r\ntres', ['Uno', 'Dos', 'Tres']],
  [
    '- vender la tele\n* vender el sofá\n• donar la ropa',
    ['Vender la tele', 'Vender el sofá', 'Donar la ropa'],
  ],
  ['1. llamar al banco\n2) cerrar la cuenta', ['Llamar al banco', 'Cerrar la cuenta']],
  [
    '[ ] reservar hotel\n[x] comprar maletas\n- [ ] cambiar dinero',
    ['Reservar hotel', 'Comprar maletas', 'Cambiar dinero'],
  ],
  ['– pagar la luz', ['Pagar la luz']],
  ['\n  \n- \n...\nalgo', ['Algo']],
  ['-5 grados en la bodega', ['-5 grados en la bodega']],
  ['2027 es el año', ['2027 es el año']],
]

describe('splitEntries', () => {
  it.each(LISTS)('reads %j as %j', (text, titles) => {
    expect(splitEntries(text)).toEqual(titles)
  })
})

describe('parseEntry', () => {
  it.each([
    ['Vender el carro #acá para el 15/1', 'Vender el carro', ['acá'], '2027-01-15'],
    ['Comprar pasajes antes del 20 de febrero', 'Comprar pasajes', [], '2027-02-20'],
    ['llamar al veterinario mañana', 'Llamar al veterinario', [], '2026-12-08'],
    ['Cita con el dentista el viernes #urgente', 'Cita con el dentista', ['urgente'], '2026-12-11'],
    ['Revisar 3/4 de las cajas', 'Revisar 3/4 de las cajas', [], null],
    ['Llamar al banco el 31/2', 'Llamar al banco el 31/2', [], null],
  ])('reads the example of the spec %j', (text, title, labels, dueDate) => {
    expect(parseEntry(text, TODAY)).toEqual([{ title, labels, dueDate }])
  })

  it.each(LISTS)('reads %j as splitEntries when it has no labels or dates', (text) => {
    expect(parseEntry(text, TODAY).map((entry) => entry.title)).toEqual(splitEntries(text))
  })

  it('reads one entry per line, without bullets or empty lines', () => {
    const text = [
      '- [ ] Vender el carro #acá para el 15/1',
      '* llamar al veterinario mañana',
      '',
      '   ',
      '1. Cita con el dentista el viernes #urgente',
      '2) revisar 3/4 de las cajas',
      '• #solo-etiquetas #urgente',
      '...',
      '[x] comprar pasajes antes del 20 de febrero',
    ].join('\r\n')
    expect(parseEntry(text, TODAY)).toEqual([
      { title: 'Vender el carro', labels: ['acá'], dueDate: '2027-01-15' },
      { title: 'Llamar al veterinario', labels: [], dueDate: '2026-12-08' },
      { title: 'Cita con el dentista', labels: ['urgente'], dueDate: '2026-12-11' },
      { title: 'Revisar 3/4 de las cajas', labels: [], dueDate: null },
      { title: 'Comprar pasajes', labels: [], dueDate: '2027-02-20' },
    ])
  })

  it.each(['', '\n \n', '- \n[ ]', '#urgente #acá', '... #urgente'])(
    'reads nothing in %j',
    (text) => {
      expect(parseEntry(text, TODAY)).toEqual([])
    },
  )

  describe('dates', () => {
    it.each([
      'Pagar la renta 15/1',
      'Pagar la renta el 15/1',
      'Pagar la renta para 15/1',
      'Pagar la renta para el 15/1',
      'Pagar la renta antes del 15/1',
      'Pagar la renta hasta el 15/1',
      'Pagar la renta PARA EL 15/1',
      'Pagar la renta Antes Del 15/1',
      'Pagar la renta   hasta   el\t15/1',
    ])('takes the date and its prefix out of %j', (text) => {
      expect(one(text)).toEqual({ title: 'Pagar la renta', labels: [], dueDate: '2027-01-15' })
    })

    it.each([
      ['hoy', '2026-12-07'],
      ['mañana', '2026-12-08'],
      ['pasado mañana', '2026-12-09'],
      ['para hoy', '2026-12-07'],
      ['para mañana', '2026-12-08'],
      ['para pasado mañana', '2026-12-09'],
      ['HOY', '2026-12-07'],
      ['MAÑANA', '2026-12-08'],
      ['manana', '2026-12-08'],
      ['mañana', '2026-12-08'],
      ['Pasado Mañana', '2026-12-09'],
    ])('«Llamar al banco %s» is for %s', (date, dueDate) => {
      expect(one(`Llamar al banco ${date}`)).toEqual({
        title: 'Llamar al banco',
        labels: [],
        dueDate,
      })
    })

    it.each([
      ['lunes', '2026-12-14'],
      ['martes', '2026-12-08'],
      ['miércoles', '2026-12-09'],
      ['miercoles', '2026-12-09'],
      ['jueves', '2026-12-10'],
      ['viernes', '2026-12-11'],
      ['sábado', '2026-12-12'],
      ['sabado', '2026-12-12'],
      ['domingo', '2026-12-13'],
      ['el lunes', '2026-12-14'],
      ['este lunes', '2026-12-14'],
      ['el próximo lunes', '2026-12-14'],
      ['próximo lunes', '2026-12-14'],
      ['proximo viernes', '2026-12-11'],
      ['este domingo', '2026-12-13'],
      ['para el próximo martes', '2026-12-08'],
      ['hasta el jueves', '2026-12-10'],
      ['antes del sábado', '2026-12-12'],
      ['ESTE SÁBADO', '2026-12-12'],
      ['El Próximo Miércoles', '2026-12-09'],
    ])('on Monday 2026-12-07, «Cita %s» is on %s', (date, dueDate) => {
      expect(one(`Cita ${date}`)).toEqual({ title: 'Cita', labels: [], dueDate })
    })

    it.each([
      ['lunes', '2026-12-14'],
      ['martes', '2026-12-15'],
      ['miércoles', '2026-12-16'],
      ['jueves', '2026-12-17'],
      ['viernes', '2026-12-18'],
      ['sábado', '2026-12-19'],
      ['domingo', '2026-12-20'],
      ['el domingo', '2026-12-20'],
      ['este domingo', '2026-12-20'],
      ['el próximo lunes', '2026-12-14'],
    ])('on Sunday 2026-12-13, «Cita %s» is on %s', (date, dueDate) => {
      expect(one(`Cita ${date}`, '2026-12-13')).toEqual({ title: 'Cita', labels: [], dueDate })
    })

    it.each([
      // Without a year, the next time it comes: today too.
      ['7/12', '2026-12-07'],
      ['07/12', '2026-12-07'],
      ['8/12', '2026-12-08'],
      ['6/12', '2027-12-06'],
      ['31/12', '2026-12-31'],
      ['1/1', '2027-01-01'],
      ['15/01', '2027-01-15'],
      ['3/4', '2027-04-03'],
      ['30/11', '2027-11-30'],
      // d/m/aa is 20aa, also if it has passed.
      ['15/1/27', '2027-01-15'],
      ['3/4/28', '2028-04-03'],
      ['31/12/30', '2030-12-31'],
      ['7/12/26', '2026-12-07'],
      ['1/2/26', '2026-02-01'],
      // d/m/aaaa
      ['15/1/2027', '2027-01-15'],
      ['15/01/2028', '2028-01-15'],
      ['31/12/2026', '2026-12-31'],
      ['1/2/2026', '2026-02-01'],
    ])('«Pagar la renta el %s» is for %s', (date, dueDate) => {
      expect(one(`Pagar la renta el ${date}`)).toEqual({
        title: 'Pagar la renta',
        labels: [],
        dueDate,
      })
    })

    it.each([
      ['15 de enero', '2027-01-15'],
      ['15 enero', '2027-01-15'],
      ['15 ene', '2027-01-15'],
      ['15 ene.', '2027-01-15'],
      ['15 de ene', '2027-01-15'],
      ['1 de febrero', '2027-02-01'],
      ['20 feb', '2027-02-20'],
      ['3 de marzo', '2027-03-03'],
      ['3 mar', '2027-03-03'],
      ['10 de abril', '2027-04-10'],
      ['10 abr', '2027-04-10'],
      ['5 de mayo', '2027-05-05'],
      ['5 may', '2027-05-05'],
      ['6 de junio', '2027-06-06'],
      ['6 jun', '2027-06-06'],
      ['7 de julio', '2027-07-07'],
      ['7 jul', '2027-07-07'],
      ['8 de agosto', '2027-08-08'],
      ['8 ago', '2027-08-08'],
      ['9 de septiembre', '2027-09-09'],
      ['9 de setiembre', '2027-09-09'],
      ['9 sept', '2027-09-09'],
      ['9 sep', '2027-09-09'],
      ['10 de octubre', '2027-10-10'],
      ['10 oct', '2027-10-10'],
      ['11 de noviembre', '2027-11-11'],
      ['11 nov', '2027-11-11'],
      ['24 de diciembre', '2026-12-24'],
      ['24 dic', '2026-12-24'],
      ['7 de diciembre', '2026-12-07'],
      ['6 de diciembre', '2027-12-06'],
      ['15 DE ENERO', '2027-01-15'],
      ['15 De Enero', '2027-01-15'],
      // With the year behind.
      ['15 de enero de 2028', '2028-01-15'],
      ['15 de enero del 2028', '2028-01-15'],
      ['15 de enero 2028', '2028-01-15'],
      ['15 ene 2028', '2028-01-15'],
      ['15 ene. 2028', '2028-01-15'],
      ['1 de febrero de 2026', '2026-02-01'],
    ])('«Renovar el seguro %s» is for %s', (date, dueDate) => {
      expect(one(`Renovar el seguro ${date}`)).toEqual({
        title: 'Renovar el seguro',
        labels: [],
        dueDate,
      })
    })

    it.each([
      ['29/2', TODAY, '2028-02-29'],
      ['29 de febrero', TODAY, '2028-02-29'],
      ['29/2/28', TODAY, '2028-02-29'],
      ['29/2/2028', TODAY, '2028-02-29'],
      ['29/2', '2028-02-28', '2028-02-29'],
      ['29/2', '2028-02-29', '2028-02-29'],
      ['29/2', '2028-03-01', '2032-02-29'],
      // 2100 is not a leap year: eight years ahead.
      ['29/2', '2096-03-01', '2104-02-29'],
    ])('«Pagar el seguro el %s» on %s is for %s', (date, today, dueDate) => {
      expect(one(`Pagar el seguro el ${date}`, today)).toEqual({
        title: 'Pagar el seguro',
        labels: [],
        dueDate,
      })
    })

    it.each([
      ['el 2/1', '2027-01-02'],
      ['el lunes', '2027-01-04'],
      ['el domingo', '2027-01-03'],
      ['el miércoles', '2027-01-06'],
      ['mañana', '2026-12-31'],
      ['pasado mañana', '2027-01-01'],
      ['el 31/12', '2026-12-31'],
      ['el 30/12', '2026-12-30'],
      ['el 29/12', '2027-12-29'],
      ['el 1 de enero', '2027-01-01'],
    ])('on Wednesday 2026-12-30, «Pagar la renta %s» is for %s', (date, dueDate) => {
      expect(one(`Pagar la renta ${date}`, '2026-12-30')).toEqual({
        title: 'Pagar la renta',
        labels: [],
        dueDate,
      })
    })

    it.each([
      '31/2',
      '30/2',
      '31/4',
      '32/1',
      '0/5',
      '15/0',
      '15/13',
      '29/2/2027',
      '29/2/27',
      '30 de febrero',
      '31 de abril',
      '32 de enero',
      '0 de mayo',
      '31 de abril de 2027',
    ])('leaves the impossible «el %s» in the title', (date) => {
      const text = `Llamar al banco el ${date}`
      expect(one(text)).toEqual({ title: text, labels: [], dueDate: null })
    })

    it.each([
      'Llamar al banco el 15',
      'Llamar al banco en enero',
      'Llamar al banco el 15-1',
      'Llamar al banco el 15.1',
      'Llamar al banco el 115/1',
      'Llamar al banco el 15/1/202',
      'Llamar al banco el 15/1/0027',
      'Llamar al banco el 15 de enero de 28',
      'Llamar al banco la semana que viene',
      'Llamar al banco mañanita',
      'Comprar 2 cajas',
      // Spanish only.
      'Call the bank tomorrow',
      'Pay the rent on monday',
      // Not at the end.
      'Llamar al banco el lunes por la tarde',
      'Mañana llamar al banco',
      'Pagar el 15/1 la renta',
      // Tied to the title by a word that would be left hanging.
      'Pagar la cuota del 20 de febrero',
      'Confirmar el vuelo del 15/1',
      'Cambiar el turno del 15 al 20 de enero',
      'Llamar al banco hoy o mañana',
      'Llamar al banco y al seguro hoy y mañana',
      'Pagar la renta hasta mañana',
      'Preguntar por el lunes',
    ])('finds no date in %j', (text) => {
      expect(one(text)).toEqual({ title: text, labels: [], dueDate: null })
    })

    it.each([
      ['mañana', 'Mañana'],
      ['pasado mañana', 'Pasado mañana'],
      ['el viernes', 'El viernes'],
      ['para el 15/1', 'Para el 15/1'],
      ['15 de enero de 2028', '15 de enero de 2028'],
      ['- hoy', 'Hoy'],
      ['... mañana', '... mañana'],
    ])('keeps %j as the title when nothing else is left', (text, title) => {
      expect(one(text)).toEqual({ title, labels: [], dueDate: null })
    })

    it('keeps the date as the title when only labels are left besides it', () => {
      expect(one('#urgente mañana')).toEqual({
        title: 'Mañana',
        labels: ['urgente'],
        dueDate: null,
      })
    })

    it.each([
      // A period after the date ends the sentence, and stays.
      ['Llamar al banco mañana.', 'Llamar al banco.', [], '2026-12-08'],
      ['Llamar mañana #urgente.', 'Llamar.', ['urgente'], '2026-12-08'],
      // What the date leaves hanging goes.
      ['Llamar al banco, mañana', 'Llamar al banco', [], '2026-12-08'],
      ['Llamar al banco; mañana', 'Llamar al banco', [], '2026-12-08'],
      ['Pagar la luz - antes del 15/1', 'Pagar la luz', [], '2027-01-15'],
      ['Pagar la luz – el viernes', 'Pagar la luz', [], '2026-12-11'],
      ['Pagar la luz: el viernes', 'Pagar la luz', [], '2026-12-11'],
      ['Vender el carro, mañana #acá', 'Vender el carro', ['acá'], '2026-12-08'],
    ])('reads the punctuation of %j', (text, title, labels, dueDate) => {
      expect(one(text)).toEqual({ title, labels, dueDate })
    })

    it('cuts a long title to 120 characters, once the date is out', () => {
      const entry = one(`averiguar${' requisitos'.repeat(12)} mañana`)
      expect(entry).toEqual({
        title: `Averiguar${' requisitos'.repeat(10)}`,
        labels: [],
        dueDate: '2026-12-08',
      })
      expect(entry.title.length).toBeLessThanOrEqual(120)
    })
  })

  describe('labels', () => {
    it.each([
      ['#urgente llamar al banco', 'Llamar al banco', ['urgente']],
      ['Llamar #urgente al banco', 'Llamar al banco', ['urgente']],
      ['Llamar al banco #urgente', 'Llamar al banco', ['urgente']],
      [
        '#acá Vender el carro #urgente #averiguar',
        'Vender el carro',
        ['acá', 'urgente', 'averiguar'],
      ],
      // Repeated, with other capitals or accents: the first one written.
      ['Vender el carro #acá #ACÁ #Aca #a_ca', 'Vender el carro', ['acá']],
      ['Vender el carro #ALLÁ #allá', 'Vender el carro', ['ALLÁ']],
      ['Etiquetas #para-llevar #mi_caja #v2.0', 'Etiquetas', ['para-llevar', 'mi_caja', 'v2.0']],
      ['Llamar #2b', 'Llamar', ['2b']],
      ['Vender el carro #acá', 'Vender el carro', ['acá']],
      // #12 is a task's number.
      ['Revisar el pendiente #12', 'Revisar el pendiente #12', []],
      ['Revisar #12 y #13 #urgente', 'Revisar #12 y #13', ['urgente']],
      // The period at its end is not the label's: it stays in the sentence.
      ['Vender el carro #acá.', 'Vender el carro.', ['acá']],
      ['Vender el carro #acá. Después, la moto', 'Vender el carro. Después, la moto', ['acá']],
      ['#acá. Vender el carro', 'Vender el carro', ['acá']],
      // Punctuation after it stays; what it leaves hanging goes.
      ['Vender el carro #acá, y la moto #allá', 'Vender el carro, y la moto', ['acá', 'allá']],
      ['Vender el carro #acá!', 'Vender el carro!', ['acá']],
      ['Vender el carro, #acá', 'Vender el carro', ['acá']],
      ['#urgente: llamar al banco', 'Llamar al banco', ['urgente']],
      // At most 24 characters, and the first five; all of them leave the title.
      ['Mudanza #documentosdelamudanzaenorden', 'Mudanza', ['documentosdelamudanzaeno']],
      [
        'Tarea #uno #dos #tres #cuatro #cinco #seis',
        'Tarea',
        ['uno', 'dos', 'tres', 'cuatro', 'cinco'],
      ],
      [
        'Tarea #uno #UNO #dos #tres #cuatro #cinco #seis',
        'Tarea',
        ['uno', 'dos', 'tres', 'cuatro', 'cinco'],
      ],
      // Not labels.
      ['Leer https://example.com/guia#requisitos', 'Leer https://example.com/guia#requisitos', []],
      ['Aprender C#', 'Aprender C#', []],
      ['Llamar # urgente', 'Llamar # urgente', []],
    ])('takes the labels out of %j', (text, title, labels) => {
      expect(one(text)).toEqual({ title, labels, dueDate: null })
    })

    it('takes the labels out before looking for the date', () => {
      expect(one('Llamar #mañana')).toEqual({ title: 'Llamar', labels: ['mañana'], dueDate: null })
      expect(one('Pagar el #urgente 15/1')).toEqual({
        title: 'Pagar',
        labels: ['urgente'],
        dueDate: '2027-01-15',
      })
    })

    it('uses the form of the labels the household already has', () => {
      expect(one('Vender el carro #aca #URGENTE', TODAY, ['Acá', 'urgente'])).toEqual({
        title: 'Vender el carro',
        labels: ['Acá', 'urgente'],
        dueDate: null,
      })
    })

    it('uses, in the next lines, the form of a label written in an earlier one', () => {
      const entries = parseEntry('Vender el carro #Allá\nVender la moto #alla #urgente', TODAY, [
        'URGENTE',
      ])
      expect(entries.map((entry) => entry.labels)).toEqual([['Allá'], ['Allá', 'URGENTE']])
    })

    it('does not count the labels of a line that is left out', () => {
      expect(parseEntry('#Allá\nVender la moto #alla', TODAY)).toEqual([
        { title: 'Vender la moto', labels: ['alla'], dueDate: null },
      ])
    })
  })
})
