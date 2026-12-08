import { createHash, randomBytes } from 'node:crypto'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { describe, expect, it, onTestFinished } from 'vitest'
import type { ApiErrorBody } from '../../shared/api'
import type { HouseholdSnapshot } from '../../shared/household'
import type {
  AuthorizeDecisionResponse,
  ConnectionsResponse,
  OAuthClientResponse,
} from '../../shared/oauth'
import { OAuthStore, ROTATED_KEPT, UNUSED_CLIENT_KEPT_MS } from '../domain/oauth'
import type { Sql } from '../sql'
import { jsonInit, makeTestApp, type TestApp } from '../test-helpers'

const APP_URL = 'https://migra.example.com'
const MCP_URL = `${APP_URL}/mcp`
const REDIRECT = 'https://claude.example.com/api/mcp/auth_callback'
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

interface TokenBody {
  access_token: string
  token_type: string
  expires_in: number
  refresh_token: string
  scope: string
}

interface OAuthError {
  error: string
  error_description?: string
}

interface Registered {
  client_id: string
  client_secret?: string
  token_endpoint_auth_method: string
  redirect_uris: string[]
}

function pkce() {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

async function setup() {
  const test = await makeTestApp({ env: { APP_URL } })
  const cookie = await test.register({ email: 'ana@example.com' })
  return { ...test, cookie }
}

async function register(test: TestApp, body: Record<string, unknown> = {}, ip = '203.0.113.9') {
  return test.app.request(`${APP_URL}/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify({
      client_name: 'Claude',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
      ...body,
    }),
  })
}

async function publicClient(test: TestApp, body: Record<string, unknown> = {}) {
  const res = await register(test, body)
  expect(res.status).toBe(201)
  return (await res.json()) as Registered
}

function authorizeQuery(clientId: string, challenge: string, extra: Record<string, string> = {}) {
  return new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'estado-123',
    scope: 'mcp',
    resource: MCP_URL,
    ...extra,
  })
}

function decide(test: TestApp, cookie: string, query: string, approve = true) {
  return test.app.request(
    `${APP_URL}/api/oauth/authorize`,
    jsonInit('POST', { approve, query }, { cookie }),
  )
}

/** «Permitir» on /conectar: the code that comes back in redirectTo. */
async function approve(test: TestApp, cookie: string, clientId: string, challenge: string) {
  const res = await decide(test, cookie, authorizeQuery(clientId, challenge).toString())
  expect(res.status).toBe(200)
  const { redirectTo } = (await res.json()) as AuthorizeDecisionResponse
  const url = new URL(redirectTo)
  expect(`${url.origin}${url.pathname}`).toBe(REDIRECT)
  expect(url.searchParams.get('state')).toBe('estado-123')
  expect(url.searchParams.get('iss')).toBe(APP_URL)
  const code = url.searchParams.get('code')
  if (!code) throw new Error('no code in redirectTo')
  return code
}

function token(test: TestApp, form: Record<string, string>, headers: Record<string, string> = {}) {
  return test.app.request(`${APP_URL}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(form).toString(),
  })
}

/** Register, «Permitir» and exchange the code: a connected client and its tokens. */
async function connectClient(test: TestApp, cookie: string, body: Record<string, unknown> = {}) {
  const client = await publicClient(test, body)
  const { verifier, challenge } = pkce()
  const code = await approve(test, cookie, client.client_id, challenge)
  const res = await token(test, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT,
    code_verifier: verifier,
    client_id: client.client_id,
  })
  expect(res.status).toBe(200)
  return { client, tokens: (await res.json()) as TokenBody }
}

function refresh(test: TestApp, clientId: string, refreshToken: string) {
  return token(test, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId,
  })
}

/** A raw initialize on /mcp. */
function mcp(test: TestApp, headers: Record<string, string>) {
  return test.app.request(MCP_URL, {
    method: 'POST',
    headers: {
      host: 'migra.example.com',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'pruebas', version: '1' },
      },
    }),
  })
}

const bearer = (accessToken: string) => ({ authorization: `Bearer ${accessToken}` })

async function connections(test: TestApp, cookie: string) {
  const res = await test.app.request(`${APP_URL}/api/connections`, { headers: { cookie } })
  expect(res.status).toBe(200)
  return ((await res.json()) as ConnectionsResponse).connections
}

describe('discovery metadata', () => {
  it('describes the MCP as a protected resource (RFC 9728), also with its path', async () => {
    const { app } = await setup()
    for (const path of [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
    ]) {
      const res = await app.request(`${APP_URL}${path}`, { headers: { origin: 'https://x.test' } })
      expect(res.status).toBe(200)
      expect(res.headers.get('access-control-allow-origin')).toBe('*')
      expect(await res.json()).toEqual({
        resource: MCP_URL,
        authorization_servers: [APP_URL],
        scopes_supported: ['mcp'],
        bearer_methods_supported: ['header'],
        resource_name: 'Migra',
      })
    }
  })

  it('describes the authorization server (RFC 8414), also with a path', async () => {
    const { app } = await setup()
    for (const path of [
      '/.well-known/oauth-authorization-server',
      '/.well-known/oauth-authorization-server/mcp',
    ]) {
      const res = await app.request(`${APP_URL}${path}`, { headers: { origin: 'https://x.test' } })
      expect(res.status).toBe(200)
      expect(res.headers.get('access-control-allow-origin')).toBe('*')
      expect(await res.json()).toEqual({
        issuer: APP_URL,
        authorization_endpoint: `${APP_URL}/oauth/authorize`,
        token_endpoint: `${APP_URL}/oauth/token`,
        registration_endpoint: `${APP_URL}/oauth/register`,
        scopes_supported: ['mcp'],
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: [
          'none',
          'client_secret_post',
          'client_secret_basic',
        ],
        authorization_response_iss_parameter_supported: true,
      })
    }
  })

  it('answers the CORS preflight, without cookies or a session', async () => {
    const { app } = await setup()
    const res = await app.request(`${APP_URL}/.well-known/oauth-authorization-server`, {
      method: 'OPTIONS',
      headers: {
        origin: 'https://claude.example.com',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'mcp-protocol-version',
      },
    })
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-methods')).toContain('GET')
    expect(res.headers.get('access-control-allow-headers')).toContain('mcp-protocol-version')
    expect(res.headers.get('access-control-allow-credentials')).toBeNull()
  })

  it('is what the 401 of /mcp points to', async () => {
    const res = await mcp(await setup(), {})
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${APP_URL}/.well-known/oauth-protected-resource"`,
    )
  })
})

