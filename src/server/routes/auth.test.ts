import type { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { hashPassword, SESSION_RENEW_AFTER_MS, SESSION_TTL_MS } from '../auth'
import { Accounts } from '../domain/accounts'
import type { Sql } from '../sql'
import {
  insertHousehold,
  jsonInit,
  makeTestApp,
  only,
  sessionCookie,
  TEST_BCRYPT_COST,
  TEST_EMAIL,
  TEST_PASSWORD,
} from '../test-helpers'
import type { AppEnv } from './auth'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const credentials = (email: string, password: string, headers: Record<string, string> = {}) =>
  jsonInit('POST', { email, password }, headers)

const newAccount = (fields: Record<string, unknown>, headers: Record<string, string> = {}) =>
  jsonInit(
    'POST',
    {
      name: 'Ana',
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
      timezone: 'Europe/Madrid',
      ...fields,
    },
    headers,
  )

/** Whether a cookie still opens a session. */
async function signedIn(app: Hono<AppEnv>, cookie: string): Promise<boolean> {
  const res = await app.request('/api/auth/session', { headers: { cookie } })
  return ((await res.json()) as { authenticated: boolean }).authenticated
}

/** The status of a request (app.request may answer without a promise). */
async function statusOf(app: Hono<AppEnv>, path: string, init: RequestInit): Promise<number> {
  return (await app.request(path, init)).status
}

async function count(sql: Sql, table: 'sessions' | 'households' | 'users'): Promise<number> {
  return only(await sql.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).n
}

describe('GET /api/auth/session', () => {
  it('says who is logged in, in which household, and whether new households are allowed', async () => {
    const { app, register } = await makeTestApp()
    const anonymous = await app.request('/api/auth/session')
    expect(await anonymous.json()).toEqual({ authenticated: false, user: null, signupOpen: true })

    const cookie = await register()
    const res = await app.request('/api/auth/session', { headers: { cookie } })
    expect(await res.json()).toEqual({
      authenticated: true,
      user: {
        id: expect.stringMatching(UUID),
        email: TEST_EMAIL,
        name: 'Ana',
        householdId: expect.stringMatching(UUID),
      },
      signupOpen: true,
    })
  })

  it('says when sign-up is closed', async () => {
    const { app } = await makeTestApp({ env: { MIGRA_SIGNUP: 'closed' } })
    const res = await app.request('/api/auth/session')
    expect(await res.json()).toMatchObject({ signupOpen: false })
  })
})

describe('POST /api/auth/register', () => {
  it('creates the account with its own household, starts a session and stores only hashes', async () => {
    const { app, sql } = await makeTestApp()
    const res = await app.request(
      '/api/auth/register',
      newAccount({ name: '  Ana   María ', email: '  Ana@Example.COM ' }),
    )
    expect(res.status).toBe(201)
    const body = (await res.json()) as { user: { householdId: string } }
    expect(body).toEqual({
      authenticated: true,
      user: {
        id: expect.stringMatching(UUID),
        email: 'ana@example.com',
        name: 'Ana María',
        householdId: expect.stringMatching(UUID),
      },
      signupOpen: true,
    })
    const cookie = res.headers.get('set-cookie') ?? ''
    expect(cookie).toMatch(/^migra_session=[\w-]{43};/)
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Lax')
    expect(cookie).toContain(`Max-Age=${SESSION_TTL_MS / 1000}`)
    expect(cookie).not.toContain('Secure')

    const user = only(
      await sql.query<{ email: string; name: string; password_hash: string; household_id: string }>(
        'SELECT email, name, password_hash, household_id FROM users',
      ),
    )
    expect(user.email).toBe('ana@example.com')
    expect(user.password_hash).toMatch(/^\$2[ab]\$/)
    expect(user.password_hash).not.toContain(TEST_PASSWORD)

    const household = only(
      await sql.query<{ id: string; name: string; timezone: string; invite_code: string }>(
        'SELECT id, name, timezone, invite_code FROM households',
      ),
    )
    expect(household).toEqual({
      id: body.user.householdId,
      name: 'Nuestra mudanza',
      timezone: 'Europe/Madrid',
      invite_code: expect.stringMatching(/^[A-Za-z0-9_-]{16}$/),
    })
    expect(user.household_id).toBe(household.id)

    // The cookie holds the token; the database, only its SHA-256.
    const token = sessionCookie(res).split('=')[1] ?? ''
    const session = only(await sql.query<{ token_hash: string }>('SELECT token_hash FROM sessions'))
    expect(session.token_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(session.token_hash).not.toBe(token)
  })

  it.each([
    ['without a time zone', {}],
    ['with one that does not exist', { timezone: 'Mars/Olympus' }],
  ])('makes the household in UTC %s', async (_, fields) => {
    const { app, sql } = await makeTestApp()
    const res = await app.request(
      '/api/auth/register',
      jsonInit('POST', { name: 'Ana', email: TEST_EMAIL, password: TEST_PASSWORD, ...fields }),
    )
    expect(res.status).toBe(201)
    const household = only(await sql.query<{ timezone: string }>('SELECT timezone FROM households'))
    expect(household.timezone).toBe('UTC')
  })

  it('gives every new account its own household and invitation', async () => {
    const { register, sql } = await makeTestApp()
    await register({ email: 'ana@example.com' })
    await register({ email: 'luis@example.com', name: 'Luis' })
    const row = only(
      await sql.query<{ households: number; codes: number }>(
        'SELECT count(*)::int AS households, count(DISTINCT invite_code)::int AS codes FROM households',
      ),
    )
    expect(row).toEqual({ households: 2, codes: 2 })
  })

  it('answers 409 for an email that already has an account, whatever its case', async () => {
    const { app, register, sql } = await makeTestApp()
    await register()
    const res = await app.request(
      '/api/auth/register',
      newAccount({ email: 'ANA@example.com', password: 'otra-clave-larga' }),
    )
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'email_taken' })
    // Nothing is left half done: no second household.
    expect(await count(sql, 'households')).toBe(1)
  })

  it('answers 400 with the reasons for a missing name, an invalid email or a short password', async () => {
    const { app, sql } = await makeTestApp()
    const res = await app.request(
      '/api/auth/register',
      newAccount({ name: '  ', email: 'ana@', password: 'corta' }),
    )
    expect(res.status).toBe(400)
    const body = (await res.json()) as { code: string; details: string[] }
    expect(body.code).toBe('bad_request')
    expect(body.details).toEqual([
      'Escribe tu nombre.',
      'Ese correo no parece válido. Revisa que esté bien escrito.',
      'La contraseña necesita al menos 10 caracteres.',
    ])
    expect(await count(sql, 'users')).toBe(0)
    expect(await count(sql, 'households')).toBe(0)
  })

  it('answers 400 for a body that is not an object', async () => {
    const { app } = await makeTestApp()
    for (const body of ['hola', [1, 2], null]) {
      const res = await app.request('/api/auth/register', jsonInit('POST', body))
      expect(res.status).toBe(400)
    }
  })

  it('answers 403 when sign-up is closed', async () => {
    const { app } = await makeTestApp({ env: { MIGRA_SIGNUP: 'closed' } })
    const res = await app.request('/api/auth/register', newAccount({}))
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'signup_closed' })
  })

  it('allows 5 new accounts per IP and hour', async () => {
    const { app, clock } = await makeTestApp()
    const headers = { 'cf-connecting-ip': '203.0.113.9' }
    for (const name of ['uno', 'dos', 'tres', 'cuatro', 'cinco']) {
      const res = await app.request(
        '/api/auth/register',
        newAccount({ email: `${name}@example.com` }, headers),
      )
      expect(res.status).toBe(201)
    }
    const sixth = await app.request(
      '/api/auth/register',
      newAccount({ email: 'seis@example.com' }, headers),
    )
    expect(sixth.status).toBe(429)
    expect(Number(sixth.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await sixth.json()).toMatchObject({ code: 'too_many_attempts' })

    const otherIp = await app.request(
      '/api/auth/register',
      newAccount({ email: 'siete@example.com' }, { 'cf-connecting-ip': '198.51.100.2' }),
    )
    expect(otherIp.status).toBe(201)

    clock.now += 61 * 60 * 1000
    const later = await app.request(
      '/api/auth/register',
      newAccount({ email: 'seis@example.com' }, headers),
    )
    expect(later.status).toBe(201)
  })
})

