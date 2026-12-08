import {
  type APIRequestContext,
  type APIResponse,
  expect,
  type Locator,
  type Page,
  test,
} from '@playwright/test'
import { circle, register } from './helpers'

// Nothing here is about the service worker: without it, every request is the page's own.
test.use({ serviceWorkers: 'block' })

const MCP_HEADERS = {
  accept: 'application/json, text/event-stream',
  'content-type': 'application/json',
}

/** The revision of the protocol these requests speak (Claude's, today). */
const PROTOCOL_VERSION = '2025-06-18'

/** Long enough for the open list to catch up twice: it asks every 15 s. */
const TWO_REFRESHES_MS = 90_000

interface RpcAnswer<T> {
  result?: T
  error?: { code: number; message: string }
}

interface InitializeResult {
  protocolVersion: string
  capabilities: { tools?: { listChanged?: boolean } }
  serverInfo: { name: string; title?: string; version: string }
  instructions?: string
}

interface ToolResult {
  content: { type: string; text?: string }[]
  structuredContent?: unknown
  isError?: boolean
}

/** A task as the tools give it back. */
interface ToolTask {
  number: number | null
  title: string
  topic: string
  dueDate: string | null
  important: boolean
  labels: string[]
  done: boolean
}

interface Move {
  date: string | null
  daysLeft: number | null
  context: string
}

interface Overview {
  today: string
  household: { name: string; timezone: string; members: string[]; you: string }
  move: Move
  progress: { pending: number; done: number }
}

/** The JSON-RPC answer of /mcp, whether it came as JSON or as one SSE event. */
async function rpcAnswer<T>(res: APIResponse): Promise<RpcAnswer<T>> {
  const body = await res.text()
  const json = body.trimStart().startsWith('{')
    ? body
    : body
        .split('\n')
        .find((line) => line.startsWith('data: '))
        ?.slice('data: '.length)
  if (json === undefined)
    throw new Error(`/mcp answered ${res.status()} without a JSON-RPC message`)
  return JSON.parse(json) as RpcAnswer<T>
}

let nextId = 1

/** One JSON-RPC message to /mcp, with the credential as a bearer token (or none). */
function mcp(
  request: APIRequestContext,
  credential: string | null,
  message: object,
  headers: Record<string, string> = {},
): Promise<APIResponse> {
  return request.post('/mcp', {
    headers: {
      ...MCP_HEADERS,
      ...(credential === null ? {} : { authorization: `Bearer ${credential}` }),
      ...headers,
    },
    data: message,
  })
}

/** A request after the handshake: it carries the protocol version, as the transport asks. */
function rpc(request: APIRequestContext, credential: string, method: string, params?: object) {
  return mcp(
    request,
    credential,
    { jsonrpc: '2.0', id: nextId++, method, ...(params ? { params } : {}) },
    { 'mcp-protocol-version': PROTOCOL_VERSION },
  )
}

/** What an MCP client does on connecting: initialize, then notifications/initialized. */
async function connect(request: APIRequestContext, credential: string): Promise<InitializeResult> {
  const res = await mcp(request, credential, {
    jsonrpc: '2.0',
    id: nextId++,
    method: 'initialize',
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'pruebas-e2e', version: '1.0.0' },
    },
  })
  expect(res.status()).toBe(200)
  const { result } = await rpcAnswer<InitializeResult>(res)
  if (!result) throw new Error('initialize gave no result')

  const initialized = await mcp(
    request,
    credential,
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { 'mcp-protocol-version': PROTOCOL_VERSION },
  )
  // A notification gets no answer: 202 and nothing else.
  expect(initialized.status()).toBe(202)
  return result
}

/** The names of the tools /mcp offers, sorted. */
async function toolNames(request: APIRequestContext, credential: string): Promise<string[]> {
  const res = await rpc(request, credential, 'tools/list')
  expect(res.status()).toBe(200)
  const { result } = await rpcAnswer<{ tools: { name: string }[] }>(res)
  return (result?.tools ?? []).map((tool) => tool.name).sort()
}

