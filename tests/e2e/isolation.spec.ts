import { randomUUID } from 'node:crypto'
import {
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
  test as base,
  expect,
  type Page,
} from '@playwright/test'
import type { SessionInfo } from '../../src/shared/api'
import type { HouseholdSnapshot } from '../../src/shared/household'
import type { AddTasksResponse, NewTaskInput, Task } from '../../src/shared/task'
import type { CreatedTokenResponse, TokensResponse } from '../../src/shared/tokens'
import { anotherIp, circle, inviteCode, PASSWORD, register } from './helpers'

// Two households that never share an invitation: Ana's and Eva's. Nothing of
// Ana's reaches Eva, on screen, through the API or through the MCP.

/**
 * `newPerson()`: someone with a browser of their own. Its own cookies, its
 * own address (the limits of logins and invitations go by IP) and no service
 * worker in between.
 */
const test = base.extend<{ newPerson: () => Promise<Page> }>({
  newPerson: async ({ browser }, use) => {
    const contexts: BrowserContext[] = []
    await use(async () => {
      const context = await browser.newContext({
        extraHTTPHeaders: { 'cf-connecting-ip': anotherIp() },
        serviceWorkers: 'block',
      })
      contexts.push(context)
      return context.newPage()
    })
    for (const context of contexts) await context.close()
  },
})

const ANA_HOME = 'Casa de acá'
const ANA_CONTEXT = 'De acá para allá, con los perros y sin prisa.'
const ANA_NOTES = 'Pedir cita en el consulado.'
/** #1 pending and important, #2 done, #3 with a date, #4 deleted (see anasHousehold). */
const ANA_TASKS: NewTaskInput[] = [
  { title: 'Sacar el pasaporte', important: true, labels: ['acá'], notes: ANA_NOTES },
  { title: 'Vender el carro', labels: ['acá'] },
  { title: 'Certificado de salud de los perros', dueDate: '2027-01-15' },
  { title: 'Cancelar el internet' },
]
const EVA_TASK = 'Cotizar un contenedor'

const NOT_FOUND = {
  status: 404,
  body: { error: 'Ese pendiente ya no está.', code: 'not_found' },
}

interface Answer<T> {
  status: number
  body: T
}

/** A call to /api with the session of `request`, always as JSON (the CSRF guard asks it of writes). */
async function api<T = unknown>(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  data?: unknown,
): Promise<Answer<T>> {
  const res = await request.fetch(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(data === undefined ? {} : { data }),
  })
  const text = await res.text()
  return { status: res.status(), body: (text ? JSON.parse(text) : null) as T }
}

async function snapshot(request: APIRequestContext): Promise<HouseholdSnapshot> {
  const { status, body } = await api<HouseholdSnapshot>(request, 'GET', '/household')
  expect(status).toBe(200)
  return body
}

interface AnasHousehold {
  email: string
  /** Her household right after it was set up: at the end, it has to be exactly so. */
  before: HouseholdSnapshot
  /** All four tasks, the deleted one too. */
  tasks: Task[]
  /** The code of her invitation link. */
  code: string
}

/** Ana's household: renamed, with the move written down and four tasks (#2 done, #4 deleted). */
async function anasHousehold(request: APIRequestContext): Promise<AnasHousehold> {
  const email = await register(request, 'Ana')
  const changed = await api(request, 'PATCH', '/household', {
    name: ANA_HOME,
    moveDate: '2027-03-01',
    context: ANA_CONTEXT,
  })
  expect(changed.status).toBe(200)
  const added = await api<AddTasksResponse>(request, 'POST', '/tasks', { tasks: ANA_TASKS })
  expect(added.status).toBe(200)
  const tasks = added.body.results.map((result) => result.task)
  const [, done, , deleted] = tasks
  if (!done || !deleted) throw new Error('Ana has fewer tasks than expected')
  expect((await api(request, 'PATCH', `/tasks/${done.id}`, { done: true })).status).toBe(200)
  expect((await api(request, 'DELETE', `/tasks/${deleted.id}`)).status).toBe(200)
  return { email, before: await snapshot(request), tasks, code: await inviteCode(request) }
}