describe('POST /api/auth/login', () => {
  it('logs in with the right email and password, ignoring case and spaces in the email', async () => {
    const { app, register, sql } = await makeTestApp()
    await register()
    const res = await app.request('/api/auth/login', credentials(' ANA@example.com', TEST_PASSWORD))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      authenticated: true,
      user: { id: expect.stringMatching(UUID), email: TEST_EMAIL, name: 'Ana' },
    })
    expect(sessionCookie(res)).toMatch(/^migra_session=/)
    const user = only(
      await sql.query<{ last_login_at: Date | null }>('SELECT last_login_at FROM users'),
    )
    expect(user.last_login_at).toBeInstanceOf(Date)
  })

  it('uses a Secure __Host- cookie in production, and ignores one without the prefix', async () => {
    const { app } = await makeTestApp({ production: true })
    const created = await app.request('/api/auth/register', newAccount({}))
    expect(created.status).toBe(201)
    const res = await app.request('/api/auth/login', credentials(TEST_EMAIL, TEST_PASSWORD))
    const setCookie = res.headers.get('set-cookie') ?? ''
    expect(setCookie).toMatch(/^__Host-migra_session=[A-Za-z0-9_-]{43};/)
    expect(setCookie).toContain('Secure')
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('Path=/')
    expect(setCookie).not.toContain('Domain')
    const pair = setCookie.split(';')[0] ?? ''
    expect(await signedIn(app, pair)).toBe(true)
    // Planted without the prefix (by another site of the same domain): no session.
    expect(await signedIn(app, pair.replace('__Host-', ''))).toBe(false)

    const out = await app.request('/api/auth/logout', jsonInit('POST', undefined, { cookie: pair }))
    expect(out.headers.get('set-cookie')).toMatch(/^__Host-migra_session=;/)
    expect(await signedIn(app, pair)).toBe(false)
  })

  it('gives the same 401 for a wrong password and for an unknown email', async () => {
    const { app, register } = await makeTestApp()
    await register()
    const wrongPassword = await app.request(
      '/api/auth/login',
      credentials(TEST_EMAIL, 'no-es-esta-clave'),
    )
    const unknownEmail = await app.request(
      '/api/auth/login',
      credentials('nadie@example.com', TEST_PASSWORD),
    )
    const malformed = await app.request('/api/auth/login', credentials('nadie', TEST_PASSWORD))
    for (const res of [wrongPassword, unknownEmail, malformed]) {
      expect(res.status).toBe(401)
      expect(res.headers.get('set-cookie')).toBeNull()
      expect(await res.json()).toEqual({
        error: 'El correo o la contraseña no son correctos.',
        code: 'wrong_credentials',
      })
    }
  })

  it('ignores what bcrypt would cut: a password longer than 72 bytes never matches', async () => {
    const { app, register } = await makeTestApp()
    const password72 = 'x'.repeat(72)
    await register({ password: password72 })
    const longer = await app.request('/api/auth/login', credentials(TEST_EMAIL, `${password72}y`))
    expect(longer.status).toBe(401)
  })

  it('answers 400 when the email or the password is missing', async () => {
    const { app } = await makeTestApp()
    expect((await app.request('/api/auth/login', jsonInit('POST', {}))).status).toBe(400)
    expect((await app.request('/api/auth/login', credentials(TEST_EMAIL, ''))).status).toBe(400)
  })

  it('blocks an IP after 5 failures, even with the right password, but not other IPs', async () => {
    const { app, register } = await makeTestApp()
    await register()
    const headers = { 'cf-connecting-ip': '203.0.113.7' }
    for (let i = 0; i < 5; i++) {
      const res = await app.request('/api/auth/login', credentials(TEST_EMAIL, 'mal', headers))
      expect(res.status).toBe(401)
    }
    const blocked = await app.request(
      '/api/auth/login',
      credentials(TEST_EMAIL, TEST_PASSWORD, headers),
    )
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await blocked.json()).toMatchObject({ code: 'too_many_attempts' })

    const otherIp = await app.request(
      '/api/auth/login',
      credentials(TEST_EMAIL, TEST_PASSWORD, { 'cf-connecting-ip': '198.51.100.1' }),
    )
    expect(otherIp.status).toBe(200)
  })

  it('blocks an account after 10 failures from different IPs, for 15 minutes', async () => {
    const { app, register, clock } = await makeTestApp()
    await register()
    for (let i = 0; i < 10; i++) {
      const headers = { 'cf-connecting-ip': `198.51.100.${10 + i}` }
      const res = await app.request('/api/auth/login', credentials(TEST_EMAIL, 'mal', headers))
      expect(res.status).toBe(401)
    }
    const blocked = await app.request(
      '/api/auth/login',
      credentials(TEST_EMAIL, TEST_PASSWORD, { 'cf-connecting-ip': '192.0.2.250' }),
    )
    expect(blocked.status).toBe(429)

    clock.now += 16 * 60 * 1000
    const later = await app.request(
      '/api/auth/login',
      credentials(TEST_EMAIL, TEST_PASSWORD, { 'cf-connecting-ip': '192.0.2.250' }),
    )
    expect(later.status).toBe(200)
  })
})