/** Calls a tool, which must not fail: what it says to the model, and the same as data. */
async function callTool<T>(
  request: APIRequestContext,
  credential: string,
  name: string,
  args: object = {},
): Promise<{ text: string; data: T }> {
  const res = await rpc(request, credential, 'tools/call', { name, arguments: args })
  expect(res.status()).toBe(200)
  const { result, error } = await rpcAnswer<ToolResult>(res)
  expect(error).toBeUndefined()
  const text = (result?.content ?? []).map((block) => block.text ?? '').join('\n')
  expect(result?.isError ?? false, text).toBe(false)
  return { text, data: result?.structuredContent as T }
}

const EIGHT_TOOLS = [
  'add_tasks',
  'complete_tasks',
  'get_overview',
  'get_task',
  'list_tasks',
  'remove_tasks',
  'update_move',
  'update_task',
]

/** «#12 Vender el carro», as Claude names a task. */
function named(task: Pick<ToolTask, 'number' | 'title'>): string {
  return `#${task.number} ${task.title}`
}

/** A task's circle in a part of the screen, by number and title («#3 Vender el carro»). */
function numbered(scope: Locator, name: string): Locator {
  return scope.getByRole('checkbox', { name, exact: true })
}

/** The day `days` after a 'YYYY-MM-DD' day. */
function addDays(day: string, days: number): string {
  return new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10)
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** How a row ends the date of a day within the next months: «… 20 ene». */
function dueOnScreen(day: string): RegExp {
  return new RegExp(` ${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}$`)
}

/**
 * Ajustes › «Tokens personales» › «Crear token»: the token, read from the only
 * time it is shown. It is checked without ever printing it.
 */
async function createToken(page: Page, name: string): Promise<string> {
  await page.goto('/ajustes')
  const tokens = page.getByRole('region', { name: 'Tokens personales' })
  await tokens.getByRole('button', { name: 'Crear token' }).click()
  const create = page.getByRole('dialog', { name: 'Crear un token' })
  await create.getByLabel('Nombre').fill(name)
  await create.getByRole('button', { name: 'Crear', exact: true }).click()

  const shown = page.getByRole('dialog', { name: 'Tu token' })
  await expect(shown.getByText('Cópialo ahora: es la única vez que se muestra.')).toBeVisible()
  const token = ((await shown.locator('code').first().textContent()) ?? '').trim()
  expect(/^mpat_[A-Za-z0-9_-]{43}$/.test(token), 'a personal token: mpat_ and 43 characters').toBe(
    true,
  )
  // The command for Claude Code, with this server's /mcp and the token in x-api-key.
  const command = (await shown.locator('code').nth(1).textContent()) ?? ''
  const origin = new URL(page.url()).origin
  expect(
    command ===
      `claude mcp add --transport http migra ${origin}/mcp --header "x-api-key: ${token}"`,
    'the command adds this server with the token in x-api-key',
  ).toBe(true)
  await shown.getByRole('button', { name: 'Listo' }).click()
  await expect(shown).toBeHidden()
  await expect(tokens.getByText(name, { exact: true })).toBeVisible()
  return token
}

