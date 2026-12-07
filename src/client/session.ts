import { create } from 'zustand'
import type { SessionInfo, SessionUserInfo } from '../shared/api'
import { authApi } from './api'
import {
  clearLogoutPending,
  forgetAccount,
  logoutPending,
  markLogoutPending,
  rememberAccount,
  rememberedAccount,
} from './storage'

/** `expired`: the session ended while using the app; the page stays and asks to log in again. */
export type SessionStatus = 'loading' | 'authenticated' | 'anonymous' | 'expired' | 'offline'

export interface NewAccountFields {
  name: string
  email: string
  password: string
  /** The code of an invitation: the account is created in that household. */
  invite?: string
}

interface SessionState {
  status: SessionStatus
  /** The account; kept while `expired` so the dialog knows who to log back in. */
  user: SessionUserInfo | null
  signupOpen: boolean
  check: () => Promise<void>
  login: (email: string, password: string) => Promise<void>
  register: (fields: NewAccountFields) => Promise<void>
  logout: () => Promise<void>
  /** The account changed (a new name): kept as it is now. */
  updateUser: (user: SessionUserInfo) => void
  /** The server said 401 somewhere: the session ended (said once, however many requests find out). */
  expire: () => void
}

function fromInfo(info: SessionInfo): Pick<SessionState, 'status' | 'user' | 'signupOpen'> {
  // The account that entered is kept on this device, to open with it without a network.
  if (info.authenticated && info.user) rememberAccount(info.user)
  return {
    status: info.authenticated ? 'authenticated' : 'anonymous',
    user: info.user,
    signupOpen: info.signupOpen,
  }
}

/** The time zone of this browser, for a new household. */
export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return undefined
  }
}

export const useSession = create<SessionState>()((set, get) => ({
  status: 'loading',
  user: null,
  signupOpen: true,

  check: async () => {
    // «Salir» without a connection left the session open on the server:
    // it is closed before trusting it.
    if (logoutPending()) {
      try {
        await authApi.logout()
        clearLogoutPending()
      } catch {
        set({ status: 'offline', user: null })
        return
      }
    }
    // The last account that entered here opens at once, with the copy this
    // device kept, and the server confirms it meanwhile: without a network,
    // the app opens all the same.
    const starting = get().status === 'loading' || get().status === 'offline'
    const kept = rememberedAccount()
    if (kept && starting) set({ status: 'authenticated', user: kept })
    try {
      const info = await authApi.session()
      const open = get().status === 'authenticated' || get().status === 'expired'
      if (!info.authenticated && open) {
        // It was open with the account kept, and its session ended: the page
        // stays and asks to log in again, without losing what is pending.
        set({ status: 'expired', signupOpen: info.signupOpen })
      } else {
        set(fromInfo(info))
      }
    } catch {
      if (starting && !kept) set({ status: 'offline' })
    }
  },

  login: async (email, password) => {
    set(fromInfo(await authApi.login({ email, password })))
    // A new session replaced the one «Salir» could not close.
    clearLogoutPending()
  },

  register: async (fields) => {
    set(fromInfo(await authApi.register({ ...fields, timezone: browserTimeZone() })))
    clearLogoutPending()
  },

  logout: async () => {
    const account = get().user?.id
    markLogoutPending()
    try {
      await authApi.logout()
      clearLogoutPending()
    } finally {
      // Nothing of the account stays on this device, even without a network.
      if (account) forgetAccount(account)
      set({ status: 'anonymous', user: null })
    }
  },

  updateUser: (user) => {
    rememberAccount(user)
    set({ user })
  },

  expire: () =>
    set((state) => ({
      status:
        state.status === 'authenticated' || state.status === 'expired' ? 'expired' : 'anonymous',
    })),
}))

const PUBLIC_ONLY = ['/entrar', '/registro']

/** Only own paths are valid places to go back to after logging in. */
export function safeReturnPath(value: string | null): string {
  if (
    !value?.startsWith('/') ||
    value.startsWith('//') ||
    // The browser drops tabs and line breaks, and reads «\» as «/».
    /[\p{Cc}\\]/u.test(value) ||
    PUBLIC_ONLY.some((path) => value === path || value.startsWith(`${path}?`))
  ) {
    return '/'
  }
  return value
}
