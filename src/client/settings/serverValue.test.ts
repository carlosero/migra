import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { collapse } from '../../shared/text'
import { useServerValue } from './serverValue'

function field(server: string, normalize?: (value: string) => string) {
  return renderHook(({ server }) => useServerValue(server, normalize), {
    initialProps: { server },
  })
}

describe('useServerValue', () => {
  it('starts with what the server says', () => {
    const { result } = field('De acá a allá')
    expect(result.current[0]).toBe('De acá a allá')
  })

  it('follows the server while nothing is being changed', () => {
    const { result, rerender } = field('Lo de antes')
    rerender({ server: 'Lo de ahora' })
    expect(result.current[0]).toBe('Lo de ahora')
    rerender({ server: '' })
    expect(result.current[0]).toBe('')
  })

  it('keeps what is being written when the server changes', () => {
    const { result, rerender } = field('Lo de antes')
    act(() => result.current[1]('Lo que escribo'))
    rerender({ server: 'Lo de ahora' })
    expect(result.current[0]).toBe('Lo que escribo')
    // Still a change of its own against the next value too.
    rerender({ server: 'Lo de después' })
    expect(result.current[0]).toBe('Lo que escribo')
  })

  it('follows again once what was written is what the server says', () => {
    const { result, rerender } = field('Lo de antes')
    act(() => result.current[1]('Lo de ahora'))
    // Saved: the server now says the same.
    rerender({ server: 'Lo de ahora' })
    expect(result.current[0]).toBe('Lo de ahora')
    rerender({ server: 'Lo de otra persona' })
    expect(result.current[0]).toBe('Lo de otra persona')
  })

  it('counts as unchanged what only differs in what the field leaves out', () => {
    const { result, rerender } = field('Casa de acá', collapse)
    act(() => result.current[1]('  Casa   de acá '))
    rerender({ server: 'Casa de allá' })
    expect(result.current[0]).toBe('Casa de allá')
  })

  it('does nothing while the server says the same', () => {
    const { result, rerender } = field('Lo de antes')
    act(() => result.current[1]('Lo que escribo'))
    rerender({ server: 'Lo de antes' })
    expect(result.current[0]).toBe('Lo que escribo')
  })
})