describe('POST /oauth/register', () => {
  it('registers a public client', async () => {
    const test = await setup()
    const res = await register(test)
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    const body = (await res.json()) as Registered & Record<string, unknown>
    expect(body).toMatchObject({
      client_name: 'Claude',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    })
    expect(body.client_id).toMatch(/^[0-9a-f-]{36}$/)
    expect(body.client_secret).toBeUndefined()
  })

  it('registers a confidential client and shows its secret only now', async () => {
    const test = await setup()
    const res = await register(test, { token_endpoint_auth_method: 'client_secret_post' })
    expect(res.status).toBe(201)
    const body = (await res.json()) as Registered
    expect(body.client_secret).toMatch(/^mocs_[A-Za-z0-9_-]{43}$/)
    const [row] = await test.sql.query<{ secret_hash: string }>(
      'SELECT secret_hash FROM oauth_clients WHERE client_id = $1',
      [body.client_id],
    )
    expect(row?.secret_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(row?.secret_hash).not.toContain(body.client_secret)
  })

  it('refuses a redirect_uri that is not https (or http on the machine itself)', async () => {
    const test = await setup()
    for (const uri of [
      'http://claude.example.com/callback',
      'https://claude.example.com/callback#x',
      'claude://callback',
    ]) {
      const res = await register(test, { redirect_uris: [uri] })
      expect(res.status).toBe(400)
      expect(((await res.json()) as OAuthError).error).toBe('invalid_redirect_uri')
    }
    expect((await register(test, { redirect_uris: ['http://localhost:8080/cb'] })).status).toBe(201)
  })

  it('refuses metadata it does not support, and a body that is not JSON', async () => {
    const test = await setup()
    const res = await register(test, { grant_types: ['client_credentials'] })
    expect(res.status).toBe(400)
    expect(((await res.json()) as OAuthError).error).toBe('invalid_client_metadata')
    const notJson = await test.app.request(`${APP_URL}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'no es json',
    })
    expect(notJson.status).toBe(400)
    expect(((await notJson.json()) as OAuthError).error).toBe('invalid_client_metadata')
  })

  it('takes 10 registrations an hour from one IP', async () => {
    const test = await setup()
    for (let i = 0; i < 10; i++) expect((await register(test)).status).toBe(201)
    const blocked = await register(test)
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('retry-after')).toBe('3600')
    expect((await register(test, {}, '198.51.100.4')).status).toBe(201)
    test.clock.now += HOUR
    expect((await register(test)).status).toBe(201)
  })

  it('counts registrations sent at once before any of them ends', async () => {
    const test = await setup()
    const answers = await Promise.all(Array.from({ length: 15 }, () => register(test)))
    const statuses = answers.map((res) => res.status).sort()
    expect(statuses).toEqual([...Array(10).fill(201), ...Array(5).fill(429)])
    expect(await test.sql.query('SELECT client_id FROM oauth_clients')).toHaveLength(10)
  })

  it('counts an IPv6 by its /64, and only the registrations that create a client', async () => {
    const test = await setup()
    for (let i = 0; i < 5; i++) {
      expect((await register(test, { redirect_uris: ['ftp://x'] }, '2001:db8:1:2::1')).status).toBe(
        400,
      )
    }
    for (let i = 1; i <= 10; i++) {
      expect((await register(test, {}, `2001:db8:1:2::${i}`)).status).toBe(201)
    }
    expect((await register(test, {}, '2001:db8:1:2:ffff::1')).status).toBe(429)
    expect((await register(test, {}, '2001:db8:1:3::1')).status).toBe(201)
  })

  it('takes 100 registrations an hour from anywhere', async () => {
    const test = await setup()
    for (let ip = 1; ip <= 10; ip++) {
      for (let i = 0; i < 10; i++) {
        expect((await register(test, {}, `198.51.100.${ip}`)).status).toBe(201)
      }
    }
    const blocked = await register(test, {}, '203.0.113.200')
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('retry-after')).toBe('3600')
    expect(await blocked.json()).toEqual({
      error: 'too_many_requests',
      error_description: 'Demasiados registros ahora mismo. Espera un rato.',
    })
    test.clock.now += HOUR
    expect((await register(test, {}, '203.0.113.200')).status).toBe(201)
  })
})

describe('GET /oauth/authorize', () => {
  it('sends a valid request to /conectar with the same query', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const query = authorizeQuery(client.client_id, pkce().challenge).toString()
    const res = await test.app.request(`${APP_URL}/oauth/authorize?${query}`)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe(`/conectar?${query}`)
  })

  it('takes a request without scope, state or resource', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const query = authorizeQuery(client.client_id, pkce().challenge)
    for (const name of ['scope', 'state', 'resource']) query.delete(name)
    const res = await test.app.request(`${APP_URL}/oauth/authorize?${query}`)
    expect(res.headers.get('location')).toBe(`/conectar?${query}`)
  })

  it('shows a page, and never redirects, until the redirect_uri is trusted', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const good = authorizeQuery(client.client_id, pkce().challenge)
    const cases: [string, URLSearchParams][] = []
    const without = (name: string) => {
      const query = new URLSearchParams(good)
      query.delete(name)
      return query
    }
    const withValue = (name: string, value: string) => {
      const query = new URLSearchParams(good)
      query.set(name, value)
      return query
    }
    cases.push(['no client_id', without('client_id')])
    cases.push(['unknown client_id', withValue('client_id', crypto.randomUUID())])
    cases.push(['no redirect_uri', without('redirect_uri')])
    cases.push(['another redirect_uri', withValue('redirect_uri', 'https://evil.example.com/cb')])
    cases.push(['a longer redirect_uri', withValue('redirect_uri', `${REDIRECT}/mas`)])
    const twice = new URLSearchParams(good)
    twice.append('redirect_uri', REDIRECT)
    cases.push(['redirect_uri twice', twice])

    for (const [name, query] of cases) {
      const res = await test.app.request(`${APP_URL}/oauth/authorize?${query}`)
      expect(res.status, name).toBe(400)
      expect(res.headers.get('location'), name).toBeNull()
      expect(res.headers.get('content-type'), name).toContain('text/html')
      expect(res.headers.get('content-security-policy'), name).toContain("default-src 'self'")
      expect(res.headers.get('cache-control'), name).toContain('no-transform')
      const html = await res.text()
      expect(html, name).toContain('No se pudo conectar')
      expect(html, name).not.toContain('<script')
    }
  })

  it('shows a page for every other error too: a link never sends the browser to a registered address', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const { challenge } = pkce()
    const cases: [Record<string, string | null>, string][] = [
      [{ response_type: null }, 'Falta response_type=code.'],
      [{ response_type: 'token' }, 'Solo se admite response_type=code.'],
      [{ code_challenge: null }, 'Falta code_challenge: PKCE es obligatorio.'],
      [{ code_challenge_method: null }, 'code_challenge_method tiene que ser S256.'],
      [{ code_challenge_method: 'plain' }, 'code_challenge_method tiene que ser S256.'],
      [{ code_challenge: 'corto' }, 'code_challenge no tiene la forma de un S256.'],
      [{ scope: 'mcp admin' }, 'El único scope es mcp.'],
      [{ resource: `${APP_URL}/api` }, `El único resource es ${MCP_URL}.`],
      [{ state: 'x'.repeat(1001) }, 'El parámetro state no es válido.'],
    ]
    for (const [changes, message] of cases) {
      const name = JSON.stringify(changes).slice(0, 60)
      const query = authorizeQuery(client.client_id, challenge)
      for (const [param, value] of Object.entries(changes)) {
        if (value === null) query.delete(param)
        else query.set(param, value)
      }
      const res = await test.app.request(`${APP_URL}/oauth/authorize?${query}`)
      expect(res.status, name).toBe(400)
      expect(res.headers.get('location'), name).toBeNull()
      expect(res.headers.get('content-type'), name).toContain('text/html')
      const html = await res.text()
      expect(html, name).toContain('No se pudo conectar')
      expect(html, name).toContain(message)
      expect(html, name).not.toContain(REDIRECT)
    }
  })

  it('treats a client_id that is not a uuid as unknown, a NUL included', async () => {
    const test = await setup()
    const nul = `${APP_URL}/oauth/authorize?client_id=%00&redirect_uri=${encodeURIComponent(REDIRECT)}`
    const page = await test.app.request(nul)
    expect(page.status).toBe(400)
    expect(await page.text()).toContain('Esta app no está registrada en Migra.')

    const asked = await test.app.request(
      `${APP_URL}/api/oauth/client?client_id=%00&redirect_uri=${encodeURIComponent(REDIRECT)}`,
      { headers: { cookie: test.cookie } },
    )
    expect(asked.status).toBe(404)

    const refused = await token(test, {
      grant_type: 'refresh_token',
      refresh_token: `mor_${'A'.repeat(43)}`,
      client_id: 'cliente\u0000',
    })
    expect(refused.status).toBe(401)
    expect(((await refused.json()) as OAuthError).error).toBe('invalid_client')
  })
})

describe('«Conectar»: /api/oauth', () => {
  it('needs a session', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const res = await test.app.request(`${APP_URL}/api/oauth/client?client_id=${client.client_id}`)
    expect(res.status).toBe(401)
    const decision = await test.app.request(
      `${APP_URL}/api/oauth/authorize`,
      jsonInit('POST', {
        approve: true,
        query: authorizeQuery(client.client_id, pkce().challenge).toString(),
      }),
    )
    expect(decision.status).toBe(401)
  })

  it('names the client and the host the code goes to, or says what is wrong', async () => {
    const test = await setup()
    const named = await publicClient(test)
    const local = 'http://localhost:6274/oauth/callback'
    const unnamed = await publicClient(test, { client_name: undefined, redirect_uris: [local] })
    const ask = async (clientId: string, redirectUri: string | null = REDIRECT) => {
      const query = new URLSearchParams({ client_id: clientId })
      if (redirectUri !== null) query.set('redirect_uri', redirectUri)
      const res = await test.app.request(`${APP_URL}/api/oauth/client?${query}`, {
        headers: { cookie: test.cookie },
      })
      return { status: res.status, body: await res.json() }
    }
    expect(await ask(named.client_id)).toEqual({
      status: 200,
      body: {
        clientName: 'Claude',
        householdName: 'Nuestra mudanza',
        redirectHost: 'claude.example.com',
      } satisfies OAuthClientResponse,
    })
    expect((await ask(unnamed.client_id, local)).body).toEqual({
      clientName: 'App sin nombre',
      householdName: 'Nuestra mudanza',
      redirectHost: 'localhost:6274',
    })

    const unknown = await ask(crypto.randomUUID())
    expect(unknown.status).toBe(404)
    expect((unknown.body as ApiErrorBody).code).toBe('not_found')

    // Only a redirect_uri the client registered, exactly.
    for (const uri of [null, 'https://evil.example.com/cb', `${REDIRECT}/`, local]) {
      const answer = await ask(named.client_id, uri)
      expect(answer.status, String(uri)).toBe(400)
      expect(answer.body as ApiErrorBody).toMatchObject({
        code: 'bad_request',
        error: expect.stringContaining('redirect_uri'),
      })
    }
  })

  it('goes through the CSRF guard', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const query = authorizeQuery(client.client_id, pkce().challenge).toString()
    const res = await test.app.request(
      `${APP_URL}/api/oauth/authorize`,
      jsonInit(
        'POST',
        { approve: true, query },
        {
          cookie: test.cookie,
          origin: 'https://evil.example.com',
        },
      ),
    )
    expect(res.status).toBe(403)
  })

  it('«Cancelar» sends access_denied back, with the state', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const query = authorizeQuery(client.client_id, pkce().challenge).toString()
    const res = await decide(test, test.cookie, query, false)
    expect(res.status).toBe(200)
    const url = new URL(((await res.json()) as AuthorizeDecisionResponse).redirectTo)
    expect(url.searchParams.get('error')).toBe('access_denied')
    expect(url.searchParams.get('state')).toBe('estado-123')
    expect(url.searchParams.get('code')).toBeNull()
  })

  it('checks the request again: 400 before the redirect_uri, the client after', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const { challenge } = pkce()
    const bad = authorizeQuery(client.client_id, challenge, { redirect_uri: 'https://x.test/cb' })
    const res = await decide(test, test.cookie, bad.toString())
    expect(res.status).toBe(400)
    const body = (await res.json()) as ApiErrorBody
    expect(body.code).toBe('bad_request')
    expect(body.error).toContain('redirect_uri')

    const plain = authorizeQuery(client.client_id, challenge, { code_challenge_method: 'plain' })
    const back = await decide(test, test.cookie, `?${plain}`)
    expect(back.status).toBe(200)
    const url = new URL(((await back.json()) as AuthorizeDecisionResponse).redirectTo)
    expect(url.searchParams.get('error')).toBe('invalid_request')
    expect(url.searchParams.get('code')).toBeNull()

    const malformed = await test.app.request(
      `${APP_URL}/api/oauth/authorize`,
      jsonInit('POST', { approve: 'sí', query: 1 }, { cookie: test.cookie }),
    )
    expect(malformed.status).toBe(400)
  })

  it('keeps the query of the redirect_uri itself', async () => {
    const test = await setup()
    const withQuery = `${REDIRECT}?desde=migra`
    const client = await publicClient(test, { redirect_uris: [withQuery] })
    const query = authorizeQuery(client.client_id, pkce().challenge, { redirect_uri: withQuery })
    const res = await decide(test, test.cookie, query.toString())
    const url = new URL(((await res.json()) as AuthorizeDecisionResponse).redirectTo)
    expect(url.searchParams.get('desde')).toBe('migra')
    expect(url.searchParams.get('code')).toMatch(/^moc_[A-Za-z0-9_-]{43}$/)
  })

  it('takes 10 decisions in a row from one account, then one every 6 seconds', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const query = authorizeQuery(client.client_id, pkce().challenge).toString()
    for (let i = 0; i < 10; i++) {
      expect((await decide(test, test.cookie, query, i % 2 === 0)).status).toBe(200)
    }
    const blocked = await decide(test, test.cookie, query)
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('retry-after')).toBe('6')
    expect(((await blocked.json()) as ApiErrorBody).code).toBe('too_many_requests')

    const bea = await test.register({ name: 'Bea', email: 'bea@example.com' })
    expect((await decide(test, bea, query)).status).toBe(200)
    test.clock.now += 6000
    expect((await decide(test, test.cookie, query)).status).toBe(200)
  })

  it('keeps one unused code per app: a new «Permitir» replaces the one before', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const other = await publicClient(test)
    const first = pkce()
    const second = pkce()
    const elsewhere = pkce()
    const old = await approve(test, test.cookie, client.client_id, first.challenge)
    const kept = await approve(test, test.cookie, other.client_id, elsewhere.challenge)
    const fresh = await approve(test, test.cookie, client.client_id, second.challenge)
    const exchange = (clientId: string, code: string, verifier: string) =>
      token(test, {
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT,
        code_verifier: verifier,
        client_id: clientId,
      })

    const replaced = await exchange(client.client_id, old, first.verifier)
    expect(replaced.status).toBe(400)
    expect(((await replaced.json()) as OAuthError).error).toBe('invalid_grant')
    expect((await exchange(client.client_id, fresh, second.verifier)).status).toBe(200)
    expect((await exchange(other.client_id, kept, elsewhere.verifier)).status).toBe(200)
  })

  it('gives no code from a session that ended meanwhile (a password change ends them all)', async () => {
    const test = await setup()
    const oauth = new OAuthStore(test.sql, () => test.clock.now)
    const client = await publicClient(test)
    const [session] = await test.sql.query<{ token_hash: string; user_id: string }>(
      'SELECT token_hash, user_id FROM sessions',
    )
    if (!session) throw new Error('no session')
    const issue = (sessionHash: string) =>
      oauth.issueCode({
        clientId: client.client_id,
        userId: session.user_id,
        sessionHash,
        redirectUri: REDIRECT,
        codeChallenge: pkce().challenge,
        resource: null,
      })
    expect(await issue(session.token_hash)).toMatch(/^moc_/)
    expect(await issue('otra-sesion')).toBeNull()

    await test.sql.query('UPDATE users SET password_hash = $2 WHERE id = $1', [
      session.user_id,
      `$2b$04$${'x'.repeat(53)}`,
    ])
    expect(await issue(session.token_hash)).toBeNull()
    expect(await test.sql.query('SELECT code_hash FROM oauth_codes')).toEqual([])
  })
})

describe('POST /oauth/token', () => {
  it('exchanges a code for tokens, with no-store', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const { verifier, challenge } = pkce()
    const code = await approve(test, test.cookie, client.client_id, challenge)
    const res = await token(test, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      code_verifier: verifier,
      client_id: client.client_id,
      resource: MCP_URL,
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = (await res.json()) as TokenBody
    expect(body).toEqual({
      access_token: expect.stringMatching(/^moa_[A-Za-z0-9_-]{43}$/),
      token_type: 'Bearer',
      expires_in: 3600,
      refresh_token: expect.stringMatching(/^mor_[A-Za-z0-9_-]{43}$/),
      scope: 'mcp',
    })
    // Only hashes in the database.
    const rows = await test.sql.query<{ token_hash: string }>('SELECT token_hash FROM oauth_tokens')
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/)
      expect([body.access_token, body.refresh_token]).not.toContain(row.token_hash)
    }
  })

  it('refuses a wrong PKCE verifier, and the code still works with the right one', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const { verifier, challenge } = pkce()
    const code = await approve(test, test.cookie, client.client_id, challenge)
    const exchange = (codeVerifier: string) =>
      token(test, {
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT,
        code_verifier: codeVerifier,
        client_id: client.client_id,
      })
    for (const wrong of [pkce().verifier, challenge, 'corto']) {
      const res = await exchange(wrong)
      expect(res.status).toBe(400)
      expect(((await res.json()) as OAuthError).error).toBe('invalid_grant')
    }
    expect((await exchange(verifier)).status).toBe(200)
  })

  it('refuses another redirect_uri, another client, an expired code and a made-up one', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const other = await publicClient(test)
    const { verifier, challenge } = pkce()
    const code = await approve(test, test.cookie, client.client_id, challenge)
    const base = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      code_verifier: verifier,
      client_id: client.client_id,
    }
    for (const form of [
      { ...base, redirect_uri: `${REDIRECT}/otra` },
      { ...base, client_id: other.client_id },
      { ...base, code: `moc_${'A'.repeat(43)}` },
    ]) {
      const res = await token(test, form)
      expect(res.status).toBe(400)
      expect(((await res.json()) as OAuthError).error).toBe('invalid_grant')
    }
    test.clock.now += 61_000
    expect((await token(test, base)).status).toBe(400)
  })

  it('revokes everything issued to the client when a code comes back a second time', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const { verifier, challenge } = pkce()
    const code = await approve(test, test.cookie, client.client_id, challenge)
    const form = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      code_verifier: verifier,
      client_id: client.client_id,
    }
    const first = (await (await token(test, form)).json()) as TokenBody
    expect((await mcp(test, bearer(first.access_token))).status).toBe(200)

    const again = await token(test, form)
    expect(again.status).toBe(400)
    expect(((await again.json()) as OAuthError).error).toBe('invalid_grant')
    expect((await mcp(test, bearer(first.access_token))).status).toBe(401)
    expect((await refresh(test, client.client_id, first.refresh_token)).status).toBe(400)
    expect(await connections(test, test.cookie)).toEqual([])
  })

  it('still catches a used code that comes back after it expired', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const { verifier, challenge } = pkce()
    const code = await approve(test, test.cookie, client.client_id, challenge)
    const form = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      code_verifier: verifier,
      client_id: client.client_id,
    }
    const first = (await (await token(test, form)).json()) as TokenBody
    test.clock.now += 10 * 60_000
    await new OAuthStore(test.sql, () => test.clock.now).deleteExpiredCodes()
    expect((await token(test, form)).status).toBe(400)
    expect((await mcp(test, bearer(first.access_token))).status).toBe(401)
  })

  it('rotates the refresh token on every use', async () => {
    const test = await setup()
    const { client, tokens } = await connectClient(test, test.cookie)
    test.clock.now += 2 * HOUR
    expect((await mcp(test, bearer(tokens.access_token))).status).toBe(401)

    const res = await refresh(test, client.client_id, tokens.refresh_token)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const next = (await res.json()) as TokenBody
    expect(next.refresh_token).not.toBe(tokens.refresh_token)
    expect(next.access_token).not.toBe(tokens.access_token)
    expect((await mcp(test, bearer(next.access_token))).status).toBe(200)

    const after = (await (
      await refresh(test, client.client_id, next.refresh_token)
    ).json()) as TokenBody
    expect((await mcp(test, bearer(after.access_token))).status).toBe(200)
  })

  it('revokes everything when a rotated refresh token comes back', async () => {
    const test = await setup()
    const { client, tokens } = await connectClient(test, test.cookie)
    const next = (await (
      await refresh(test, client.client_id, tokens.refresh_token)
    ).json()) as TokenBody

    const reused = await refresh(test, client.client_id, tokens.refresh_token)
    expect(reused.status).toBe(400)
    expect(((await reused.json()) as OAuthError).error).toBe('invalid_grant')
    expect((await mcp(test, bearer(next.access_token))).status).toBe(401)
    expect((await refresh(test, client.client_id, next.refresh_token)).status).toBe(400)
    expect(await connections(test, test.cookie)).toEqual([])
  })

  it('takes 5 refreshes of one grant in a row, then one a minute', async () => {
    const test = await setup()
    const { client, tokens } = await connectClient(test, test.cookie)
    let current = tokens.refresh_token
    for (let i = 0; i < 5; i++) {
      const res = await refresh(test, client.client_id, current)
      expect(res.status).toBe(200)
      current = ((await res.json()) as TokenBody).refresh_token
    }
    const blocked = await refresh(test, client.client_id, current)
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('retry-after')).toBe('60')
    expect(blocked.headers.get('cache-control')).toBe('no-store')
    expect(((await blocked.json()) as OAuthError).error).toBe('too_many_requests')

    // Another app of the account has its own; tokens that do not exist never count.
    const other = await connectClient(test, test.cookie)
    expect((await refresh(test, other.client.client_id, other.tokens.refresh_token)).status).toBe(
      200,
    )
    for (let i = 0; i < 10; i++) {
      const invented = await refresh(test, client.client_id, `mor_${'B'.repeat(43)}`)
      expect(invented.status).toBe(400)
    }
    // The refused token was not used: a minute later it works.
    test.clock.now += 60_000
    expect((await refresh(test, client.client_id, current)).status).toBe(200)
  })

  it('keeps the first rotated refresh token and the latest ones, not one per hour', async () => {
    const test = await setup()
    const connectedAt = new Date(test.clock.now).toISOString()
    const { client, tokens } = await connectClient(test, test.cookie)
    const used: string[] = []
    let current = tokens.refresh_token
    for (let i = 0; i < 15; i++) {
      test.clock.now += HOUR
      const res = await refresh(test, client.client_id, current)
      expect(res.status).toBe(200)
      used.push(current)
      current = ((await res.json()) as TokenBody).refresh_token
    }
    const [rotated] = await test.sql.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM oauth_tokens WHERE kind = 'refresh' AND rotated_at IS NOT NULL",
    )
    expect(rotated?.n).toBe(ROTATED_KEPT)
    // «Desde el…» still counts from the connection.
    expect((await connections(test, test.cookie))[0]?.connectedAt).toBe(connectedAt)

    // One that went is just unknown; the first and the latest still give a theft away.
    expect((await refresh(test, client.client_id, used[3] ?? '')).status).toBe(400)
    expect(await connections(test, test.cookie)).toHaveLength(1)
    expect((await refresh(test, client.client_id, used[0] ?? '')).status).toBe(400)
    expect(await connections(test, test.cookie)).toEqual([])
    expect((await refresh(test, client.client_id, current)).status).toBe(400)
  })

  it('refuses a refresh token of another client, or an expired one', async () => {
    const test = await setup()
    const { client, tokens } = await connectClient(test, test.cookie)
    const other = await publicClient(test)
    expect((await refresh(test, other.client_id, tokens.refresh_token)).status).toBe(400)
    test.clock.now += 91 * DAY
    expect((await refresh(test, client.client_id, tokens.refresh_token)).status).toBe(400)
  })

  it('authenticates confidential clients with the secret, by Basic or in the form', async () => {
    const test = await setup()
    for (const method of ['client_secret_basic', 'client_secret_post']) {
      const client = (await (
        await register(test, { token_endpoint_auth_method: method })
      ).json()) as Registered
      const secret = client.client_secret ?? ''
      const { verifier, challenge } = pkce()
      const code = await approve(test, test.cookie, client.client_id, challenge)
      const form = {
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT,
        code_verifier: verifier,
      }
      const basic = `Basic ${Buffer.from(`${client.client_id}:${secret}`).toString('base64')}`

      const noSecret = await token(test, { ...form, client_id: client.client_id })
      expect(noSecret.status).toBe(401)
      expect(((await noSecret.json()) as OAuthError).error).toBe('invalid_client')
      const wrongBasic = await token(test, form, {
        authorization: `Basic ${Buffer.from(`${client.client_id}:mocs_mal`).toString('base64')}`,
      })
      expect(wrongBasic.status).toBe(401)
      expect(wrongBasic.headers.get('www-authenticate')).toBe('Basic realm="migra"')

      const ok =
        method === 'client_secret_basic'
          ? await token(test, form, { authorization: basic })
          : await token(test, { ...form, client_id: client.client_id, client_secret: secret })
      expect(ok.status).toBe(200)
    }
  })

  it('answers the errors of RFC 6749 §5.2', async () => {
    const test = await setup()
    const client = await publicClient(test)
    const expectError = async (res: Response, status: number, error: string) => {
      expect(res.status).toBe(status)
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(((await res.json()) as OAuthError).error).toBe(error)
    }
    await expectError(
      await token(test, { grant_type: 'authorization_code' }),
      401,
      'invalid_client',
    )
    await expectError(
      await token(test, { grant_type: 'authorization_code', client_id: crypto.randomUUID() }),
      401,
      'invalid_client',
    )
    await expectError(
      await token(test, { grant_type: 'client_credentials', client_id: client.client_id }),
      400,
      'unsupported_grant_type',
    )
    await expectError(await token(test, { client_id: client.client_id }), 400, 'invalid_request')
    await expectError(
      await token(test, { grant_type: 'authorization_code', client_id: client.client_id }),
      400,
      'invalid_request',
    )
    await expectError(
      await token(test, {
        grant_type: 'refresh_token',
        client_id: client.client_id,
        refresh_token: 'x',
        scope: 'admin',
      }),
      400,
      'invalid_scope',
    )
    await expectError(
      await token(test, {
        grant_type: 'refresh_token',
        client_id: client.client_id,
        refresh_token: 'x',
        resource: `${APP_URL}/otro`,
      }),
      400,
      'invalid_target',
    )
    const json = await test.app.request(`${APP_URL}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grant_type: 'refresh_token', client_id: client.client_id }),
    })
    await expectError(json, 400, 'invalid_request')
  })
})

