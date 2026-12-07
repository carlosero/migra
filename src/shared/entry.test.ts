import { describe, expect, it } from 'vitest'
import { splitEntries } from './entry'

describe('splitEntries', () => {
  it.each([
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
  ])('reads %j as %j', (text, titles) => {
    expect(splitEntries(text)).toEqual(titles)
  })
})