test('un token creado en Ajustes conecta a Claude: lo que apunta, lista y marca aparece solo en la lista abierta', async ({
  page,
  request,
}) => {
  test.setTimeout(TWO_REFRESHES_MS)
  await register(page.request, 'Ana')
  const token = await createToken(page, 'Claude Code (portátil)')

  // The handshake, and the eight tools. The `request` fixture has no session: only the token opens.
  const server = await connect(request, token)
  expect(server.protocolVersion).toBe(PROTOCOL_VERSION)
  expect(server.serverInfo).toMatchObject({ name: 'migra', title: 'Migra' })
  expect(server.capabilities.tools?.listChanged).toBe(false)
  expect(server.instructions).toContain('Antes de responder sobre la mudanza, llama a get_overview')
  expect(await toolNames(request, token)).toEqual(EIGHT_TOOLS)

  // What Claude reads first: a household with nothing yet.
  const overview = await callTool<Overview>(request, token, 'get_overview')
  expect(overview.data.progress).toEqual({ pending: 0, done: 0 })
  expect(overview.data.move).toEqual({ date: null, daysLeft: null, context: '' })
  expect(overview.text).toContain('Sobre la mudanza: vacío.')

  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Aquí va todo lo de la mudanza' })).toBeVisible()

  // add_tasks, with topics, dates, labels, notes and a star.
  const passport = addDays(overview.data.today, 40)
  const vet = addDays(overview.data.today, 75)
  const added = await callTool<{ results: (ToolTask & { outcome: string })[] }>(
    request,
    token,
    'add_tasks',
    {
      tasks: [
        {
          title: 'Sacar el pasaporte',
          topic: 'Legal',
          dueDate: passport,
          labels: ['acá'],
          important: true,
        },
        {
          title: 'Certificado de salud de los perros',
          topic: 'Mascotas',
          dueDate: vet,
          labels: ['allá'],
          notes: 'Pedir cita con el veterinario.',
        },
        { title: 'Vender el carro', topic: 'Ventas', labels: ['acá'] },
        { title: 'Comprar los pasajes', topic: 'Viaje' },
      ],
    },
  )
  const task = (fields: Partial<ToolTask> & Pick<ToolTask, 'number' | 'title' | 'topic'>) => ({
    dueDate: null,
    important: false,
    labels: [],
    done: false,
    outcome: 'added',
    ...fields,
  })
  expect(added.data.results).toEqual([
    task({
      number: 1,
      title: 'Sacar el pasaporte',
      topic: 'Legal',
      dueDate: passport,
      important: true,
      labels: ['acá'],
    }),
    task({
      number: 2,
      title: 'Certificado de salud de los perros',
      topic: 'Mascotas',
      dueDate: vet,
      labels: ['allá'],
    }),
    task({ number: 3, title: 'Vender el carro', topic: 'Ventas', labels: ['acá'] }),
    task({ number: 4, title: 'Comprar los pasajes', topic: 'Viaje' }),
  ])
  expect(added.text).toContain(`Apuntado: #1 Sacar el pasaporte · Legal · fecha ${passport}`)

  // The open list catches up by itself: it asks every 15 s while it is in view.
  await expect(circle(page, 'Sacar el pasaporte')).toBeVisible({ timeout: 30_000 })
  // One pending in each topic, in the order of the list.
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    /^Legal · 1/,
    /^Mascotas · 1/,
    /^Ventas · 1/,
    /^Viaje · 1/,
  ])
  const legal = page.getByRole('region', { name: /^Legal ·/ })
  await expect(numbered(legal, '#1 Sacar el pasaporte')).toBeVisible()
  await expect(legal.getByRole('img', { name: 'Importante' })).toBeVisible()
  await expect(legal.getByText(dueOnScreen(passport))).toBeVisible()
  await expect(legal.getByRole('button', { name: 'Ver solo #acá' })).toBeVisible()
  const pets = page.getByRole('region', { name: /^Mascotas ·/ })
  await expect(numbered(pets, '#2 Certificado de salud de los perros')).toBeVisible()
  await expect(pets.getByText(dueOnScreen(vet))).toBeVisible()
  await expect(pets.getByRole('button', { name: 'Ver solo #allá' })).toBeVisible()
  const selling = page.getByRole('region', { name: /^Ventas ·/ })
  await expect(numbered(selling, '#3 Vender el carro')).toBeVisible()
  await expect(selling.getByRole('button', { name: 'Ver solo #acá' })).toBeVisible()
  const travel = page.getByRole('region', { name: /^Viaje ·/ })
  await expect(numbered(travel, '#4 Comprar los pasajes')).toBeVisible()

  // list_tasks: what is pending, in the order of the list, with the start of the notes.
  const pending = await callTool<{ tasks: (ToolTask & { notesPreview: string })[]; total: number }>(
    request,
    token,
    'list_tasks',
  )
  expect(pending.data.total).toBe(4)
  expect(pending.data.tasks.map(named)).toEqual([
    '#1 Sacar el pasaporte',
    '#2 Certificado de salud de los perros',
    '#3 Vender el carro',
    '#4 Comprar los pasajes',
  ])
  expect(pending.data.tasks[1]?.notesPreview).toBe('Pedir cita con el veterinario.')
  expect(pending.text).toContain('Pendientes (4)')
  // Only one label, as its chip in the app.
  const here = await callTool<{ tasks: ToolTask[]; total: number }>(request, token, 'list_tasks', {
    label: 'acá',
  })
  expect(here.data.tasks.map(named)).toEqual(['#1 Sacar el pasaporte', '#3 Vender el carro'])

  // complete_tasks, by number and by part of the title: the list shows them done.
  const completed = await callTool<{ changed: ToolTask[]; unchanged: ToolTask[] }>(
    request,
    token,
    'complete_tasks',
    { tasks: ['#3', 'los pasajes'] },
  )
  expect(completed.data.changed.map(named).sort()).toEqual([
    '#3 Vender el carro',
    '#4 Comprar los pasajes',
  ])
  expect(completed.data.changed.every((task) => task.done)).toBe(true)
  expect(completed.data.unchanged).toEqual([])
  await expect(page.getByText('2 de 4 hechos', { exact: true })).toBeVisible({ timeout: 30_000 })
  await selling.getByRole('button', { name: /^Hechos · 1/ }).click()
  await expect(numbered(selling, '#3 Vender el carro')).toBeChecked()
  await travel.getByRole('button', { name: /^Hechos · 1/ }).click()
  await expect(numbered(travel, '#4 Comprar los pasajes')).toBeChecked()
  await expect(numbered(legal, '#1 Sacar el pasaporte')).not.toBeChecked()

  // And what is done is no longer pending for Claude either.
  const left = await callTool<{ tasks: ToolTask[]; total: number }>(request, token, 'list_tasks')
  expect(left.data.tasks.map(named)).toEqual([
    '#1 Sacar el pasaporte',
    '#2 Certificado de salud de los perros',
  ])
})

