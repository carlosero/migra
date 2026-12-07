import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, householdApi, REQUEST_TIMEOUT_MS, send, setUnauthorizedHandler } from './api'
import { jsonResponse, mockApi } from './test/fetch'

/** A fetch that never answers on its own, only when it is aborted. */
function hangingFetch() {
  return vi.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal
        if (signal?.aborted) reject(signal.reason)
        signal?.addEventListener('abort', () => reject(signal.reason))
      }),
  )
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  setUnauthorizedHandler(null)
})

describe('requests to the server', () => {
  it('takes an answer that never comes as no connection', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', hangingFetch())
    const result = householdApi.get().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1)
    let settled = false
    void result.then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    const error = await result
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 0, code: 'network' })
  })

  it('stops when the caller asks, and says so as it is', async () => {
    vi.stubGlobal('fetch', hangingFetch())
    const caller = new AbortController()
    const result = send('GET', '/household', undefined, { signal: caller.signal })
    caller.abort(new DOMException('Ya no.', 'AbortError'))
    await expect(result).rejects.toMatchObject({ name: 'AbortError' })

    const late = new AbortController()
    late.abort()
    await expect(
      send('GET', '/household', undefined, { signal: late.signal }),
    ).rejects.not.toBeInstanceOf(ApiError)
  })

  it('always sends JSON, which the server asks of every write', async () => {
    const { calls } = mockApi({
      'PATCH /api/me': () => jsonResponse({ revision: 2, user: {} }),
    })
    await householdApi.updateMe('Ana')
    expect(calls[0]?.headers).toMatchObject({ 'content-type': 'application/json' })
    expect(calls[0]?.body).toEqual({ name: 'Ana' })
  })
})

describe('the household', () => {
  it('asks only for what changed since the copy it has', async () => {
    const { calls } = mockApi({
      'GET /api/household': (init) =>
        new Headers(init?.headers).get('if-none-match') === '"hogar-1.3"'
          ? new Response(null, { status: 304 })
          : jsonResponse({ revision: 3 }),
    })
    expect(await householdApi.get('"hogar-1.3"')).toBeNull()
    expect(await householdApi.get()).toEqual({ revision: 3 })
    expect(calls[1]?.headers).not.toHaveProperty('if-none-match')
  })

  it('reports a session that ended, and the message of the server', async () => {
    const handler = vi.fn()
    setUnauthorizedHandler(handler)
    mockApi({
      'GET /api/household': () =>
        jsonResponse({ error: 'Necesitas entrar de nuevo.', code: 'unauthorized' }, 401),
    })
    await expect(householdApi.get()).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
      message: 'Necesitas entrar de nuevo.',
    })
    expect(handler).toHaveBeenCalledOnce()
  })

  it('does not take a failed login as a session that ended', async () => {
    const handler = vi.fn()
    setUnauthorizedHandler(handler)
    mockApi({
      'POST /api/auth/login': () => jsonResponse({ error: 'No.', code: 'wrong_credentials' }, 401),
    })
    await expect(send('POST', '/auth/login', {})).resolves.toHaveProperty('status', 401)
    const { authApi } = await import('./api')
    await expect(authApi.login({ email: 'a@example.com', password: 'x' })).rejects.toMatchObject({
      code: 'wrong_credentials',
    })
    expect(handler).not.toHaveBeenCalled()
  })
})