describe('/mcp with an OAuth access token', () => {
  it('does the whole flow: register, «Permitir», token and tools/list with the SDK', async () => {
    const test = await setup()
    const { tokens } = await connectClient(test, test.cookie)

    const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
      fetch: async (url, init) => {
        const target = new URL(String(url))
        const sent = new Headers(init?.headers)
        sent.set('host', target.host)
        return test.app.request(target.toString(), { ...init, headers: sent })
      },
      requestInit: { headers: bearer(tokens.access_token) },
    })
    const client = new Client({ name: 'pruebas', version: '1.0.0' })
    await client.connect(transport)
    onTestFinished(() => client.close())
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name)).toContain('add_tasks')

    await client.callTool({
      name: 'add_tasks',
      arguments: { tasks: [{ title: 'Renovar el pasaporte', topic: 'Legal' }] },
    })
    const res = await test.app.request(`${APP_URL}/api/household`, {
      headers: { cookie: test.cookie },
    })
    const snapshot = (await res.json()) as HouseholdSnapshot
    expect(snapshot.tasks.map((task) => [task.title, task.topic])).toEqual([
      ['Renovar el pasaporte', 'legal'],
    ])
  })

  it('says 401 invalid_token to an expired, revoked, refresh or made-up token', async () => {
    const test = await setup()
    const { client, tokens } = await connectClient(test, test.cookie)
    const expectInvalid = async (credential: string) => {
      const res = await mcp(test, bearer(credential))
      expect(res.status).toBe(401)
      expect(res.headers.get('www-authenticate')).toContain('error="invalid_token"')
    }
    expect((await mcp(test, bearer(tokens.access_token))).status).toBe(200)
    await expectInvalid(tokens.refresh_token)
    await expectInvalid(`moa_${'A'.repeat(43)}`)

    test.clock.now += HOUR
    await expectInvalid(tokens.access_token)

    const next = (await (
      await refresh(test, client.client_id, tokens.refresh_token)
    ).json()) as TokenBody
    expect((await mcp(test, bearer(next.access_token))).status).toBe(200)
    const res = await test.app.request(
      `${APP_URL}/api/connections/${client.client_id}`,
      jsonInit('DELETE', undefined, { cookie: test.cookie }),
    )
    expect(res.status).toBe(204)
    await expectInvalid(next.access_token)
  })

  it('keeps answering 401 to refused tokens, never 429, so an app learns to renew its token', async () => {
    const test = await setup()
    const { tokens } = await connectClient(test, test.cookie)
    const from = (ip: string, credential: string) =>
      mcp(test, { 'cf-connecting-ip': ip, ...bearer(credential) })
    const invented = `moa_${'C'.repeat(43)}`
    for (let i = 0; i < 70; i++) {
      const res = await from('203.0.113.7', invented)
      expect(res.status).toBe(401)
      expect(res.headers.get('www-authenticate')).toContain('error="invalid_token"')
    }
    // Claude's apps share their IPs: a valid token from the same one gets in.
    expect((await from('203.0.113.7', tokens.access_token)).status).toBe(200)
  })
})