test('«Sobre la mudanza»: lo escrito en Ajustes lo lee get_overview, y lo que cambia update_move se ve en la app', async ({
  page,
  request,
}) => {
  await register(page.request, 'Bea')
  const token = await createToken(page, 'Claude Code')

  // Ajustes › «La mudanza» › «Sobre la mudanza».
  const move = page.getByRole('region', { name: 'La mudanza' })
  const about = move.getByRole('textbox', { name: 'Sobre la mudanza' })
  const written = 'De acá a allá, en pareja y con dos perros.'
  await about.fill(written)
  await move.getByRole('button', { name: 'Guardar «Sobre la mudanza»' }).click()
  await expect(page.getByRole('status').getByText('Guardado', { exact: true })).toBeVisible()

  const overview = await callTool<Overview>(request, token, 'get_overview')
  expect(overview.data.move).toEqual({ date: null, daysLeft: null, context: written })
  expect(overview.data.household).toMatchObject({
    name: 'Nuestra mudanza',
    members: ['Bea'],
    you: 'Bea',
  })
  expect(overview.text).toContain(`Sobre la mudanza:\n${written}`)

  // update_move: the date, and a paragraph more.
  const moveDate = addDays(overview.data.today, 100)
  const changed = await callTool<{ move: Move }>(request, token, 'update_move', {
    moveDate,
    appendContext: 'Los perros viajan en cabina.',
  })
  const context = `${written}\n\nLos perros viajan en cabina.`
  expect(changed.data.move).toEqual({ date: moveDate, daysLeft: 100, context })

  // The app, opened again, counts the days to the new date…
  await page.goto('/')
  await expect(page.getByText('Faltan 100 días', { exact: true })).toBeVisible()
  // …and Ajustes › «La mudanza» shows what Claude wrote.
  await page.getByRole('button', { name: 'Menú' }).click()
  await page.getByRole('menuitem', { name: 'Ajustes' }).click()
  await expect(move.getByLabel('Fecha', { exact: true })).toHaveValue(moveDate)
  await expect(about).toHaveValue(context)
})