describe('sessions', () => {
  it('protect the API: 401 without a session, through with one', async () => {
    const { app, register } = await makeTestApp()
    expect((await app.request('/api/household')).status).toBe(401)
    const cookie = await register()
    const res = await app.request('/api/does-not-exist', { headers: { cookie } })
    expect(res.status).toBe(404)
  })

  it('reject a tampered or made-up cookie', async () => {
    const { app, register } = await makeTestApp()
    const cookie = await register()
    const tampered = `${cookie.slice(0, -3)}abc`
    for (const value of [tampered, 'migra_session=hola', `migra_session=${'A'.repeat(43)}`]) {
      expect(await signedIn(app, value)).toBe(false)
      expect((await app.request('/api/household', { headers: { cookie: value } })).status).toBe(401)
    }
  })

  it('expire 30 days after the last use, and each day of use renews them', async () => {
    const { app, clock, register } = await makeTestApp()
    const cookie = await register()

    // Within the first day: no renewal, no new cookie.
    clock.now += SESSION_RENEW_AFTER_MS - 1000
    const early = await app.request('/api/auth/session', { headers: { cookie } })
    expect(await early.json()).toMatchObject({ authenticated: true })
    expect(early.headers.get('set-cookie')).toBeNull()

    // After a day: 30 more days, and the cookie is sent again.
    clock.now += 2000
    const renewed = await app.request('/api/auth/session', { headers: { cookie } })
    expect(await renewed.json()).toMatchObject({ authenticated: true })
    expect(renewed.headers.get('set-cookie')).toContain(`Max-Age=${SESSION_TTL_MS / 1000}`)

    clock.now += SESSION_TTL_MS - 1000
    expect(await signedIn(app, cookie)).toBe(true)

    clock.now += SESSION_TTL_MS + 1
    expect(await signedIn(app, cookie)).toBe(false)
  })

  it('that expired are removed by the cleanup', async () => {
    const { app, clock, register, sql } = await makeTestApp()
    await register()
    clock.now += SESSION_TTL_MS + 1
    expect(await new Accounts(sql, () => clock.now).deleteExpiredSessions()).toBe(1)
    expect(await count(sql, 'sessions')).toBe(0)
    expect((await app.request('/api/auth/session')).status).toBe(200)
  })

  it('end with «Salir»: the cookie is cleared and the session no longer works', async () => {
    const { app, register, sql } = await makeTestApp()
    const cookie = await register()
    const res = await app.request('/api/auth/logout', jsonInit('POST', undefined, { cookie }))
    expect(res.status).toBe(204)
    expect(res.headers.get('set-cookie')).toMatch(/^migra_session=;.*Max-Age=0/)
    expect(await count(sql, 'sessions')).toBe(0)
    expect(await signedIn(app, cookie)).toBe(false)
  })

  it('«Salir» without a session still answers 204', async () => {
    const { app } = await makeTestApp()
    const res = await app.request('/api/auth/logout', jsonInit('POST', undefined))
    expect(res.status).toBe(204)
  })

  it('each login is its own session: leaving on one device keeps the other', async () => {
    const { app, register, login } = await makeTestApp()
    const laptop = await register()
    const phone = await login()
    await app.request('/api/auth/logout', jsonInit('POST', undefined, { cookie: laptop }))
    expect(await signedIn(app, phone)).toBe(true)
    expect(await signedIn(app, laptop)).toBe(false)
  })

  it('replaced by logging in again in the same browser are closed', async () => {
    const { app, register, sql } = await makeTestApp()
    const before = await register()
    const res = await app.request(
      '/api/auth/login',
      credentials(TEST_EMAIL, TEST_PASSWORD, { cookie: before }),
    )
    expect(res.status).toBe(200)
    expect(await signedIn(app, before)).toBe(false)
    expect(await signedIn(app, sessionCookie(res))).toBe(true)
    expect(await count(sql, 'sessions')).toBe(1)
  })

  it('follow the account to another household from the next request', async () => {
    const { app, register, sql } = await makeTestApp()
    const cookie = await register()
    const elsewhere = await insertHousehold(sql)
    await sql.query('UPDATE users SET household_id = $1', [elsewhere])
    const res = await app.request('/api/auth/session', { headers: { cookie } })
    expect(await res.json()).toMatchObject({ user: { householdId: elsewhere } })
  })
})

