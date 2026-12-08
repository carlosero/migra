import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { isServerPath } from './static'
import { makeTestApp } from './test-helpers'

const clientDir = mkdtempSync(join(tmpdir(), 'migra-client-'))
mkdirSync(join(clientDir, 'assets'))
writeFileSync(join(clientDir, 'index.html'), '<!doctype html><title>Migra</title>')
writeFileSync(join(clientDir, 'assets', 'app-1234.js'), 'console.log(1)')
writeFileSync(join(clientDir, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
writeFileSync(join(clientDir, 'manifest.webmanifest'), '{"name":"Migra"}')
writeFileSync(join(clientDir, 'sw.js'), 'self.addEventListener("fetch", () => {})')
afterAll(() => rmSync(clientDir, { recursive: true, force: true }))

const { app } = await makeTestApp({ production: true, clientDir })

describe('the built client', () => {
  it.each(['/', '/index.html', '/entrar', '/registro', '/ajustes', '/unirse/abc', '/conectar?x=1'])(
    'serves index.html at %s without a long cache',
    async (path) => {
      const res = await app.request(path)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('text/html')
      // no-transform: nothing on the way (Cloudflare's analytics beacon) is added to the page.
      expect(res.headers.get('cache-control')).toBe('no-cache, no-transform')
      expect(await res.text()).toContain('<title>Migra</title>')
    },
  )

  it('serves hashed assets with a long cache', async () => {
    const res = await app.request('/assets/app-1234.js')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
  })

  it('serves other files, revalidated every time', async () => {
    const res = await app.request('/favicon.svg')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-cache')
  })

  it('serves what makes it installable: the manifest and the service worker', async () => {
    const manifest = await app.request('/manifest.webmanifest')
    expect(manifest.status).toBe(200)
    expect(manifest.headers.get('content-type')).toContain('application/manifest+json')
    expect(manifest.headers.get('cache-control')).toBe('no-cache')
    // A new version is noticed because the service worker is never kept stale.
    const worker = await app.request('/sw.js')
    expect(worker.status).toBe(200)
    expect(worker.headers.get('content-type')).toContain('javascript')
    expect(worker.headers.get('cache-control')).toBe('no-cache')
  })

  it('answers 404 for missing files instead of the page', async () => {
    const res = await app.request('/missing.png')
    expect(res.status).toBe(404)
  })

  it.each(['/mcp', '/oauth/token', '/.well-known/something', '/api/nothing-here'])(
    'leaves %s to the server',
    async (path) => {
      const res = await app.request(path)
      expect(res.status).toBeGreaterThanOrEqual(400)
      expect(res.headers.get('content-type') ?? '').not.toContain('text/html')
      expect(await res.text()).not.toContain('<title>Migra</title>')
    },
  )
})

describe('isServerPath', () => {
  it('matches the server prefixes and nothing that only starts like them', () => {
    expect(isServerPath('/api')).toBe(true)
    expect(isServerPath('/api/tasks')).toBe(true)
    expect(isServerPath('/mcp')).toBe(true)
    expect(isServerPath('/oauth/authorize')).toBe(true)
    expect(isServerPath('/.well-known/oauth-authorization-server')).toBe(true)
    expect(isServerPath('/apis')).toBe(false)
    expect(isServerPath('/mcpx')).toBe(false)
    expect(isServerPath('/')).toBe(false)
    expect(isServerPath('/ajustes')).toBe(false)
  })
})
