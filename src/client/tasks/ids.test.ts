import { describe, expect, it } from 'vitest'
import { newTaskId, uuidFromBytes } from './ids'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('task ids', () => {
  it('are UUID v4, also built from bytes where randomUUID does not exist', () => {
    expect(uuidFromBytes(new Uint8Array(16))).toBe('00000000-0000-4000-8000-000000000000')
    expect(uuidFromBytes(new Uint8Array(16).fill(255))).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff')
    expect(newTaskId()).toMatch(UUID_V4)
    expect(newTaskId()).not.toBe(newTaskId())
  })
})
