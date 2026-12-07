import { describe, expect, it } from 'vitest'
import { createApp } from './app'
import { DEFAULT_PORT, loadConfig } from './config'

const app = createApp({ config: loadConfig({}, null) })

describe('GET /api/health', () => {
  it('answers ok with the version and no caching', async () => {
    const res = await app.request('/api/health')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = (await res.json()) as { ok: boolean; version: string }
    expect(body.ok).toBe(true)
    expect(typeof body.version).toBe('string')
  })
})

describe('unknown API routes', () => {
  it('answer a JSON 404 that is never cached', async () => {
    const res = await app.request('/api/nothing-here', { method: 'POST' })
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ error: 'No encontrado.', code: 'not_found' })
  })
})

describe('loadConfig', () => {
  it('reads the port and the environment, with the development defaults', () => {
    expect(loadConfig({}, null)).toEqual({
      production: false,
      port: DEFAULT_PORT,
      clientDir: null,
    })
    expect(loadConfig({ PORT: '3000', NODE_ENV: 'production' }, '/app/client')).toEqual({
      production: true,
      port: 3000,
      clientDir: '/app/client',
    })
  })

  it('ignores a port that is not a positive number', () => {
    expect(loadConfig({ PORT: 'tres' }, null).port).toBe(DEFAULT_PORT)
    expect(loadConfig({ PORT: '-1' }, null).port).toBe(DEFAULT_PORT)
  })
})