/** Eva's own household, with one task (#1). */
async function evasHousehold(request: APIRequestContext): Promise<string> {
  const email = await register(request, 'Eva')
  const added = await api(request, 'POST', '/tasks', { tasks: [{ title: EVA_TASK }] })
  expect(added.status).toBe(200)
  return email
}

/** What identifies Ana's household: none of it may reach Eva. */
function anasTraces(ana: AnasHousehold): string[] {
  return [
    ana.before.household.id,
    ...ana.before.members.map((member) => member.id),
    ...ana.tasks.map((task) => task.id),
    ...ANA_TASKS.map((task) => task.title),
    ANA_HOME,
    ANA_CONTEXT,
    ANA_NOTES,
    ana.code,
  ]
}

/** The rows of the list as a screen reader names them («#1 Cotizar un contenedor»). */
function rows(page: Page): Promise<string[]> {
  return page
    .getByRole('checkbox')
    .evaluateAll((boxes) => boxes.map((box) => box.getAttribute('aria-label') ?? ''))
}

// ---- The MCP, as Claude Code talks to it: Streamable HTTP with a personal token ----

const PROTOCOL = '2025-06-18'

interface ToolResult {
  content: { type: string; text?: string }[]
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

interface RpcAnswer<T> {
  result?: T
  error?: { code: number; message: string }
}

/** The JSON-RPC answer of /mcp, whether it came as JSON or as one event of a stream. */
async function rpcAnswer<T>(res: APIResponse): Promise<RpcAnswer<T>> {
  const body = await res.text()
  const json = body.trimStart().startsWith('{')
    ? body
    : (body
        .split('\n')
        .find((line) => line.startsWith('data: '))
        ?.slice('data: '.length) ?? '{}')
  return JSON.parse(json) as RpcAnswer<T>
}

/** All the text of a tool's answer. */
function text(result: ToolResult): string {
  return result.content.map((block) => block.text ?? '').join('\n')
}

/** initialize and notifications/initialized; then each tool is one tools/call. */
async function connectMcp(request: APIRequestContext, token: string) {
  let id = 0
  const headers = {
    accept: 'application/json, text/event-stream',
    'content-type': 'application/json',
    'x-api-key': token,
  }
  const initialize = await request.post('/mcp', {
    headers,
    data: {
      jsonrpc: '2.0',
      id: ++id,
      method: 'initialize',
      params: {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: { name: 'pruebas-e2e', version: '1.0.0' },
      },
    },
  })
  expect(initialize.status()).toBe(200)
  const { result: server } = await rpcAnswer<{
    protocolVersion: string
    serverInfo: { name: string }
  }>(initialize)
  expect(server?.serverInfo.name).toBe('migra')
  const session = { ...headers, 'mcp-protocol-version': server?.protocolVersion ?? PROTOCOL }
  const initialized = await request.post('/mcp', {
    headers: session,
    data: { jsonrpc: '2.0', method: 'notifications/initialized' },
  })
  expect(initialized.status()).toBe(202)

  return async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
    const res = await request.post('/mcp', {
      headers: session,
      data: { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } },
    })
    expect(res.status(), name).toBe(200)
    const { result, error } = await rpcAnswer<ToolResult>(res)
    expect(error, name).toBeUndefined()
    if (!result) throw new Error(`${name} gave no result`)
    return result
  }
}