describe('the owner, from psql', () => {
  it('resets a password with crypt(): the new one works and open sessions end', async () => {
    const { app, sql, register, login } = await makeTestApp()
    const laptop = await register()
    const phone = await login()
    const other = await register({ email: 'luis@example.com', name: 'Luis' })

    // The recipe of the README, at the tests' bcrypt cost.
    await sql.query(
      `UPDATE users SET password_hash = crypt($1, gen_salt('bf', ${TEST_BCRYPT_COST})) WHERE email = $2`,
      ['la-nueva-contrasena', TEST_EMAIL],
    )

    expect(await signedIn(app, laptop)).toBe(false)
    expect(await signedIn(app, phone)).toBe(false)
    expect(await signedIn(app, other)).toBe(true)
    const old = await app.request('/api/auth/login', credentials(TEST_EMAIL, TEST_PASSWORD))
    expect(old.status).toBe(401)
    const fresh = await app.request(
      '/api/auth/login',
      credentials(TEST_EMAIL, 'la-nueva-contrasena'),
    )
    expect(fresh.status).toBe(200)
  })

  it('logs in an account made with a hash from elsewhere', async () => {
    const { app, sql } = await makeTestApp()
    const household = await insertHousehold(sql)
    await sql.query(
      `INSERT INTO users (email, password_hash, name, household_id) VALUES ('luis@example.com', $1, 'Luis', $2)`,
      [await hashPassword('la-de-luis-123', TEST_BCRYPT_COST), household],
    )
    const res = await app.request(
      '/api/auth/login',
      credentials('luis@example.com', 'la-de-luis-123'),
    )
    expect(res.status).toBe(200)
    expect(await signedIn(app, sessionCookie(res))).toBe(true)
  })

  it('deletes an account with its sessions, and nothing of the others', async () => {
    const { app, sql, register } = await makeTestApp()
    const ana = await register()
    const luis = await register({ email: 'luis@example.com', name: 'Luis' })
    await sql.query('DELETE FROM users WHERE email = $1', [TEST_EMAIL])
    expect(await signedIn(app, ana)).toBe(false)
    expect(await signedIn(app, luis)).toBe(true)
    expect(await count(sql, 'users')).toBe(1)
    expect(await count(sql, 'sessions')).toBe(1)
    // Ana was alone in hers: it went with her.
    expect(await count(sql, 'households')).toBe(1)
  })
})