// The fields of «La mudanza» start with the copy this device kept and follow
// the newer one the server sends a moment later (settings/serverValue.ts).
test('Ajustes, abierto de nuevo en el mismo dispositivo, muestra lo que cambió update_move', async ({
  page,
  request,
}) => {
  await register(page.request, 'Bea')
  await page.goto('/ajustes')
  const move = page.getByRole('region', { name: 'La mudanza' })
  const about = move.getByRole('textbox', { name: 'Sobre la mudanza' })
  // This device keeps the household as it is now: no date and nothing written.
  await expect(about).toHaveValue('')
  const created = await page.request.post('/api/tokens', { data: { name: 'Claude Code' } })
  expect(created.status()).toBe(201)
  const { token } = (await created.json()) as { token: string }

  const changed = await callTool<{ move: Move }>(request, token, 'update_move', {
    context: 'De acá a allá.',
  })
  expect(changed.data.move.context).toBe('De acá a allá.')

  // Opened again, the page gets the new copy from the server…
  const fresh = page.waitForResponse(
    (res) => new URL(res.url()).pathname === '/api/household' && res.status() === 200,
  )
  await page.reload()
  await fresh
  // …and the field shows it, with nothing to save.
  await expect(about).toHaveValue('De acá a allá.')
  await expect(move.getByRole('button', { name: 'Guardar «Sobre la mudanza»' })).toBeDisabled()
})

test('un token revocado en Ajustes ya no entra: 401 invalid_token', async ({ page, request }) => {
  await register(page.request, 'Ana')
  const name = 'Claude Code (sobremesa)'
  const token = await createToken(page, name)
  expect(await toolNames(request, token)).toEqual(EIGHT_TOOLS)

  const tokens = page.getByRole('region', { name: 'Tokens personales' })
  await tokens.getByRole('button', { name: `Revocar ${name}` }).click()
  const confirm = page.getByRole('alertdialog', { name: `¿Revocar «${name}»?` })
  await confirm.getByRole('button', { name: 'Revocar' }).click()
  await expect(page.getByRole('status').getByText('Token revocado')).toBeVisible()
  await expect(tokens.getByText(name, { exact: true })).toHaveCount(0)

  const refused = await rpc(request, token, 'tools/list')
  expect(refused.status()).toBe(401)
  const origin = new URL(page.url()).origin
  expect(refused.headers()['www-authenticate']).toBe(
    `Bearer error="invalid_token", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
  )
})

test('sin credencial, /mcp dice 401 y dónde está el OAuth; con una inventada, 401 invalid_token', async ({
  request,
  baseURL,
}) => {
  const origin = new URL(baseURL ?? '').origin
  const metadata = `resource_metadata="${origin}/.well-known/oauth-protected-resource"`
  const ping = { jsonrpc: '2.0', id: nextId++, method: 'ping' }

  const anonymous = await mcp(request, null, ping)
  expect(anonymous.status()).toBe(401)
  expect(anonymous.headers()['www-authenticate']).toBe(`Bearer ${metadata}`)
  expect(anonymous.headers()['cache-control']).toBe('no-store')
  expect(await anonymous.json()).toMatchObject({ code: 'unauthorized' })

  // Well formed, but nobody's: as a bearer, and in x-api-key as Claude Code sends a personal token.
  const invented = `mpat_${'A'.repeat(43)}`
  const ways: Record<string, string>[] = [
    { authorization: `Bearer ${invented}` },
    { 'x-api-key': invented },
  ]
  for (const headers of ways) {
    const refused = await mcp(request, null, ping, headers)
    expect(refused.status()).toBe(401)
    expect(refused.headers()['www-authenticate']).toBe(`Bearer error="invalid_token", ${metadata}`)
  }
})

test('/mcp solo atiende en su propio host: otro Host recibe 403 aunque el token valga (DNS rebinding)', async ({
  request,
}) => {
  await register(request, 'Ana')
  const created = await request.post('/api/tokens', { data: { name: 'Claude Code' } })
  expect(created.status()).toBe(201)
  const { token } = (await created.json()) as { token: string }

  const ping = { jsonrpc: '2.0', id: nextId++, method: 'ping' }
  expect((await mcp(request, token, ping)).status()).toBe(200)

  // A page on a name of its own that resolves to this server.
  const rebound = await mcp(request, token, ping, { host: 'otro-sitio.example.com' })
  expect(rebound.status()).toBe(403)
  expect(await rebound.json()).toMatchObject({
    jsonrpc: '2.0',
    id: null,
    error: { message: 'Invalid Host: otro-sitio.example.com' },
  })
})
