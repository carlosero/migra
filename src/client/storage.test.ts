import { describe, expect, it } from 'vitest'
import type { SessionUserInfo } from '../shared/api'
import {
  accountKey,
  deviceStorage,
  forgetAccount,
  readJson,
  rememberAccount,
  rememberedAccount,
  savedView,
  saveView,
  writeJson,
} from './storage'
import { memoryStorage } from './test/storage'

const ANA: SessionUserInfo = {
  id: 'cuenta-de-ana',
  email: 'ana@example.com',
  name: 'Ana',
  householdId: 'hogar-1',
}
const LUIS: SessionUserInfo = {
  id: 'cuenta-de-luis',
  email: 'luis@example.com',
  name: 'Luis',
  householdId: 'hogar-1',
}

describe('what the device keeps', () => {
  it('remembers the last account that entered, and forgets it on leaving', () => {
    const storage = memoryStorage()
    expect(rememberedAccount(storage)).toBeNull()
    rememberAccount(ANA, storage)
    writeJson(storage, accountKey(ANA.id, 'household'), { revision: 3 })
    expect(rememberedAccount(storage)).toEqual(ANA)

    forgetAccount(ANA.id, storage)
    expect(rememberedAccount(storage)).toBeNull()
    expect(storage.contents()).toEqual({})
  })

  it('keeps only the account that entered last: what another one left goes', () => {
    const storage = memoryStorage({ 'otra-app': 'se queda' })
    rememberAccount(ANA, storage)
    writeJson(storage, accountKey(ANA.id, 'household'), { revision: 3 })
    writeJson(storage, accountKey(ANA.id, 'outbox'), [])
    rememberAccount(LUIS, storage)
    writeJson(storage, accountKey(LUIS.id, 'household'), { revision: 1 })
    rememberAccount(LUIS, storage)

    expect(storage.contents()).toEqual({
      'otra-app': 'se queda',
      'migra:v1:account': LUIS,
      'migra:v1:cuenta-de-luis:household': { revision: 1 },
    })
  })

  it('drops the copy of the household when the account comes back in another one', () => {
    const storage = memoryStorage()
    rememberAccount(ANA, storage)
    writeJson(storage, accountKey(ANA.id, 'household'), { revision: 3 })
    writeJson(storage, accountKey(ANA.id, 'outbox'), [])
    rememberAccount({ ...ANA, name: 'Ana María' }, storage)
    expect(readJson(storage, accountKey(ANA.id, 'household'))).toEqual({ revision: 3 })

    rememberAccount({ ...ANA, householdId: 'hogar-2' }, storage)
    expect(storage.contents()).toEqual({ 'migra:v1:account': { ...ANA, householdId: 'hogar-2' } })
  })

  it('keeps the view chosen on the device, whoever enters or leaves', () => {
    const storage = memoryStorage()
    expect(savedView(storage)).toBe('topic')
    saveView('date', storage)
    rememberAccount(ANA, storage)
    rememberAccount(LUIS, storage)
    forgetAccount(LUIS.id, storage)
    expect(savedView(storage)).toBe('date')
    saveView('topic', storage)
    expect(savedView(storage)).toBe('topic')

    storage.setItem('migra:v1:view', JSON.stringify('lista'))
    expect(savedView(storage)).toBe('topic')
    expect(savedView(null)).toBe('topic')
  })

  it('leaving with another account kept does not forget that one', () => {
    const storage = memoryStorage()
    rememberAccount(LUIS, storage)
    forgetAccount(ANA.id, storage)
    expect(rememberedAccount(storage)).toEqual(LUIS)
  })

  it('takes what cannot be read as nothing kept', () => {
    const storage = memoryStorage()
    storage.setItem('migra:v1:account', '{roto')
    expect(rememberedAccount(storage)).toBeNull()
    storage.setItem('migra:v1:account', JSON.stringify({ email: 'ana@example.com' }))
    expect(rememberedAccount(storage)).toBeNull()
  })

  it('works where the browser keeps nothing', () => {
    const full = memoryStorage()
    full.setItem = () => {
      throw new DOMException('Lleno.', 'QuotaExceededError')
    }
    expect(() => writeJson(full, 'x', 1)).not.toThrow()
    expect(() => rememberAccount(ANA, null)).not.toThrow()
    expect(() => forgetAccount(ANA.id, null)).not.toThrow()
    expect(rememberedAccount(null)).toBeNull()
    expect(readJson(null, 'x')).toBeNull()
    expect(deviceStorage()).toBe(localStorage)
  })
})
