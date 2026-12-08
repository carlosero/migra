import { createHash, randomBytes } from 'node:crypto'
import { type APIRequestContext, type APIResponse, expect, type Page, test } from '@playwright/test'
import { anotherIp, PASSWORD, register } from './helpers'

// Nothing here is about the service worker, and without it page.route sees every navigation.
test.use({ serviceWorkers: 'block' })

const MCP_HEADERS = {
  accept: 'application/json, text/event-stream',
  'content-type': 'application/json',
}
const PROTOCOL_VERSION = '2025-06-18'

/** The name the client of these tests registers with. */
const CLIENT_NAME = 'Cliente de prueba'
/** The client's redirect_uri: a page of this origin that the tests serve (see beforeEach). */
const CALLBACK = '/vuelta'

interface RegisteredClient {
  client_id: string
  client_id_issued_at: number
  client_secret?: string
  client_name: string
  redirect_uris: string[]
  grant_types: string[]
  response_types: string[]
  token_endpoint_auth_method: string
  scope: string
}

interface TokenPair {
  access_token: string
  refresh_token: string
  token_type: string
  expires_in: number
  scope: string
}

/** The origin the tests talk to, which is also the issuer (APP_URL). */
function originOf(baseURL: string | undefined): string {
  return new URL(baseURL ?? '').origin
}

let registration: Promise<RegisteredClient> | undefined

/**
 * The client of this file, registered once (RFC 7591) and shared by its tests,
 * each with an account of its own: the server takes 100 registrations an hour
 * in all, for every spec that runs against it.
 */
function sharedClient(request: APIRequestContext, origin: string): Promise<RegisteredClient> {
  registration ??= (async () => {
    const res = await request.post('/oauth/register', {
      data: {
        client_name: CLIENT_NAME,
        redirect_uris: [`${origin}${CALLBACK}`],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      },
      headers: { 'cf-connecting-ip': anotherIp() },
    })
    // A 429 means the registrations of the hour are spent: it fails here, without retrying.
    expect(res.status(), await res.text()).toBe(201)
    expect(res.headers()['cache-control']).toBe('no-store')
    return (await res.json()) as RegisteredClient
  })()
  return registration
}

/** PKCE (RFC 7636): the verifier stays with the client, the S256 challenge goes in the link. */
function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

/** The query of /oauth/authorize, as Claude sends it. */
function authorizeQuery(clientId: string, challenge: string, state: string, origin: string) {
  return new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: `${origin}${CALLBACK}`,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    scope: 'mcp',
    resource: `${origin}/mcp`,
  }).toString()
}

/** What the client gets after a decision on «Conectar»: the query of its redirect_uri. */
async function clientAnswer(page: Page, decide: () => Promise<void>): Promise<URLSearchParams> {
  const back = page.waitForURL((url) => url.pathname === CALLBACK)
  await decide()
  await back
  return new URL(page.url()).searchParams
}

/** «Conectar» with a session: who asks, for what, where it goes back; then «Permitir». */
async function allow(page: Page, query: string, origin: string): Promise<URLSearchParams> {
  await page.goto(`/oauth/authorize?${query}`)
  await expect(page).toHaveURL(/\/conectar\?/)
  await expect(
    page.getByRole('heading', {
      name: `«${CLIENT_NAME}» quiere usar los pendientes de «Nuestra mudanza»`,
    }),
  ).toBeVisible()
  await expect(page.getByText(`Al permitir, volverás a ${new URL(origin).host}.`)).toBeVisible()
  const permit = page.getByRole('button', { name: 'Permitir' })
  // It arms itself after a second with the page in front (against clickjacking).
  await expect(permit).toBeEnabled()
  return clientAnswer(page, () => permit.click())
}

/** The code of an answer, checked without printing it: it is a credential. */
function codeOf(answer: URLSearchParams): string {
  const code = answer.get('code') ?? ''
  expect(
    /^moc_[A-Za-z0-9_-]{43}$/.test(code),
    'an authorization code: moc_ and 43 characters',
  ).toBe(true)
  return code
}

function tokenRequest(request: APIRequestContext, form: Record<string, string>) {
  return request.post('/oauth/token', { form })
}

