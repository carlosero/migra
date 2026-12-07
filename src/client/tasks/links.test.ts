import { describe, expect, it } from 'vitest'
import { noteLinks } from './links'

describe('noteLinks', () => {
  it.each([
    ['nada que abrir', []],
    ['https://example.com', [{ href: 'https://example.com/', text: 'example.com' }]],
    [
      'Mira el anuncio: https://example.com/anuncio?id=3.',
      [{ href: 'https://example.com/anuncio?id=3', text: 'example.com/anuncio?id=3' }],
    ],
    [
      '(ver http://example.org/requisitos), y llamar',
      [{ href: 'http://example.org/requisitos', text: 'example.org/requisitos' }],
    ],
    [
      'https://es.wikipedia.org/wiki/Mudanza_(desambiguación)',
      [
        {
          href: 'https://es.wikipedia.org/wiki/Mudanza_(desambiguaci%C3%B3n)',
          text: 'es.wikipedia.org/wiki/Mudanza_(desambiguación)',
        },
      ],
    ],
    [
      '«https://example.com/acá»',
      [{ href: 'https://example.com/ac%C3%A1', text: 'example.com/acá' }],
    ],
    ['javascript:alert(1) data:text/html,hola ftp://example.com', []],
    ['https:// y http://', []],
    [
      'https://example.com/a y otra vez https://example.com/a, y https://example.com/b!',
      [
        { href: 'https://example.com/a', text: 'example.com/a' },
        { href: 'https://example.com/b', text: 'example.com/b' },
      ],
    ],
    ['HTTPS://EXAMPLE.COM/Ruta', [{ href: 'https://example.com/Ruta', text: 'EXAMPLE.COM/Ruta' }]],
  ])('%j', (notes, links) => {
    expect(noteLinks(notes)).toEqual(links)
  })

  it('keeps a reasonable number of links', () => {
    const notes = Array.from({ length: 30 }, (_, i) => `https://example.com/${i}`).join(' ')
    expect(noteLinks(notes)).toHaveLength(20)
  })
})