describe('the account', () => {
  it('a password change revokes the OAuth tokens and codes', async () => {
    const test = await setup()
    const { client, tokens } = await connectClient(test, test.cookie)
    const { challenge } = pkce()
    await approve(test, test.cookie, client.client_id, challenge)

    await test.sql.query(
      "UPDATE users SET password_hash = crypt('otra-contrasena-larga', gen_salt('bf', 4)) WHERE email = $1",
      ['ana@example.com'],
    )
    expect((await mcp(test, bearer(tokens.access_token))).status).toBe(401)
    expect((await refresh(test, client.client_id, tokens.refresh_token)).status).toBe(400)
    const [left] = await test.sql.query<{ codes: number; tokens: number }>(
      `SELECT (SELECT count(*)::int FROM oauth_codes) AS codes,
              (SELECT count(*)::int FROM oauth_tokens) AS tokens`,
    )
    expect(left).toEqual({ codes: 0, tokens: 0 })
  })

  it('keeps two accounts apart', async () => {
    const test = await setup()
    const bea = await test.register({ name: 'Bea', email: 'bea@example.com' })
    const { client, tokens } = await connectClient(test, test.cookie)

    expect(await connections(test, bea)).toEqual([])
    const res = await test.app.request(
      `${APP_URL}/api/connections/${client.client_id}`,
      jsonInit('DELETE', undefined, { cookie: bea }),
    )
    expect(res.status).toBe(404)
    expect((await mcp(test, bearer(tokens.access_token))).status).toBe(200)

    // Ana's token writes in Ana's household, never in Bea's.
    const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
      fetch: async (url, init) => {
        const sent = new Headers(init?.headers)
        sent.set('host', 'migra.example.com')
        return test.app.request(String(url), { ...init, headers: sent })
      },
      requestInit: { headers: bearer(tokens.access_token) },
    })
    const mcpClient = new Client({ name: 'pruebas', version: '1.0.0' })
    await mcpClient.connect(transport)
    onTestFinished(() => mcpClient.close())
    await mcpClient.callTool({
      name: 'add_tasks',
      arguments: { tasks: [{ title: 'Vender la bici', topic: 'Ventas' }] },
    })
    const householdOf = async (cookie: string) =>
      (await (
        await test.app.request(`${APP_URL}/api/household`, { headers: { cookie } })
      ).json()) as HouseholdSnapshot
    expect((await householdOf(test.cookie)).tasks).toHaveLength(1)
    expect((await householdOf(bea)).tasks).toHaveLength(0)

    // Bea allowing the same client is her own connection.
    const { challenge, verifier } = pkce()
    const code = await approve(test, bea, client.client_id, challenge)
    const beaTokens = (await (
      await token(test, {
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT,
        code_verifier: verifier,
        client_id: client.client_id,
      })
    ).json()) as TokenBody
    expect(await connections(test, bea)).toHaveLength(1)
    await test.app.request(
      `${APP_URL}/api/connections/${client.client_id}`,
      jsonInit('DELETE', undefined, { cookie: bea }),
    )
    expect((await mcp(test, bearer(beaTokens.access_token))).status).toBe(401)
    expect((await mcp(test, bearer(tokens.access_token))).status).toBe(200)
  })
})