/** The code for tokens (authorization_code with PKCE): they must come. */
async function exchange(
  request: APIRequestContext,
  { clientId, code, verifier, origin }: Record<'clientId' | 'code' | 'verifier' | 'origin', string>,
): Promise<TokenPair> {
  const res = await tokenRequest(request, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: `${origin}${CALLBACK}`,
    client_id: clientId,
    code_verifier: verifier,
    resource: `${origin}/mcp`,
  })
  expect(res.status(), await res.text()).toBe(200)
  expect(res.headers()['cache-control']).toBe('no-store')
  const tokens = (await res.json()) as TokenPair
  // Field by field: a failure never prints the tokens themselves.
  const { token_type, expires_in, scope } = tokens
  expect({ token_type, expires_in, scope }).toEqual({
    token_type: 'Bearer',
    expires_in: 3600,
    scope: 'mcp',
  })
  expect(/^moa_[A-Za-z0-9_-]{43}$/.test(tokens.access_token), 'an access token: moa_').toBe(true)
  expect(/^mor_[A-Za-z0-9_-]{43}$/.test(tokens.refresh_token), 'a refresh token: mor_').toBe(true)
  return tokens
}

function refresh(request: APIRequestContext, clientId: string, refreshToken: string) {
  return tokenRequest(request, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId,
  })
}

/** The JSON-RPC answer of /mcp, whether it came as JSON or as one SSE event. */
async function rpcResult<T>(res: APIResponse): Promise<T | undefined> {
  const body = await res.text()
  const json = body.trimStart().startsWith('{')
    ? body
    : body
        .split('\n')
        .find((line) => line.startsWith('data: '))
        ?.slice('data: '.length)
  return json === undefined ? undefined : (JSON.parse(json) as { result?: T }).result
}

/** One JSON-RPC message to /mcp with an access token. */
function mcp(request: APIRequestContext, accessToken: string, message: object, initialized = true) {
  return request.post('/mcp', {
    headers: {
      ...MCP_HEADERS,
      authorization: `Bearer ${accessToken}`,
      ...(initialized ? { 'mcp-protocol-version': PROTOCOL_VERSION } : {}),
    },
    data: message,
  })
}

function toolsList(request: APIRequestContext, accessToken: string) {
  return mcp(request, accessToken, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
}

/** What Claude does with its access token: the handshake, then the tools. */
async function toolsOf(request: APIRequestContext, accessToken: string): Promise<string[]> {
  const initialize = await mcp(
    request,
    accessToken,
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: CLIENT_NAME, version: '1.0.0' },
      },
    },
    false,
  )
  expect(initialize.status()).toBe(200)
  const server = await rpcResult<{ serverInfo: { name: string } }>(initialize)
  expect(server?.serverInfo.name).toBe('migra')
  const initialized = await mcp(request, accessToken, {
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  })
  expect(initialized.status()).toBe(202)

  const listed = await toolsList(request, accessToken)
  expect(listed.status()).toBe(200)
  const result = await rpcResult<{ tools: { name: string }[] }>(listed)
  return (result?.tools ?? []).map((tool) => tool.name).sort()
}

