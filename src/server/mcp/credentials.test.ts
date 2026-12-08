import { describe, expect, it } from 'vitest'
import { presentedCredential } from './credentials'

const credential = (headers: Record<string, string>) => presentedCredential(new Headers(headers))

describe('the credential of a request to /mcp', () => {
  it('takes x-api-key first, then Authorization: Bearer', () => {
    expect(credential({ 'x-api-key': ' mpat_uno ' })).toBe('mpat_uno')
    expect(credential({ authorization: 'Bearer mpat_dos' })).toBe('mpat_dos')
    expect(credential({ authorization: 'bearer   moa_tres ' })).toBe('moa_tres')
    expect(credential({ 'x-api-key': 'mpat_uno', authorization: 'Bearer de-otro' })).toBe(
      'mpat_uno',
    )
  })

  it('falls back to Authorization when x-api-key is blank, and takes no other scheme', () => {
    expect(credential({ 'x-api-key': '  ', authorization: 'Bearer mpat_dos' })).toBe('mpat_dos')
    expect(credential({ authorization: 'Basic dXN1YXJpbzpjbGF2ZQ==' })).toBeNull()
    expect(credential({ authorization: 'Bearer' })).toBeNull()
    expect(credential({})).toBeNull()
  })
})