describe('/api/connections', () => {
  it('lists each connected app once, newest first, with its first connection and last use', async () => {
    const test = await setup()
    const start = test.clock.now
    const first = await connectClient(test, test.cookie, { client_name: 'Claude' })
    test.clock.now += HOUR
    const second = await connectClient(test, test.cookie, { client_name: undefined })

    expect(await connections(test, test.cookie)).toEqual([
      {
        clientId: second.client.client_id,
        clientName: 'App sin nombre',
        connectedAt: new Date(start + HOUR).toISOString(),
        lastUsedAt: null,
      },
      {
        clientId: first.client.client_id,
        clientName: 'Claude',
        connectedAt: new Date(start).toISOString(),
        lastUsedAt: null,
      },
    ])

    // Rotating does not move «connected since»; using it on /mcp sets the last use.
    test.clock.now += HOUR
    const next = (await (
      await refresh(test, first.client.client_id, first.tokens.refresh_token)
    ).json()) as TokenBody
    test.clock.now += 1000
    expect((await mcp(test, bearer(next.access_token))).status).toBe(200)
    const usedAt = new Date(test.clock.now).toISOString()
    const listed = await connections(test, test.cookie)
    expect(listed.find((c) => c.clientId === first.client.client_id)).toMatchObject({
      connectedAt: new Date(start).toISOString(),
      lastUsedAt: usedAt,
    })

    // Written at most once a minute.
    test.clock.now += 30_000
    await mcp(test, bearer(next.access_token))
    const again = await connections(test, test.cookie)
    expect(again.find((c) => c.clientId === first.client.client_id)?.lastUsedAt).toBe(usedAt)
    test.clock.now += 30_000
    await mcp(test, bearer(next.access_token))
    const later = await connections(test, test.cookie)
    expect(later.find((c) => c.clientId === first.client.client_id)?.lastUsedAt).toBe(
      new Date(test.clock.now).toISOString(),
    )

    // The last use survives the cleanup of its expired access token.
    test.clock.now += 2 * HOUR
    await new OAuthStore(test.sql, () => test.clock.now).deleteExpiredTokens()
    const cleaned = await connections(test, test.cookie)
    expect(cleaned.find((c) => c.clientId === first.client.client_id)?.lastUsedAt).toBe(
      new Date(test.clock.now - 2 * HOUR).toISOString(),
    )
  })

  it('disconnects an app: 204, then 404', async () => {
    const test = await setup()
    const { client, tokens } = await connectClient(test, test.cookie)
    const remove = (clientId: string) =>
      test.app.request(
        `${APP_URL}/api/connections/${clientId}`,
        jsonInit('DELETE', undefined, { cookie: test.cookie }),
      )
    expect((await remove(client.client_id)).status).toBe(204)
    expect(await connections(test, test.cookie)).toEqual([])
    expect((await refresh(test, client.client_id, tokens.refresh_token)).status).toBe(400)
    expect((await remove(client.client_id)).status).toBe(404)
    expect((await remove('no-es-un-uuid')).status).toBe(404)
    expect((await remove(crypto.randomUUID())).status).toBe(404)
  })

  it('needs a session', async () => {
    const test = await setup()
    expect((await test.app.request(`${APP_URL}/api/connections`)).status).toBe(401)
  })

  it('stops listing an app whose refresh token expired', async () => {
    const test = await setup()
    await connectClient(test, test.cookie)
    test.clock.now += 90 * DAY
    // The session of 30 days ended long ago.
    expect(await connections(test, await test.login('ana@example.com'))).toEqual([])
  })
})

