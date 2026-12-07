import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionInfo, SessionUserInfo } from '../shared/api'
import { browserTimeZone, useSession } from './session'
import {
  accountKey,
  logoutPending,
  markLogoutPending,
  rememberAccount,
  rememberedAccount,
  writeJson,
} from './storage'
import { jsonResponse, mockApi } from './test/fetch'

const ANA: SessionUserInfo = {
  id: 'cuenta-de-ana',
  email: 'ana@example.com',
  name: 'Ana',
  householdId: 'hogar-1',
}
const loggedIn: SessionInfo = { authenticated: true, user: ANA, signupOpen: true }
const anonymous: SessionInfo = { authenticated: false, user: null, signupOpen: true }
const noNetwork = () => Promise.reject(new TypeError('Failed to fetch'))

const initial = useSession.getState()

beforeEach(() => {
  useSession.setState(initial, true)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the session', () => {
  it('opens at once with the account kept on this device, and the server confirms it', async () => {
    rememberAccount(ANA)
    let answer = (_info: SessionInfo) => {}
    mockApi({
      'GET /api/auth/session': () =>
        new Promise((resolve) => {
          answer = (info) => resolve(jsonResponse(info))
        }),
    })
    const checking = useSession.getState().check()
    expect(useSession.getState()).toMatchObject({ status: 'authenticated', user: ANA })
    answer(loggedIn)
    await checking
    expect(useSession.getState()).toMatchObject({ status: 'authenticated', user: ANA })
  })

  it('takes the account as the server has it now', async () => {
    rememberAccount(ANA)
    const renamed = { ...ANA, name: 'Anita', householdId: 'hogar-2' }
    mockApi({ 'GET /api/auth/session': () => jsonResponse({ ...loggedIn, user: renamed }) })
    await useSession.getState().check()
    expect(useSession.getState().user).toEqual(renamed)
    expect(rememberedAccount()).toEqual(renamed)
  })

  it('stays open with the account kept when there is no network', async () => {
    rememberAccount(ANA)
    mockApi({ 'GET /api/auth/session': noNetwork })
    await useSession.getState().check()
    expect(useSession.getState()).toMatchObject({ status: 'authenticated', user: ANA })
  })

  it('asks to log in again when the session of the account kept ended', async () => {
    rememberAccount(ANA)
    mockApi({ 'GET /api/auth/session': () => jsonResponse(anonymous) })
    await useSession.getState().check()
    expect(useSession.getState()).toMatchObject({ status: 'expired', user: ANA })
  })

  it('stays ended however many requests find out', () => {
    useSession.setState({ status: 'authenticated', user: ANA })
    useSession.getState().expire()
    useSession.getState().expire()
    expect(useSession.getState()).toMatchObject({ status: 'expired', user: ANA })
  })

  it('says there is no connection when no account is kept here', async () => {
    mockApi({ 'GET /api/auth/session': noNetwork })
    await useSession.getState().check()
    expect(useSession.getState()).toMatchObject({ status: 'offline', user: null })
  })

  it('sends the time zone of the browser with a new account', async () => {
    const { calls } = mockApi({ 'POST /api/auth/register': () => jsonResponse(loggedIn, 201) })
    await useSession
      .getState()
      .register({ name: 'Ana', email: ANA.email, password: 'una-clave-larga' })
    expect(calls[0]?.body).toEqual({
      name: 'Ana',
      email: ANA.email,
      password: 'una-clave-larga',
      timezone: browserTimeZone(),
    })
    expect(useSession.getState()).toMatchObject({ status: 'authenticated', user: ANA })
  })

  it('keeps a new name of the account', () => {
    useSession.setState({ status: 'authenticated', user: ANA })
    useSession.getState().updateUser({ ...ANA, name: 'Anita' })
    expect(useSession.getState().user?.name).toBe('Anita')
    expect(rememberedAccount()?.name).toBe('Anita')
  })

  it('keeps the account that enters, and forgets it and its copy on leaving, even offline', async () => {
    mockApi({
      'POST /api/auth/login': () => jsonResponse(loggedIn),
      'POST /api/auth/logout': noNetwork,
    })
    await useSession.getState().login(ANA.email, 'mi-clave-larga')
    expect(rememberedAccount()).toEqual(ANA)
    writeJson(localStorage, accountKey(ANA.id, 'outbox'), [])

    await expect(useSession.getState().logout()).rejects.toThrow()
    expect(useSession.getState()).toMatchObject({ status: 'anonymous', user: null })
    expect(rememberedAccount()).toBeNull()
    // Only the mark that the session is still open on the server stays.
    expect(localStorage.length).toBe(1)
    expect(logoutPending()).toBe(true)
  })

  it('leaves no mark when «Salir» reached the server', async () => {
    rememberAccount(ANA)
    useSession.setState({ status: 'authenticated', user: ANA })
    mockApi({ 'POST /api/auth/logout': () => new Response(null, { status: 204 }) })
    await useSession.getState().logout()
    expect(logoutPending()).toBe(false)
    expect(localStorage.length).toBe(0)
  })

  it('closes on the next start the session that «Salir» left open without a network', async () => {
    markLogoutPending()
    const { calls } = mockApi({
      'POST /api/auth/logout': () => new Response(null, { status: 204 }),
      'GET /api/auth/session': () => jsonResponse(anonymous),
    })
    await useSession.getState().check()
    expect(calls.map((call) => call.key)).toEqual([
      'POST /api/auth/logout',
      'GET /api/auth/session',
    ])
    expect(logoutPending()).toBe(false)
    expect(useSession.getState()).toMatchObject({ status: 'anonymous', user: null })
  })

  it('does not open while that session cannot be closed', async () => {
    markLogoutPending()
    const { calls } = mockApi({ 'POST /api/auth/logout': noNetwork })
    await useSession.getState().check()
    expect(calls.map((call) => call.key)).toEqual(['POST /api/auth/logout'])
    expect(logoutPending()).toBe(true)
    expect(useSession.getState()).toMatchObject({ status: 'offline', user: null })
  })

  it('forgets the mark on entering again: that session was replaced', async () => {
    markLogoutPending()
    mockApi({ 'POST /api/auth/login': () => jsonResponse(loggedIn) })
    await useSession.getState().login(ANA.email, 'mi-clave-larga')
    expect(logoutPending()).toBe(false)
  })
})
