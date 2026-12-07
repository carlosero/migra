import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_PORT, loadConfig, missingDatabaseMessage } from './config'
import { jsonInit, makeTestApp } from './test-helpers'

describe('GET /api/health', () => {
  it('answers ok with the version and no caching', async () => {
    const { app } = await makeTestApp()
    const res = await app.request('/api/health')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = (await res.json()) as { ok: boolean; version: string }
    expect(body.ok).toBe(true)
    expect(typeof body.version).toBe('string')
  })

  it('answers 503 when the database does not answer, and logs it once', async () => {
    const { app, sql } = await makeTestApp()
    await sql.close()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await app.request('/api/health')
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ ok: false })
    await app.request('/api/health')
    expect(errors).toHaveBeenCalledOnce()
    errors.mockRestore()
  })
})

describe('unknown API routes', () => {
  it('answer a JSON 401 without a session and a JSON 404 with one', async () => {
    const { app, register } = await makeTestApp()
    const anonymous = await app.request('/api/nothing-here')
    expect(anonymous.status).toBe(401)
    expect(await anonymous.json()).toEqual({
      error: 'Necesitas entrar de nuevo.',
      code: 'unauthorized',
    })

    const cookie = await register()
    const res = await app.request('/api/nothing-here', jsonInit('POST', {}, { cookie }))
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ error: 'No encontrado.', code: 'not_found' })
  })

  it('refuse bodies over 256 KB', async () => {
    const { app, register } = await makeTestApp()
    const cookie = await register()
    const res = await app.request(
      '/api/nothing-here',
      jsonInit('POST', { text: 'x'.repeat(300 * 1024) }, { cookie }),
    )
    expect(res.status).toBe(413)
    expect(await res.json()).toMatchObject({ code: 'too_large' })
  })
})

describe('loadConfig', () => {
  it('reads the environment, with the development defaults', () => {
    expect(loadConfig({}, null)).toEqual({
      production: false,
      port: DEFAULT_PORT,
      databaseUrl: null,
      signupOpen: true,
      devAccounts: [],
      clientDir: null,
      appUrl: `http://localhost:${DEFAULT_PORT}`,
      appUrlSet: false,
    })
    expect(
      loadConfig(
        {
          PORT: '3000',
          NODE_ENV: 'production',
          DATABASE_URL: ' postgres://u:p@db:5432/migra ',
          APP_URL: 'https://migra.example.com/',
        },
        '/app/client',
      ),
    ).toEqual({
      production: true,
      port: 3000,
      databaseUrl: 'postgres://u:p@db:5432/migra',
      signupOpen: true,
      devAccounts: [],
      clientDir: '/app/client',
      appUrl: 'https://migra.example.com',
      appUrlSet: true,
    })
  })

  it('ignores a port that is not a positive number and an address that is not http(s)', () => {
    expect(loadConfig({ PORT: 'tres' }, null).port).toBe(DEFAULT_PORT)
    expect(loadConfig({ PORT: '-1' }, null).port).toBe(DEFAULT_PORT)
    expect(loadConfig({ APP_URL: 'ftp://migra.example.com' }, null).appUrlSet).toBe(false)
    expect(loadConfig({ APP_URL: 'no es una dirección' }, null).appUrlSet).toBe(false)
    expect(loadConfig({ DATABASE_URL: '   ' }, null).databaseUrl).toBeNull()
  })

  it('closes sign-up only with MIGRA_SIGNUP=closed', () => {
    expect(loadConfig({ MIGRA_SIGNUP: ' Closed ' }, null).signupOpen).toBe(false)
    expect(loadConfig({ MIGRA_SIGNUP: 'open' }, null).signupOpen).toBe(true)
  })

  it('reads the two development accounts, never in production', () => {
    const env = {
      MIGRA_DEV_EMAIL: 'demo@migra.test',
      MIGRA_DEV_PASSWORD: 'migra-desarrollo',
      MIGRA_DEV_PARTNER_EMAIL: 'pareja@migra.test',
      MIGRA_DEV_PARTNER_PASSWORD: 'migra-desarrollo',
    }
    expect(loadConfig(env, null).devAccounts).toEqual([
      { name: 'Ana', email: 'demo@migra.test', password: 'migra-desarrollo' },
      { name: 'Luis', email: 'pareja@migra.test', password: 'migra-desarrollo' },
    ])
    expect(loadConfig({ ...env, NODE_ENV: 'production' }, null).devAccounts).toEqual([])
  })

  it('says what to do without DATABASE_URL, in production and in development', () => {
    expect(missingDatabaseMessage(true)).toContain('Coolify')
    expect(missingDatabaseMessage(false)).toContain('docker compose up -d --wait db')
  })
})