describe('locks against a revocation that runs at the same time', () => {
  /** The statements a store sends, in order, through a Sql that records them. */
  function recording(sql: Sql) {
    const log: string[] = []
    const wrap = (target: Sql): Sql => ({
      query: (text, params) => {
        log.push(text.replace(/\s+/g, ' ').trim())
        return target.query(text, params)
      },
      exec: (text) => target.exec(text),
      transaction: (fn) => target.transaction((tx) => fn(wrap(tx))),
      close: () => target.close(),
    })
    return { sql: wrap(sql), log }
  }
  const index = (log: string[], pattern: RegExp) => log.findIndex((line) => pattern.test(line))

  it('takes the account before any code or token, for «Permitir», exchanges, refreshes and disconnects', async () => {
    const test = await setup()
    const { sql, log } = recording(test.sql)
    const oauth = new OAuthStore(sql, () => test.clock.now)
    const client = await publicClient(test)
    const { verifier, challenge } = pkce()
    const [session] = await test.sql.query<{ token_hash: string; user_id: string }>(
      'SELECT token_hash, user_id FROM sessions',
    )
    const userId = session?.user_id ?? ''
    const code = await oauth.issueCode({
      clientId: client.client_id,
      userId,
      sessionHash: session?.token_hash ?? '',
      redirectUri: REDIRECT,
      codeChallenge: challenge,
      resource: null,
    })
    if (code === null) throw new Error('no code')
    const lock = /FROM users WHERE id = \$1 FOR NO KEY UPDATE/
    expect(index(log, lock)).toBe(0)
    expect(index(log, lock)).toBeLessThan(index(log, /INSERT INTO oauth_codes/))

    log.length = 0

    const exchanged = await oauth.exchangeCode({
      code,
      clientId: client.client_id,
      redirectUri: REDIRECT,
      codeVerifier: verifier,
    })
    if (!exchanged.ok) throw new Error('exchange failed')
    const exchangeLock = index(log, lock)
    expect(exchangeLock).toBeGreaterThanOrEqual(0)
    expect(exchangeLock).toBeLessThan(index(log, /FROM oauth_codes .* FOR UPDATE/))

    log.length = 0
    expect(
      (
        await oauth.refresh({
          refreshToken: exchanged.tokens.refresh_token,
          clientId: client.client_id,
        })
      ).ok,
    ).toBe(true)
    const refreshLock = index(log, lock)
    expect(refreshLock).toBeGreaterThanOrEqual(0)
    expect(refreshLock).toBeLessThan(index(log, /FROM oauth_tokens .* FOR UPDATE/))
    expect(refreshLock).toBeLessThan(index(log, /INSERT INTO oauth_tokens/))

    log.length = 0
    expect(await oauth.disconnect(userId, client.client_id)).toBe(true)
    expect(index(log, lock)).toBe(0)
    expect(index(log, lock)).toBeLessThan(index(log, /UPDATE oauth_tokens SET revoked_at/))
  })
})

