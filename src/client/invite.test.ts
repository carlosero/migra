import { describe, expect, it } from 'vitest'
import { inviteInPath, inviteLink, joinPath } from './invite'

describe('invitation links', () => {
  it('open at /unirse/<code> of this same app', () => {
    expect(joinPath('invitacion-0001x')).toBe('/unirse/invitacion-0001x')
    expect(inviteLink('invitacion-0001x', 'https://migra.example.com')).toBe(
      'https://migra.example.com/unirse/invitacion-0001x',
    )
  })

  it.each([
    ['/unirse/invitacion-0001x', 'invitacion-0001x'],
    ['/unirse/AbCd_efGH-1234567', null],
    ['/unirse/AbCd_efGH-123456', 'AbCd_efGH-123456'],
    ['/unirse/corto', null],
    ['/unirse/invitacion-0001x?x=1', null],
    ['/unirse/invitacion-0001x/otra', null],
    ['/ajustes', null],
    ['https://otro.example.com/unirse/invitacion-0001x', null],
    ['/unirse/invitacion%2F0001x', null],
    ['', null],
    [null, null],
  ])('the way back %s is an invitation: %s', (path, code) => {
    expect(inviteInPath(path)).toBe(code)
  })
})