describe('CSRF guard', () => {
  it('rejects writes that are not JSON', async () => {
    const { app } = await makeTestApp()
    const res = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `email=${TEST_EMAIL}&password=${TEST_PASSWORD}`,
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'csrf' })
  })

  it('rejects a foreign Origin and accepts our own', async () => {
    const { app, register } = await makeTestApp()
    await register()
    const foreign = await app.request(
      'http://migra.example/api/auth/login',
      credentials(TEST_EMAIL, TEST_PASSWORD, {
        origin: 'https://evil.example',
        host: 'migra.example',
      }),
    )
    expect(foreign.status).toBe(403)

    const ours = await app.request(
      'http://migra.example/api/auth/login',
      credentials(TEST_EMAIL, TEST_PASSWORD, {
        origin: 'http://migra.example',
        host: 'migra.example',
      }),
    )
    expect(ours.status).toBe(200)
  })

  it('rejects a malformed Origin', async () => {
    const { app } = await makeTestApp()
    const res = await app.request(
      '/api/auth/login',
      credentials(TEST_EMAIL, TEST_PASSWORD, { origin: 'null' }),
    )
    expect(res.status).toBe(403)
  })

  it.each([
    ['cross-site', 403],
    ['same-site', 403],
    ['same-origin', 200],
    ['none', 200],
  ])('answers a browser call from %s with %i, even to read', async (site, status) => {
    const { app } = await makeTestApp()
    const res = await app.request('/api/auth/session', { headers: { 'sec-fetch-site': site } })
    expect(res.status).toBe(status)
  })

  it('lets reads through without JSON', async () => {
    const { app } = await makeTestApp()
    const res = await app.request('/api/auth/session', { headers: { origin: 'https://x.example' } })
    expect(res.status).toBe(200)
  })
})

