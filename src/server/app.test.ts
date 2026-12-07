import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_PORT, loadConfig, missingDatabaseMessage } from './config'
import { makeTestApp } from './test-helpers'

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
  it('answer a JSON 404 that is never cached', async () => {
    const { app } = await makeTestApp()
    const res = await app.request('/api/nothing-here', { method: 'POST' })
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ error: 'No encontrado.', code: 'not_found' })
  })
})

describe('loadConfig', () => {
  it('reads the environment, with the development defaults', () => {
    expect(loadConfig({}, null)).toEqual({
      production: false,
      port: DEFAULT_PORT,
      databaseUrl: null,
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

  it('says what to do without DATABASE_URL, in production and in development', () => {
    expect(missingDatabaseMessage(true)).toContain('Coolify')
    expect(missingDatabaseMessage(false)).toContain('docker compose up -d --wait db')
  })
})