test('en pantalla: en el mismo navegador, tras «Salir» de Ana, la lista, la búsqueda y Ajustes de Eva no muestran nada de Ana', async ({
  newPerson,
  request,
}) => {
  const page = await newPerson()
  const ana = await anasHousehold(page.request)
  await page.goto('/')
  await expect(circle(page, 'Sacar el pasaporte')).toBeVisible()
  await page.getByRole('button', { name: 'Menú' }).click()
  await page.getByRole('menuitem', { name: 'Salir' }).click()
  await expect(page).toHaveURL(/\/entrar$/)

  // Eva enters on the same browser.
  const eva = await evasHousehold(request)
  await page.getByLabel('Correo').fill(eva)
  await page.getByLabel('Contraseña').fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page).toHaveURL(/\/$/)

  // Her list: her task, and nothing else.
  await expect(circle(page, EVA_TASK)).toBeVisible()
  await expect.poll(() => rows(page)).toEqual([`#1 ${EVA_TASK}`])
  await expect(page.getByText('0 de 1 hechos', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Hechos/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Ver solo #/ })).toHaveCount(0)
  for (const title of ANA_TASKS.map((task) => task.title)) {
    await expect(page.getByText(title)).toHaveCount(0)
  }

  // Searching for Ana's: by title, notes, label or number.
  await page.getByRole('button', { name: 'Buscar' }).click()
  const search = page.getByRole('searchbox', { name: 'Buscar' })
  for (const query of [
    'pasaporte',
    'carro',
    'perros',
    'internet',
    'consulado',
    '#acá',
    '#2',
    '#3',
  ]) {
    await search.fill(query)
    await expect(page.getByText('Nada coincide.'), query).toBeVisible()
    await expect(page.getByRole('checkbox'), query).toHaveCount(0)
  }
  await search.fill('contenedor')
  await expect(circle(page, EVA_TASK)).toBeVisible()

  // Her Ajustes: her household, with her alone in it.
  await page.goto('/ajustes')
  const home = page.getByRole('region', { name: 'Hogar' })
  await expect(home.getByText('Eva (tú)', { exact: true })).toBeVisible()
  await expect(home.getByLabel('Nombre del hogar', { exact: true })).toHaveValue('Nuestra mudanza')
  await expect(home.getByText(/\/unirse\//)).toBeVisible()
  await expect(home.getByText(ana.code)).toHaveCount(0)
  const move = page.getByRole('region', { name: 'La mudanza' })
  await expect(move.getByLabel('Fecha', { exact: true })).toHaveValue('')
  await expect(move.getByLabel('Sobre la mudanza', { exact: true })).toHaveValue('')
  await expect(page.getByText(ANA_HOME)).toHaveCount(0)
  await expect(page.getByText(ana.email)).toHaveCount(0)
})

test('por la API: Eva solo ve su hogar, y con los ids de Ana no cambia, borra ni recupera nada, ni toca su token', async ({
  request,
  context,
}) => {
  const ana = await anasHousehold(request)
  const eva = context.request
  await evasHousehold(eva)
  const evas = await snapshot(eva)

  // GET /api/household: only hers, without a trace of Ana's.
  expect(evas.household).toMatchObject({ name: 'Nuestra mudanza', moveDate: null, context: '' })
  expect(evas.members.map((member) => member.name)).toEqual(['Eva'])
  expect(evas.tasks.map((task) => `#${task.number} ${task.title} · ${task.createdBy}`)).toEqual([
    `#1 ${EVA_TASK} · Eva`,
  ])
  const seen = JSON.stringify(evas)
  for (const trace of anasTraces(ana)) expect(seen).not.toContain(trace)
  // Not even with the ETag of Ana's copy.
  const tagged = await eva.get('/api/household', {
    headers: { 'if-none-match': `"${ana.before.household.id}.${ana.before.revision}"` },
  })
  expect(tagged.status()).toBe(200)
  expect(((await tagged.json()) as HouseholdSnapshot).household.id).toBe(evas.household.id)

  // With each of Ana's ids, the deleted one too: as with an id that does not exist.
  const nobody = randomUUID()
  for (const task of ana.tasks) {
    for (const patch of [{ done: true }, { title: 'Cambiado por Eva' }, { important: false }]) {
      expect(await api(eva, 'PATCH', `/tasks/${task.id}`, patch)).toEqual(NOT_FOUND)
    }
    expect(await api(eva, 'POST', `/tasks/${task.id}/restore`)).toEqual(NOT_FOUND)
    // Deleting is idempotent: what is not in the household «is already gone», and
    // the answer is Eva's own revision, unchanged.
    const deleted = await api(eva, 'DELETE', `/tasks/${task.id}`)
    expect(deleted).toEqual({ status: 200, body: { revision: evas.revision } })
    expect(deleted).toEqual(await api(eva, 'DELETE', `/tasks/${nobody}`))
  }
  expect(await api(eva, 'PATCH', `/tasks/${nobody}`, { done: true })).toEqual(NOT_FOUND)
  expect(await snapshot(eva)).toEqual(evas)

  // Adding with the id of one of Ana's: Eva's task gets an id of its own.
  const [taken] = ana.tasks
  if (!taken) throw new Error('Ana has no tasks')
  const added = await api<AddTasksResponse>(eva, 'POST', '/tasks', {
    tasks: [{ id: taken.id, title: 'Vender la bici' }],
  })
  expect(added.status).toBe(200)
  const [result] = added.body.results
  expect(result).toMatchObject({ outcome: 'added', task: { number: 2, title: 'Vender la bici' } })
  expect(result?.task.id).not.toBe(taken.id)

  // Ana's personal token (it opens her household to Claude): Eva neither sees nor revokes it.
  const token = await api<CreatedTokenResponse>(request, 'POST', '/tokens', { name: 'Portátil' })
  expect(token.status).toBe(201)
  expect(await api(eva, 'GET', '/tokens')).toEqual({ status: 200, body: { tokens: [] } })
  expect(await api(eva, 'DELETE', `/tokens/${token.body.id}`)).toEqual({
    status: 404,
    body: { error: 'Ese token ya no existe.', code: 'not_found' },
  })
  const anasTokens = await api<TokensResponse>(request, 'GET', '/tokens')
  expect(anasTokens.body.tokens.map((one) => one.id)).toEqual([token.body.id])

  // Ana's household is exactly as it was…
  expect(await snapshot(request)).toEqual(ana.before)
  // …and her own session can still bring back her deleted task, by the same id.
  const gone = ana.tasks[3]
  const restored = await api<{ task: Task }>(request, 'POST', `/tasks/${gone?.id}/restore`)
  expect(restored.status).toBe(200)
  expect(restored.body.task).toMatchObject({ number: 4, title: 'Cancelar el internet' })
})

test('por el MCP con el token de Eva: ni por id, ni por número, ni por título llega a los pendientes de Ana', async ({
  request,
  context,
  playwright,
}) => {
  const ana = await anasHousehold(request)
  await evasHousehold(context.request)
  const created = await api<CreatedTokenResponse>(context.request, 'POST', '/tokens', {
    name: 'Pruebas de aislamiento',
  })
  expect(created.status).toBe(201)

  // Only the token travels, as from Claude Code: a client without any cookie.
  const claude = await playwright.request.newContext()
  try {
    const call = await connectMcp(claude, created.body.token)
    const ids = ana.tasks.map((task) => task.id)
    const [pending, done, dated] = ids
    if (!pending || !done || !dated) throw new Error('Ana has fewer tasks than expected')
    // Eva's household has only #1: Ana's #2, #3 and #4 are not there.
    const refused = async (name: string, args: Record<string, unknown>, says: string) => {
      const result = await call(name, args)
      const label = `${name} ${JSON.stringify(args)}`
      expect(result.isError, label).toBe(true)
      expect(text(result), label).toContain(says)
    }

    for (const task of [...ids, '#2', '3', '#4', 'pasaporte', 'Vender el carro']) {
      await refused('get_task', { task }, 'no aparece')
    }
    for (const task of [pending, '#3', 'perros']) {
      await refused(
        'update_task',
        { task, important: false, notes: 'Escrito por Eva.' },
        'no aparece',
      )
    }
    for (const tasks of [[dated], ['#3'], ['internet']]) {
      await refused('complete_tasks', { tasks }, 'No se cambió nada.')
    }
    await refused('complete_tasks', { tasks: [done], done: false }, 'No se cambió nada.')
    await refused('complete_tasks', { tasks: ['#2'], done: false }, 'No se cambió nada.')
    for (const tasks of [[pending], ['#4'], ['carro']]) {
      await refused('remove_tasks', { tasks }, 'No se borró nada.')
    }

    // Her own #1 is hers.
    const own = await call('get_task', { task: '#1' })
    expect(own.structuredContent).toMatchObject({ number: 1, title: EVA_TASK, createdBy: 'Eva' })

    // list_tasks and get_overview: only Eva's.
    const listed = await call('list_tasks', { status: 'all' })
    expect(listed.structuredContent).toEqual({
      tasks: [expect.objectContaining({ number: 1, title: EVA_TASK, done: false })],
      total: 1,
    })
    const overview = await call('get_overview')
    expect(overview.structuredContent).toMatchObject({
      household: { name: 'Nuestra mudanza', members: ['Eva'], you: 'Eva' },
      move: { date: null, daysLeft: null, context: '' },
      progress: { pending: 1, done: 0 },
      overdue: [],
      next14Days: [],
      important: [],
      labels: [],
    })
    for (const result of [listed, overview]) {
      const said = `${text(result)}\n${JSON.stringify(result.structuredContent)}`
      for (const trace of anasTraces(ana)) expect(said).not.toContain(trace)
    }

    // A title that Ana has pending is new in Eva's household: it is not Ana's task.
    const added = await call('add_tasks', {
      tasks: [{ title: 'Sacar el pasaporte', topic: 'Legal' }],
    })
    expect(added.isError).toBeFalsy()
    expect(added.structuredContent?.results).toEqual([
      expect.objectContaining({ number: 2, title: 'Sacar el pasaporte', outcome: 'added' }),
    ])
  } finally {
    await claude.dispose()
  }

  // Ana's household is exactly as it was, and Eva's has only what she added.
  expect(await snapshot(request)).toEqual(ana.before)
  expect((await snapshot(context.request)).tasks.map((task) => task.title)).toEqual([
    EVA_TASK,
    'Sacar el pasaporte',
  ])
})

test('una cuenta con su propio hogar y la invitación de Ana: con algo en su hogar no se toca nada; con su hogar vacío, se cambia', async ({
  newPerson,
  request,
}) => {
  const ana = await anasHousehold(request)
  const link = `/unirse/${ana.code}`

  // Eva's household has a task: she cannot move, and nothing changes on either side.
  const eva = await newPerson()
  await evasHousehold(eva.request)
  const evas = await snapshot(eva.request)
  await eva.goto(link)
  await expect(eva.getByRole('heading', { name: `«${ANA_HOME}»` })).toBeVisible()
  await expect(eva.getByText(/^Tu hogar ya tiene pendientes o a otra persona\./)).toBeVisible()
  await expect(eva.getByRole('button', { name: /^Unirme/ })).toHaveCount(0)
  const refused = await api(eva.request, 'POST', `/invites/${ana.code}/join`, {})
  expect(refused.status).toBe(409)
  expect(refused.body).toMatchObject({ code: 'not_empty' })
  expect(await snapshot(eva.request)).toEqual(evas)
  expect(await snapshot(request)).toEqual(ana.before)
  await eva.getByRole('link', { name: 'Ir a la lista' }).click()
  await expect(circle(eva, EVA_TASK)).toBeVisible()
  await expect(circle(eva, 'Sacar el pasaporte')).toHaveCount(0)

  // Luis's household is empty: he moves into Ana's, and his own goes away.
  const luis = await newPerson()
  await register(luis.request, 'Luis')
  const luisLink = await inviteCode(luis.request)
  await luis.goto(link)
  await expect(luis.getByText(/^Entraste como /)).toBeVisible()
  await luis.getByRole('button', { name: `Unirme a «${ANA_HOME}»` }).click()
  await expect(luis.getByText(`Ya estás en «${ANA_HOME}»`)).toBeVisible()
  await expect(luis).toHaveURL(/\/$/)
  await expect(circle(luis, 'Sacar el pasaporte')).toBeVisible()
  const joined = await snapshot(luis.request)
  expect(joined.household.id).toBe(ana.before.household.id)
  expect(joined.members.map((member) => member.name)).toEqual(['Ana', 'Luis'])
  const { user } = (await (await luis.request.get('/api/auth/session')).json()) as SessionInfo
  expect(user?.householdId).toBe(ana.before.household.id)
  // The link of his old household opens nothing: that household is gone.
  expect((await luis.request.get(`/api/invites/${luisLink}`)).status()).toBe(404)
  await luis.goto(link)
  await expect(luis.getByText('Ya estás en este hogar.')).toBeVisible()
})