describe('limits against abuse', () => {
  it('counts logins sent at the same time: they cannot all pass before one fails', async () => {
    const { app, register } = await makeTestApp()
    await register()
    const headers = { 'cf-connecting-ip': '203.0.113.20' }
    const statuses = await Promise.all(
      Array.from({ length: 12 }, () =>
        statusOf(app, '/api/auth/login', credentials(TEST_EMAIL, 'mal', headers)),
      ),
    )
    expect(statuses.filter((status) => status === 401).length).toBeLessThanOrEqual(5)
    expect(statuses.filter((status) => status === 429).length).toBeGreaterThanOrEqual(7)
  })

  it('counts sign-ups sent at the same time', async () => {
    const { app } = await makeTestApp()
    const headers = { 'cf-connecting-ip': '203.0.113.21' }
    const statuses = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        statusOf(app, '/api/auth/register', newAccount({ email: `n${i}@example.com` }, headers)),
      ),
    )
    expect(statuses.filter((status) => status === 201).length).toBeLessThanOrEqual(5)
    expect(statuses.filter((status) => status === 429).length).toBeGreaterThanOrEqual(5)
  })

  it('counts sign-ups with an email already taken, so they cannot be used to look up accounts', async () => {
    const { app, register } = await makeTestApp()
    await register()
    const headers = { 'cf-connecting-ip': '203.0.113.22' }
    for (let i = 0; i < 5; i++) {
      const res = await app.request('/api/auth/register', newAccount({}, headers))
      expect(res.status).toBe(409)
    }
    const blocked = await app.request('/api/auth/register', newAccount({}, headers))
    expect(blocked.status).toBe(429)
  })

  it('does not forget the failures of an IP when someone gets in from it', async () => {
    const { app, register } = await makeTestApp()
    await register()
    await register({ email: 'yo@example.com' })
    const headers = { 'cf-connecting-ip': '203.0.113.23' }
    const attempt = (email: string, password: string) =>
      statusOf(app, '/api/auth/login', credentials(email, password, headers))
    for (let i = 0; i < 4; i++) expect(await attempt(TEST_EMAIL, 'mal')).toBe(401)
    expect(await attempt('yo@example.com', TEST_PASSWORD)).toBe(200)
    expect(await attempt(TEST_EMAIL, 'mal')).toBe(401)
    expect(await attempt('yo@example.com', TEST_PASSWORD)).toBe(429)
  })

  it('counts every address of one IPv6 /64 as the same visitor', async () => {
    const { app, register } = await makeTestApp()
    await register()
    for (let i = 0; i < 5; i++) {
      const headers = { 'cf-connecting-ip': `2001:db8:1:2::${i + 1}` }
      const res = await app.request('/api/auth/login', credentials(TEST_EMAIL, 'mal', headers))
      expect(res.status).toBe(401)
    }
    const sameBlock = await app.request(
      '/api/auth/login',
      credentials(TEST_EMAIL, TEST_PASSWORD, { 'cf-connecting-ip': '2001:db8:1:2:ffff::9' }),
    )
    expect(sameBlock.status).toBe(429)
    const otherBlock = await app.request(
      '/api/auth/login',
      credentials(TEST_EMAIL, TEST_PASSWORD, { 'cf-connecting-ip': '2001:db8:1:3::9' }),
    )
    expect(otherBlock.status).toBe(200)
  })
})
