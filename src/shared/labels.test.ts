import { describe, expect, it } from 'vitest'
import { cleanLabels, cleanLabelsWith, labelForms, labelKey, uniqueLabels } from './labels'

describe('labelKey', () => {
  it.each([
    ['Acá', 'aca'],
    ['aca', 'aca'],
    ['ACÁ', 'aca'],
    ['a cá', 'aca'],
    ['  allá  ', 'alla'],
    ['Para llevar', 'parallevar'],
    ['para-llevar', 'parallevar'],
    ['para_llevar', 'parallevar'],
    ['Para.Llevar', 'parallevar'],
    ['#urgente', 'urgente'],
    ['¡Urgente!', 'urgente'],
    ['Averiguar 2027', 'averiguar2027'],
    ['2027', '2027'],
    ['!!!', ''],
    ['', ''],
  ])('%j → %j', (label, key) => {
    expect(labelKey(label)).toBe(key)
  })
})

describe('uniqueLabels', () => {
  it.each([
    [[], []],
    [['urgente'], ['urgente']],
    [
      ['Acá', 'aca', 'urgente', 'ACÁ', '#', 'Urgente'],
      ['Acá', 'urgente'],
    ],
    [
      ['allá', 'acá', 'a cá', 'Allá', 'averiguar'],
      ['allá', 'acá', 'averiguar'],
    ],
    // As given, with no other cleaning and no limit.
    [
      ['#urgente', 'urgente', '  para   llevar ', 'uno', 'dos', 'tres', 'cuatro'],
      ['#urgente', '  para   llevar ', 'uno', 'dos', 'tres', 'cuatro'],
    ],
    [['', '  ', '!!!', '#'], []],
  ])('%j → %j', (labels, expected) => {
    expect(uniqueLabels(labels)).toEqual(expected)
  })

  it('takes any iterable', () => {
    expect(uniqueLabels(new Set(['Acá', 'aca', 'allá']))).toEqual(['Acá', 'allá'])
    expect(uniqueLabels(['urgente', 'Urgente'].values())).toEqual(['urgente'])
  })
})

describe('cleanLabels', () => {
  it.each([
    [[], []],
    [['urgente'], ['urgente']],
    [['#urgente'], ['urgente']],
    [['##urgente'], ['urgente']],
    [['  # urgente  '], ['urgente']],
    [['para   llevar'], ['para llevar']],
    [['URGENTE'], ['URGENTE']],
    // Empty: without a letter or digit.
    [['', '  ', '#', '!!!', 'acá'], ['acá']],
    // Repeated by key: the first written wins.
    [['acá', 'ACA', 'a cá', 'Acá', '#aca'], ['acá']],
    [['Para llevar', 'parallevar', 'para-llevar'], ['Para llevar']],
    // At most 24 characters, without a space at the end of the cut.
    [['documentos de la mudanza de allá'], ['documentos de la mudanza']],
    [['averiguar en el notario ya'], ['averiguar en el notario']],
    [['𝒜'.repeat(30)], ['𝒜'.repeat(24)]],
    // The cut comes before comparing.
    [
      ['documentos de la mudanza de allá', 'Documentos de la mudanza'],
      ['documentos de la mudanza'],
    ],
    // The first five; the repeated ones do not count.
    [
      ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis'],
      ['uno', 'dos', 'tres', 'cuatro', 'cinco'],
    ],
    [
      ['uno', 'UNO', '', 'dos', 'tres', 'cuatro', 'cinco', 'seis'],
      ['uno', 'dos', 'tres', 'cuatro', 'cinco'],
    ],
  ])('%j → %j', (input, expected) => {
    expect(cleanLabels(input)).toEqual(expected)
  })

  it.each([
    [['aca'], ['Acá'], ['Acá']],
    [
      ['#ACÁ', 'urgente'],
      ['acá', 'Urgente'],
      ['acá', 'Urgente'],
    ],
    [['Allá', 'averiguar'], ['alla'], ['alla', 'averiguar']],
    [['parallevar'], ['Para llevar'], ['Para llevar']],
    // Two forms of one key in the household: the first.
    [['aca'], ['ACÁ', 'acá'], ['ACÁ']],
    // Those of the household that are empty do not count.
    [['!!!'], ['???'], []],
    // What is left after the cut is what is compared.
    [
      ['documentos de la mudanza de allá'],
      ['Documentos de la mudanza'],
      ['Documentos de la mudanza'],
    ],
  ])('%j with %j in the household → %j', (input, existing, expected) => {
    expect(cleanLabels(input, existing)).toEqual(expected)
  })

  it('does not change what it is given', () => {
    const input = ['#Acá', 'urgente']
    const existing = ['aca']
    cleanLabels(input, existing)
    expect(input).toEqual(['#Acá', 'urgente'])
    expect(existing).toEqual(['aca'])
  })
})

describe('labelForms and cleanLabelsWith: the household\u2019s forms worked out once', () => {
  it('keeps each label by its key, in the form first written', () => {
    expect([...labelForms(['Acá', 'aca', 'Allá', '!!!', 'ALLA'])]).toEqual([
      ['aca', 'Acá'],
      ['alla', 'Allá'],
    ])
  })

  it('cleans like cleanLabels', () => {
    const existing = ['Acá', 'Allá', 'urgente']
    const forms = labelForms(existing)
    for (const input of [['aca', ' #ALLA ', 'nueva'], ['URGENTE', 'urgente'], [], ['!!!']]) {
      expect(cleanLabelsWith(input, forms)).toEqual(cleanLabels(input, existing))
    }
  })
})
