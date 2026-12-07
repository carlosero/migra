import { describe, expect, it } from 'vitest'
import { checkEmail, checkName, checkNewPassword, normalizeEmail, passwordBytes } from './account'

describe('checkEmail', () => {
  it('accepts an email and keeps it in lowercase without spaces', () => {
    expect(checkEmail('  Ana@Example.COM ')).toEqual({ ok: true, value: 'ana@example.com' })
    expect(normalizeEmail(' LUIS@migra.test')).toBe('luis@migra.test')
  })

  it('asks for an email when there is none', () => {
    expect(checkEmail('   ')).toEqual({ ok: false, error: 'Escribe tu correo.' })
    expect(checkEmail(undefined)).toEqual({ ok: false, error: 'Escribe tu correo.' })
  })

  it.each(['ana', 'ana@', '@example.com', 'ana@example', 'ana @example.com'])(
    'rejects %s',
    (value) => {
      expect(checkEmail(value)).toMatchObject({
        ok: false,
        error: expect.stringContaining('no parece válido'),
      })
    },
  )

  it('rejects emails longer than 254 characters', () => {
    const long = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com`
    expect(long.length).toBeGreaterThan(254)
    expect(checkEmail(long).ok).toBe(false)
  })
})

describe('checkNewPassword', () => {
  it('needs at least 10 characters', () => {
    expect(checkNewPassword('')).toEqual({ ok: false, error: 'Escribe una contraseña.' })
    expect(checkNewPassword('corta')).toEqual({
      ok: false,
      error: 'La contraseña necesita al menos 10 caracteres.',
    })
    expect(checkNewPassword('diez-letra')).toEqual({ ok: true, value: 'diez-letra' })
  })

  it('counts characters, not bytes, for the minimum', () => {
    expect(checkNewPassword('ñandúñandú').ok).toBe(true)
  })

  it('stops at the 72 bytes bcrypt reads', () => {
    expect(checkNewPassword('x'.repeat(72)).ok).toBe(true)
    expect(checkNewPassword('x'.repeat(73))).toMatchObject({ ok: false })
    expect(passwordBytes('ñ'.repeat(36))).toBe(72)
    expect(checkNewPassword('ñ'.repeat(37)).ok).toBe(false)
  })
})

describe('checkName', () => {
  it('keeps the name without spaces of more', () => {
    expect(checkName('  Ana   María ')).toEqual({ ok: true, value: 'Ana María' })
    expect(checkName('Luis')).toEqual({ ok: true, value: 'Luis' })
  })

  it('asks for a name when there is none', () => {
    expect(checkName('   ')).toEqual({ ok: false, error: 'Escribe tu nombre.' })
    expect(checkName(42)).toEqual({ ok: false, error: 'Escribe tu nombre.' })
  })

  it('takes up to 40 characters, counted as Postgres does', () => {
    expect(checkName('a'.repeat(40)).ok).toBe(true)
    expect(checkName('a'.repeat(41))).toEqual({
      ok: false,
      error: 'El nombre puede tener como mucho 40 caracteres.',
    })
    // Emoji are one character each, though two in JavaScript.
    expect(checkName('😀'.repeat(40)).ok).toBe(true)
  })

  it('refuses control characters, NUL included', () => {
    expect(checkName('Ana\u0000')).toMatchObject({ ok: false })
    expect(checkName('Ana\u0007María')).toMatchObject({ ok: false })
  })

  it('refuses names that turn around or cannot be seen', () => {
    const invalid = { ok: false, error: 'El nombre tiene caracteres que no valen.' }
    expect(checkName('\u202Eana')).toEqual(invalid)
    expect(checkName('Ana\u2066x')).toEqual(invalid)
    expect(checkName('\u200B')).toEqual(invalid)
    expect(checkName('\u200D')).toEqual(invalid)
    // A BOM counts as a space, and spaces of more go.
    expect(checkName('\uFEFFAna')).toEqual({ ok: true, value: 'Ana' })
  })

  it('keeps emoji made of several, joined', () => {
    expect(checkName('Ana 👩‍💻')).toEqual({ ok: true, value: 'Ana 👩‍💻' })
    expect(checkName('🐕')).toEqual({ ok: true, value: '🐕' })
  })
})
