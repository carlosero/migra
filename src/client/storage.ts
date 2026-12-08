// What this device keeps between visits, in localStorage: the last account
// that entered, so the app opens without a network, under each account its
// copy of the household (tasks/outbox.ts), and how the list is seen. Nothing
// here is a secret: the session itself is an httpOnly cookie the page cannot read.

import type { SessionUserInfo } from '../shared/api'
import { z } from '../shared/zod'

/** Goes up only if what is kept changes shape: older copies are then left aside. */
const PREFIX = 'migra:v1:'
const ACCOUNT_KEY = `${PREFIX}account`

/** The part of localStorage this code uses, so tests can give their own. */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

/** localStorage, or null where the browser does not allow it. */
export function deviceStorage(): KeyValueStorage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    // Storage blocked in the browser settings: the app works, it just keeps nothing.
    return null
  }
}

/** Where something of an account is kept. */
export function accountKey(account: string, name: string): string {
  return `${PREFIX}${account}:${name}`
}

/** What is kept under `key`, as it was written; null if nothing (or unreadable). */
export function readJson(storage: KeyValueStorage | null, key: string): unknown {
  try {
    const text = storage?.getItem(key) ?? null
    return text === null ? null : JSON.parse(text)
  } catch {
    return null
  }
}

export function writeJson(storage: KeyValueStorage | null, key: string, value: unknown): void {
  try {
    storage?.setItem(key, JSON.stringify(value))
  } catch {
    // Full, or not allowed: the copy is a help, the server keeps the household.
  }
}

/** Something of one account (`migra:v1:<account>:<name>`), not of the device. */
function ofAnAccount(key: string): boolean {
  return key.startsWith(PREFIX) && key.indexOf(':', PREFIX.length) !== -1
}

function keys(storage: KeyValueStorage): string[] {
  const all: string[] = []
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index)
    if (key !== null) all.push(key)
  }
  return all
}

const accountSchema = z.object({
  id: z.string().min(1),
  email: z.string().min(1),
  name: z.string().min(1),
  householdId: z.string().min(1),
})

/** The last account that entered on this device, if it did not leave. */
export function rememberedAccount(
  storage: KeyValueStorage | null = deviceStorage(),
): SessionUserInfo | null {
  return accountSchema.safeParse(readJson(storage, ACCOUNT_KEY)).data ?? null
}

/**
 * The account that entered: kept, to open with it without a network. What
 * another account left on this device goes, and so does the copy of another
 * household of this one (it joined another); what is of the device (the view) stays.
 */
export function rememberAccount(
  user: SessionUserInfo,
  storage: KeyValueStorage | null = deviceStorage(),
): void {
  if (!storage) return
  const before = rememberedAccount(storage)
  const sameHousehold = before?.id === user.id && before.householdId === user.householdId
  const own = accountKey(user.id, '')
  for (const key of keys(storage)) {
    if (ofAnAccount(key) && (!key.startsWith(own) || (before && !sameHousehold))) {
      storage.removeItem(key)
    }
  }
  writeJson(storage, ACCOUNT_KEY, {
    id: user.id,
    email: user.email,
    name: user.name,
    householdId: user.householdId,
  })
}

const LOGOUT_KEY = `${PREFIX}logout`

/**
 * «Salir» could not reach the server: its session (the httpOnly cookie) is
 * still open there. The next start closes it before anything else.
 */
export function markLogoutPending(storage: KeyValueStorage | null = deviceStorage()): void {
  writeJson(storage, LOGOUT_KEY, true)
}

export function logoutPending(storage: KeyValueStorage | null = deviceStorage()): boolean {
  return readJson(storage, LOGOUT_KEY) === true
}

export function clearLogoutPending(storage: KeyValueStorage | null = deviceStorage()): void {
  try {
    storage?.removeItem(LOGOUT_KEY)
  } catch {
    // Not allowed: nothing was kept either.
  }
}

/** «Salir»: nothing of the account stays on this device. */
export function forgetAccount(
  account: string,
  storage: KeyValueStorage | null = deviceStorage(),
): void {
  if (!storage) return
  const own = accountKey(account, '')
  for (const key of keys(storage)) {
    if (key.startsWith(own)) storage.removeItem(key)
  }
  if (rememberedAccount(storage)?.id === account) storage.removeItem(ACCOUNT_KEY)
}

/** How the list is seen: by topic or by date. */
export type ListView = 'topic' | 'date'

const VIEW_KEY = `${PREFIX}view`

/** The view chosen on this device; by topic if none was. */
export function savedView(storage: KeyValueStorage | null = deviceStorage()): ListView {
  return readJson(storage, VIEW_KEY) === 'date' ? 'date' : 'topic'
}

export function saveView(view: ListView, storage: KeyValueStorage | null = deviceStorage()): void {
  writeJson(storage, VIEW_KEY, view)
}