// The client's redirect_uri: the page that would read the answer, served here by the test.
test.beforeEach(async ({ page }) => {
  await page.route(
    (url) => url.pathname === CALLBACK,
    (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><title>${CLIENT_NAME}</title><p>De vuelta en el cliente.</p>`,
      }),
  )
})

test('el 401 de /mcp lleva a los metadatos: el recurso protegido y su servidor de autorización', async ({
  request,
  baseURL,
}) => {
  const origin = originOf(baseURL)
  // The first thing a client meets: /mcp without a credential.
  const challenge = await request.post('/mcp', {
    headers: MCP_HEADERS,
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  })
  expect(challenge.status()).toBe(401)
  const resourceMetadata = /^Bearer resource_metadata="([^"]+)"$/.exec(
    challenge.headers()['www-authenticate'] ?? '',
  )?.[1]
  expect(resourceMetadata).toBe(`${origin}/.well-known/oauth-protected-resource`)

  // RFC 9728, open to the clients that live in a browser.
  const fromBrowser = { origin: 'https://cliente.example.com' }
  const resource = await request.get(resourceMetadata ?? '', { headers: fromBrowser })
  expect(resource.status()).toBe(200)
  expect(resource.headers()['access-control-allow-origin']).toBe('*')
  expect(await resource.json()).toEqual({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    scopes_supported: ['mcp'],
    bearer_methods_supported: ['header'],
    resource_name: 'Migra',
  })

  // RFC 8414, at the issuer the resource names.
  const server = await request.get(`${origin}/.well-known/oauth-authorization-server`, {
    headers: fromBrowser,
  })
  expect(server.status()).toBe(200)
  expect(server.headers()['access-control-allow-origin']).toBe('*')
  expect(await server.json()).toEqual({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    scopes_supported: ['mcp'],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    authorization_response_iss_parameter_supported: true,
  })
})

test('registro dinámico: un cliente público con su dirección de vuelta; una que no es https ni del propio equipo no vale', async ({
  request,
  baseURL,
}) => {
  const origin = originOf(baseURL)
  const client = await sharedClient(request, origin)
  expect(client).toMatchObject({
    client_name: CLIENT_NAME,
    redirect_uris: [`${origin}${CALLBACK}`],
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: 'mcp',
  })
  expect(client.client_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  // A public client: PKCE instead of a secret.
  expect(client.client_secret).toBeUndefined()

  // Codes go only to https, or to http on the machine itself. A refusal creates nothing.
  const refused = await request.post('/oauth/register', {
    data: {
      client_name: CLIENT_NAME,
      redirect_uris: ['http://cliente.example.com/vuelta'],
      token_endpoint_auth_method: 'none',
    },
    headers: { 'cf-connecting-ip': anotherIp() },
  })
  expect(refused.status()).toBe(400)
  expect(await refused.json()).toMatchObject({ error: 'invalid_redirect_uri' })
})

test('con sesión, «Conectar» pide permiso; «Permitir» vuelve con code y state, el código da tokens para /mcp y el refresh token rota', async ({
  page,
  request,
  baseURL,
}) => {
  const origin = originOf(baseURL)
  const client = await sharedClient(request, origin)
  const email = await register(page.request, 'Ana')
  const { verifier, challenge } = pkce()
  const state = randomBytes(12).toString('base64url')
  const query = authorizeQuery(client.client_id, challenge, state, origin)

  // /oauth/authorize checks the request and leaves it to «Conectar», with the same query.
  await page.goto(`/oauth/authorize?${query}`)
  await expect(page).toHaveURL(`${origin}/conectar?${query}`)
  await expect(
    page.getByRole('heading', {
      name: `«${CLIENT_NAME}» quiere usar los pendientes de «Nuestra mudanza»`,
    }),
  ).toBeVisible()
  await expect(
    page.getByRole('list', { name: 'Lo que podrá hacer' }).getByRole('listitem'),
  ).toHaveCount(5)
  await expect(page.getByText(`Al permitir, volverás a ${new URL(origin).host}.`)).toBeVisible()
  await expect(page.getByText(`Entraste como Ana (${email}).`)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancelar' })).toBeEnabled()
  const permit = page.getByRole('button', { name: 'Permitir' })
  await expect(permit).toBeEnabled()

  // «Permitir»: back to the client's redirect_uri, with the code, its state and who answers.
  const answer = await clientAnswer(page, () => permit.click())
  expect(answer.get('state')).toBe(state)
  expect(answer.get('iss')).toBe(origin)
  expect(answer.get('error')).toBeNull()
  const code = codeOf(answer)

  // Without its verifier the code is worth nothing (PKCE); with it, the tokens.
  const stolen = await tokenRequest(request, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: `${origin}${CALLBACK}`,
    client_id: client.client_id,
    code_verifier: pkce().verifier,
  })
  expect(stolen.status()).toBe(400)
  expect(await stolen.json()).toMatchObject({ error: 'invalid_grant' })
  const tokens = await exchange(request, { clientId: client.client_id, code, verifier, origin })

  // The access token opens /mcp: the handshake and the eight tools.
  expect(await toolsOf(request, tokens.access_token)).toEqual([
    'add_tasks',
    'complete_tasks',
    'get_overview',
    'get_task',
    'list_tasks',
    'remove_tasks',
    'update_move',
    'update_task',
  ])

  // Refreshing rotates both tokens, and the new access token works.
  const refreshed = await refresh(request, client.client_id, tokens.refresh_token)
  expect(refreshed.status()).toBe(200)
  expect(refreshed.headers()['cache-control']).toBe('no-store')
  const renewed = (await refreshed.json()) as TokenPair
  expect(renewed.refresh_token !== tokens.refresh_token, 'a new refresh token').toBe(true)
  expect(renewed.access_token !== tokens.access_token, 'a new access token').toBe(true)
  expect((await toolsList(request, renewed.access_token)).status()).toBe(200)

  // The old refresh token no longer works. Coming back, it gives a theft away:
  // everything of that connection is revoked, the new tokens too.
  const reused = await refresh(request, client.client_id, tokens.refresh_token)
  expect(reused.status()).toBe(400)
  expect(await reused.json()).toMatchObject({ error: 'invalid_grant' })
  const revoked = await toolsList(request, renewed.access_token)
  expect(revoked.status()).toBe(401)
  expect(revoked.headers()['www-authenticate']).toContain('error="invalid_token"')
  expect((await refresh(request, client.client_id, renewed.refresh_token)).status()).toBe(400)
})

test('«Cancelar» vuelve a la app con error=access_denied y su state, sin código ni conexión', async ({
  page,
  request,
  baseURL,
}) => {
  const origin = originOf(baseURL)
  const client = await sharedClient(request, origin)
  await register(page.request, 'Bea')
  const state = randomBytes(12).toString('base64url')
  await page.goto(
    `/oauth/authorize?${authorizeQuery(client.client_id, pkce().challenge, state, origin)}`,
  )
  await expect(page.getByRole('button', { name: 'Permitir' })).toBeVisible()

  const answer = await clientAnswer(page, () =>
    page.getByRole('button', { name: 'Cancelar' }).click(),
  )
  expect(answer.get('error')).toBe('access_denied')
  expect(answer.get('state')).toBe(state)
  expect(answer.get('iss')).toBe(origin)
  expect(answer.has('code'), 'no code after «Cancelar»').toBe(false)

  // Nothing got connected.
  await page.goto('/ajustes')
  const apps = page.getByRole('region', { name: 'Apps conectadas' })
  await expect(apps.getByText('Ninguna todavía.', { exact: false })).toBeVisible()
})

test('la app conectada aparece en Ajustes, y «Desconectar» la deja fuera: su token recibe 401', async ({
  page,
  request,
  baseURL,
}) => {
  const origin = originOf(baseURL)
  const client = await sharedClient(request, origin)
  await register(page.request, 'Ana')
  const { verifier, challenge } = pkce()
  const state = randomBytes(12).toString('base64url')
  const answer = await allow(
    page,
    authorizeQuery(client.client_id, challenge, state, origin),
    origin,
  )
  const tokens = await exchange(request, {
    clientId: client.client_id,
    code: codeOf(answer),
    verifier,
    origin,
  })
  expect((await toolsList(request, tokens.access_token)).status()).toBe(200)

  // Ajustes › «Apps conectadas»: it is there, and «Desconectar» asks first.
  await page.goto('/ajustes')
  const apps = page.getByRole('region', { name: 'Apps conectadas' })
  await expect(apps.getByText(CLIENT_NAME, { exact: true })).toBeVisible()
  await apps.getByRole('button', { name: `Desconectar ${CLIENT_NAME}` }).click()
  const confirm = page.getByRole('alertdialog', { name: `¿Desconectar «${CLIENT_NAME}»?` })
  await confirm.getByRole('button', { name: 'Desconectar' }).click()
  await expect(page.getByRole('status').getByText(`«${CLIENT_NAME}» desconectada`)).toBeVisible()
  await expect(apps.getByText(CLIENT_NAME, { exact: true })).toHaveCount(0)
  await expect(apps.getByText('Ninguna todavía.', { exact: false })).toBeVisible()

  // Its tokens no longer open anything: the access token gets 401, the refresh token no new one.
  const refused = await toolsList(request, tokens.access_token)
  expect(refused.status()).toBe(401)
  expect(refused.headers()['www-authenticate']).toContain('error="invalid_token"')
  const renewal = await refresh(request, client.client_id, tokens.refresh_token)
  expect(renewal.status()).toBe(400)
  expect(await renewal.json()).toMatchObject({ error: 'invalid_grant' })
})

test.describe('sin sesión', () => {
  // «Entrar» goes from the browser: an address of its own for the limit of logins.
  test.use({ extraHTTPHeaders: { 'cf-connecting-ip': anotherIp() } })

  test('/oauth/authorize lleva a «Entrar» y, al entrar, de vuelta a «Conectar» con la misma petición', async ({
    page,
    request,
    baseURL,
  }) => {
    const origin = originOf(baseURL)
    const client = await sharedClient(request, origin)
    // The account exists, but this browser has no session (`request` is another context).
    const email = await register(request, 'Ana')
    const { verifier, challenge } = pkce()
    const state = randomBytes(12).toString('base64url')
    const query = authorizeQuery(client.client_id, challenge, state, origin)

    await page.goto(`/oauth/authorize?${query}`)
    await expect(page).toHaveURL(
      `${origin}/entrar?next=${encodeURIComponent(`/conectar?${query}`)}`,
    )
    await page.getByLabel('Correo').fill(email)
    await page.getByLabel('Contraseña').fill(PASSWORD)
    await page.getByRole('button', { name: 'Entrar' }).click()

    await expect(page).toHaveURL(`${origin}/conectar?${query}`)
    await expect(page.getByText(`Entraste como Ana (${email}).`)).toBeVisible()
    const permit = page.getByRole('button', { name: 'Permitir' })
    await expect(permit).toBeEnabled()
    const answer = await clientAnswer(page, () => permit.click())
    expect(answer.get('state')).toBe(state)
    const tokens = await exchange(request, {
      clientId: client.client_id,
      code: codeOf(answer),
      verifier,
      origin,
    })
    expect((await toolsList(request, tokens.access_token)).status()).toBe(200)
  })
})