describe('cleanup', () => {
  it('removes expired codes and tokens, and nothing alive', async () => {
    const test = await setup()
    const oauth = new OAuthStore(test.sql, () => test.clock.now)
    await connectClient(test, test.cookie)
    const client = await publicClient(test)
    await approve(test, test.cookie, client.client_id, pkce().challenge)

    expect(await oauth.deleteExpiredCodes()).toBe(0)
    expect(await oauth.deleteExpiredTokens()).toBe(0)
    test.clock.now += HOUR
    expect(await oauth.deleteExpiredTokens()).toBe(1)
    // Codes stay a day past their expiry, to catch a replay.
    expect(await oauth.deleteExpiredCodes()).toBe(0)
    test.clock.now += DAY - HOUR
    expect(await oauth.deleteExpiredCodes()).toBe(0)
    test.clock.now += 61_000
    expect(await oauth.deleteExpiredCodes()).toBe(2)
    test.clock.now += 90 * DAY
    expect(await oauth.deleteExpiredTokens()).toBe(1)
  })

  it('removes the clients that never got «Permitir», a week after they registered', async () => {
    const test = await setup()
    const oauth = new OAuthStore(test.sql, () => test.clock.now)
    const unused = await publicClient(test)
    const cancelled = await publicClient(test)
    const { client: connected } = await connectClient(test, test.cookie)
    const approved = await publicClient(test)
    await approve(test, test.cookie, approved.client_id, pkce().challenge)
    const query = authorizeQuery(cancelled.client_id, pkce().challenge).toString()
    expect((await decide(test, test.cookie, query, false)).status).toBe(200)

    test.clock.now += UNUSED_CLIENT_KEPT_MS
    expect(await oauth.deleteUnusedClients()).toBe(0)
    test.clock.now += 1
    expect(await oauth.deleteUnusedClients()).toBe(2)
    expect(await oauth.findClient(unused.client_id)).toBeNull()
    expect(await oauth.findClient(cancelled.client_id)).toBeNull()

    // One that got «Permitir» stays, also once its codes and tokens are gone:
    // Claude comes back with its client_id when it has to ask again.
    test.clock.now += 100 * DAY
    await oauth.deleteExpiredCodes()
    await oauth.deleteExpiredTokens()
    expect(await oauth.deleteUnusedClients()).toBe(0)
    expect(await oauth.findClient(connected.client_id)).not.toBeNull()
    expect(await oauth.findClient(approved.client_id)).not.toBeNull()
  })
})
