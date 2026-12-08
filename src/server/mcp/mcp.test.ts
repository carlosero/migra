import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { Hono } from 'hono'
import { describe, expect, it, onTestFinished } from 'vitest'
import type { HouseholdSnapshot } from '../../shared/household'
import type { CreatedTokenResponse, TokensResponse } from '../../shared/tokens'
import type { AppEnv } from '../routes/auth'
import {
  addMember,
  householdOf,
  jsonInit,
  makeTestApp,
  type NewTestAccount,
  type TestApp,
  type TestAppOptions,
} from '../test-helpers'

interface ToolResult {
  content: { type: string; text?: string }[]
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

/** An account with a personal token, and its session to look at the household through the API. */
async function withToken(test: TestApp, cookie: string) {
  const api = async <T>(method: string, path: string, body?: unknown) => {
    const res = await test.app.request(`/api${path}`, jsonInit(method, body, { cookie }))
    const answer = await res.text()
    return (answer ? JSON.parse(answer) : null) as T
  }
  const { token, id } = await api<CreatedTokenResponse>('POST', '/tokens', { name: 'Pruebas' })
  return {
    cookie,
    token,
    tokenId: id,
    api,
    household: () => api<HouseholdSnapshot>('GET', '/household'),
  }
}

async function account(test: TestApp, fields: NewTestAccount) {
  return withToken(test, await test.register(fields))
}

/** Ana, in a household of her own, with a token. */
async function setup(options?: TestAppOptions) {
  const test = await makeTestApp(options)
  return { ...test, ana: await account(test, { email: 'ana@example.com' }) }
}

/** A client of the MCP SDK talking to the app in memory, as Claude Code would. */
async function connect(
  app: Hono<AppEnv>,
  headers: Record<string, string>,
  era: 'legacy' | 'modern' = 'legacy',
) {
  const transport = new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
    fetch: async (url, init) => {
      const target = new URL(String(url))
      const sent = new Headers(init?.headers)
      sent.set('host', target.host)
      return app.request(target.toString(), { ...init, headers: sent })
    },
    requestInit: { headers },
  })
  const client = new Client(
    { name: 'pruebas', version: '1.0.0' },
    era === 'modern' ? { versionNegotiation: { mode: { pin: '2026-07-28' } } } : undefined,
  )
  await client.connect(transport)
  onTestFinished(() => client.close())
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as ToolResult
  return { client, call }
}

const text = (result: ToolResult) => result.content.map((block) => block.text ?? '').join('\n')

/** The numbers of the tasks a tool gave back. */
function numbersIn(value: unknown): number[] {
  return ((value ?? []) as { number: number }[]).map((task) => task.number)
}

/** A raw request to /mcp, as curl would send it. */
function post(app: Hono<AppEnv>, headers: Record<string, string> = {}, body?: unknown) {
  return app.request('http://localhost/mcp', {
    method: 'POST',
    headers: {
      host: 'localhost',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify(
      body ?? {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'curl', version: '1' },
        },
      },
    ),
  })
}

/** The household of the tests: today is 2026-12-07 (Europe/Madrid). */
const SAMPLE = [
  {
    title: 'sacar el certificado de salud de los perros',
    topic: 'Mascotas',
    dueDate: '2026-12-05',
    labels: ['acá'],
    important: true,
  },
  { title: 'Vender el carro', topic: 'selling', dueDate: '2026-12-15', labels: ['#acá'] },
  { title: 'Comprar los pasajes', topic: 'viaje', dueDate: '2027-01-15', important: true },
  { title: 'Cotizar un contenedor', topic: 'Envíos', notes: 'Pedir tres presupuestos.' },
]

describe('the MCP, with a client of the SDK', () => {
  it('is «Migra», with its eight tools and the topics explained', async () => {
    const { app, ana } = await setup()
    const { client } = await connect(app, { 'x-api-key': ana.token })
    expect(client.getServerVersion()).toMatchObject({ name: 'migra', title: 'Migra' })
    // The tools never change: nothing to listen for.
    expect(client.getServerCapabilities()?.tools?.listChanged).toBe(false)
    const instructions = client.getInstructions() ?? ''
    expect(instructions).toContain('Antes de responder sobre la mudanza, llama a get_overview')
    for (const topic of ['Legal', 'Dinero', 'Salud', 'Mascotas', 'Envíos', 'Compras', 'Otros']) {
      expect(instructions).toContain(topic)
    }
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'add_tasks',
      'complete_tasks',
      'get_overview',
      'get_task',
      'list_tasks',
      'remove_tasks',
      'update_move',
      'update_task',
    ])
    for (const tool of tools) expect(tool.description?.length).toBeGreaterThan(60)
    const hint = (name: string) => tools.find((tool) => tool.name === name)?.annotations
    for (const name of ['get_overview', 'list_tasks', 'get_task']) {
      expect(hint(name)?.readOnlyHint).toBe(true)
    }
    // What cannot be undone asks first in the clients that look at this.
    expect(hint('remove_tasks')?.destructiveHint).toBe(true)
    expect(hint('update_task')?.destructiveHint).toBe(true)
    expect(hint('update_move')?.destructiveHint).toBe(true)
    expect(hint('add_tasks')?.destructiveHint).toBe(false)
    expect(hint('complete_tasks')?.destructiveHint).toBe(false)
  })

  it('writes down tasks, with their number and topic, and the app sees them', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    const before = (await ana.household()).revision

    const added = await call('add_tasks', { tasks: SAMPLE })
    expect(added.isError).toBeFalsy()
    expect(text(added)).toBe(
      [
        'Apuntado: #1 Sacar el certificado de salud de los perros · Mascotas · fecha 2026-12-05 (Atrasado · 5 dic) · importante · etiquetas: acá',
        'Apuntado: #2 Vender el carro · Ventas · fecha 2026-12-15 (mar 15 dic) · etiquetas: acá',
        'Apuntado: #3 Comprar los pasajes · Viaje · fecha 2027-01-15 (vie 15 ene) · importante',
        'Apuntado: #4 Cotizar un contenedor · Envíos',
      ].join('\n'),
    )
    expect(added.structuredContent?.results).toEqual([
      {
        number: 1,
        title: 'Sacar el certificado de salud de los perros',
        topic: 'Mascotas',
        dueDate: '2026-12-05',
        important: true,
        labels: ['acá'],
        done: false,
        outcome: 'added',
      },
      expect.objectContaining({ number: 2, topic: 'Ventas', labels: ['acá'] }),
      expect.objectContaining({ number: 3, topic: 'Viaje', important: true }),
      expect.objectContaining({ number: 4, topic: 'Envíos', dueDate: null }),
    ])

    const household = await ana.household()
    expect(household.revision).toBe(before + 1)
    expect(household.tasks.map((task) => [task.number, task.topic, task.createdBy])).toEqual([
      [1, 'pets', 'Ana'],
      [2, 'selling', 'Ana'],
      [3, 'travel', 'Ana'],
      [4, 'shipping', 'Ana'],
    ])
    expect(household.tasks[3]?.notes).toBe('Pedir tres presupuestos.')
  })

  it('does not write down twice what is pending, and lets the list choose a topic', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    await call('add_tasks', { tasks: [{ title: 'Vender el carro', topic: 'Ventas' }] })
    const again = await call('add_tasks', {
      tasks: [{ title: 'vender el CARRO.' }, { title: 'Renovar el pasaporte' }],
    })
    expect(text(again)).toBe(
      'Ya estaba pendiente: #1 Vender el carro · Ventas\nApuntado: #2 Renovar el pasaporte · Legal',
    )
    expect(again.structuredContent?.results).toEqual([
      expect.objectContaining({ number: 1, outcome: 'unchanged' }),
      expect.objectContaining({ number: 2, topic: 'Legal', outcome: 'added' }),
    ])
  })

  it('writes down nothing when a topic, a date or a title is wrong', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    const cases: [Record<string, unknown>, string][] = [
      [
        { title: 'Vender el carro', topic: 'Coches' },
        '«Coches» no es un tema. Usa uno de estos: Legal, Dinero, Salud, Mascotas, Ventas, Envíos, Viaje, Casa, Compras, Otros.',
      ],
      [
        { title: 'Vender el carro', dueDate: '15/01/2027' },
        'No se apuntó nada: La fecha tiene que ser AAAA-MM-DD y existir.',
      ],
      [
        { title: 'Vender el carro', dueDate: '2027-02-30' },
        'No se apuntó nada: La fecha tiene que ser AAAA-MM-DD y existir.',
      ],
      [
        { title: 'x'.repeat(121) },
        'No se apuntó nada: El título puede tener como mucho 120 caracteres.',
      ],
      [
        { title: 'Vender', labels: ['a', 'b', 'c', 'd', 'e', 'f'] },
        'No se apuntó nada: Como mucho 5 etiquetas por pendiente.',
      ],
    ]
    for (const [task, message] of cases) {
      const refused = await call('add_tasks', { tasks: [{ title: 'Primero, este' }, task] })
      expect(refused.isError).toBe(true)
      expect(text(refused)).toBe(message)
    }
    expect((await ana.household()).tasks).toEqual([])
  })

  it('gives the overview: today, the household, the move, the topics and what comes', async () => {
    const test = await setup()
    const { app, ana } = test
    const householdId = await householdOf(app, ana.cookie)
    test.clock.now += 60_000
    await addMember(test, householdId, { name: 'Luis', email: 'luis@example.com' })
    const { call } = await connect(app, { 'x-api-key': ana.token })
    await call('add_tasks', { tasks: SAMPLE })
    await call('complete_tasks', { tasks: ['4'] })
    await call('update_move', { moveDate: '2027-03-01', context: 'De acá a allá, con dos perros.' })

    const overview = await call('get_overview')
    expect(overview.isError).toBeFalsy()
    const data = overview.structuredContent
    expect(data).toMatchObject({
      today: '2026-12-07',
      household: {
        name: 'Nuestra mudanza',
        timezone: 'Europe/Madrid',
        members: ['Ana', 'Luis'],
        you: 'Ana',
      },
      move: { date: '2027-03-01', daysLeft: 84, context: 'De acá a allá, con dos perros.' },
      progress: { pending: 3, done: 1 },
      labels: [{ label: 'acá', pending: 2 }],
    })
    expect(data?.topics).toHaveLength(10)
    expect(data?.topics).toContainEqual({ topic: 'Envíos', pending: 0, done: 1 })
    expect(data?.topics).toContainEqual({ topic: 'Legal', pending: 0, done: 0 })
    const numbers = (key: string) => numbersIn(data?.[key])
    expect(numbers('overdue')).toEqual([1])
    expect(numbers('next14Days')).toEqual([2])
    expect(numbers('important')).toEqual([1, 3])

    const said = text(overview)
    expect(said).toContain('Hoy es lun 7 dic 2026 (2026-12-07), en Europe/Madrid.')
    expect(said).toContain('Hogar «Nuestra mudanza»: Ana (tú) y Luis.')
    expect(said).toContain(
      'Mudanza: lun 1 mar 2027 (2027-03-01); faltan 84 días.\nSobre la mudanza:\nDe acá a allá, con dos perros.',
    )
    expect(said).toContain('Pendientes: 3 · Hechos: 1')
    expect(said).toContain('- Envíos: 0 pendientes, 1 hecho')
    expect(said).toContain(
      'Atrasados (1)\n- #1 Sacar el certificado de salud de los perros · Mascotas · fecha 2026-12-05 (Atrasado · 5 dic) · importante · etiquetas: acá',
    )
    expect(said).toContain(
      'Próximos 14 días (1)\n- #2 Vender el carro · Ventas · fecha 2026-12-15 (mar 15 dic) · etiquetas: acá',
    )
    expect(said).toContain('Importantes (2)')
    expect(said).toContain('Etiquetas en uso (pendientes con cada una): acá 2')
  })

  it('names the 30 labels most used in the overview, and says how many more', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    const tasks = Array.from({ length: 7 }, (_, i) => ({
      title: `Pendiente ${i + 1}`,
      topic: 'Otros',
      labels: Array.from({ length: 5 }, (_, j) => `e${i * 5 + j + 1}`),
    }))
    await call('add_tasks', {
      tasks: [...tasks, { title: 'Otro', topic: 'Otros', labels: ['e35'] }],
    })

    const overview = await call('get_overview')
    const labels = overview.structuredContent?.labels as { label: string; pending: number }[]
    expect(labels).toHaveLength(30)
    expect(labels.slice(0, 3)).toEqual([
      { label: 'e35', pending: 2 },
      { label: 'e1', pending: 1 },
      { label: 'e2', pending: 1 },
    ])
    expect(text(overview)).toContain(
      'Etiquetas en uso (pendientes con cada una): e35 2, e1 1, e2 1, ',
    )
    expect(text(overview)).toContain('e29 1 (y 5 más: list_tasks con label)')
  })

  it('says what is missing in the overview of an empty household', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    const said = text(await call('get_overview'))
    expect(said).toContain('Mudanza: sin fecha (se pone con update_move cuando la sepan).')
    expect(said).toContain('Sobre la mudanza: vacío.')
    expect(said).toContain('Atrasados: nada.')
    expect(said).toContain('Etiquetas en uso: ninguna.')
  })

  it('lists what is pending by topic, with the start of the notes, and filters', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    await call('add_tasks', { tasks: SAMPLE })
    await call('add_tasks', {
      tasks: [{ title: 'Llevar a los perros al veterinario', topic: 'Mascotas' }],
    })

    const pending = await call('list_tasks')
    expect(text(pending)).toBe(
      [
        'Pendientes (5)',
        '',
        'Mascotas',
        '- #1 Sacar el certificado de salud de los perros · fecha 2026-12-05 (Atrasado · 5 dic) · importante · etiquetas: acá',
        '- #5 Llevar a los perros al veterinario',
        '',
        'Ventas',
        '- #2 Vender el carro · fecha 2026-12-15 (mar 15 dic) · etiquetas: acá',
        '',
        'Envíos',
        '- #4 Cotizar un contenedor',
        '  notas: Pedir tres presupuestos.',
        '',
        'Viaje',
        '- #3 Comprar los pasajes · fecha 2027-01-15 (vie 15 ene) · importante',
      ].join('\n'),
    )
    expect(pending.structuredContent?.total).toBe(5)
    expect(pending.structuredContent?.tasks).toContainEqual(
      expect.objectContaining({ number: 4, notesPreview: 'Pedir tres presupuestos.' }),
    )

    const numbers = async (args: Record<string, unknown>) =>
      numbersIn((await call('list_tasks', args)).structuredContent?.tasks)
    expect(await numbers({ topic: 'mascota' })).toEqual([1, 5])
    expect(await numbers({ label: '#ACÁ' })).toEqual([1, 2])
    expect(await numbers({ text: 'perros' })).toEqual([1, 5])
    expect(await numbers({ text: 'presupuestos' })).toEqual([4])
    expect(await numbers({ important: true })).toEqual([1, 3])
    expect(await numbers({ dueBy: '2026-12-31' })).toEqual([1, 2])
    expect(await numbers({ topic: 'Ventas', status: 'done' })).toEqual([])

    expect(text(await call('list_tasks', { topic: 'Mascotas', important: true }))).toBe(
      [
        'Filtro: tema Mascotas · importantes',
        '',
        'Pendientes (1)',
        '- #1 Sacar el certificado de salud de los perros · fecha 2026-12-05 (Atrasado · 5 dic) · importante · etiquetas: acá',
      ].join('\n'),
    )
    expect(text(await call('list_tasks', { text: 'gato' }))).toBe(
      'Filtro: texto «gato»\n\nNada pendiente con ese filtro.',
    )
    const unknown = await call('list_tasks', { topic: 'Perros' })
    expect(unknown.isError).toBe(true)
    const badDate = await call('list_tasks', { dueBy: 'mañana' })
    expect(text(badDate)).toBe('La fecha tiene que ser AAAA-MM-DD y existir.')
  })

  it('lists what is done, the most recent first, and everything', async () => {
    const { app, ana, clock } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    expect(text(await call('list_tasks', { status: 'done' }))).toBe('Nada hecho todavía.')
    await call('add_tasks', { tasks: SAMPLE })
    await call('complete_tasks', { tasks: ['#2'] })
    clock.now += 60_000
    await call('complete_tasks', { tasks: ['contenedor'] })

    expect(text(await call('list_tasks', { status: 'done' }))).toBe(
      [
        'Hechos (2)',
        '- #4 Cotizar un contenedor · Envíos · hecho el 7 dic por Ana',
        '  notas: Pedir tres presupuestos.',
        '- #2 Vender el carro · Ventas · hecho el 7 dic por Ana · etiquetas: acá',
      ].join('\n'),
    )
    const all = await call('list_tasks', { status: 'all' })
    expect(numbersIn(all.structuredContent?.tasks)).toEqual([1, 3, 4, 2])
  })

  it('shows one task whole, by its number or its title', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    await call('add_tasks', { tasks: SAMPLE })

    const byNumber = await call('get_task', { task: '#4' })
    expect(text(byNumber)).toBe(
      [
        '#4 Cotizar un contenedor',
        'Tema: Envíos · Sin fecha',
        'Pendiente. Apuntado por Ana el 7 dic.',
        'Notas:\nPedir tres presupuestos.',
      ].join('\n'),
    )
    expect(byNumber.structuredContent).toEqual({
      number: 4,
      title: 'Cotizar un contenedor',
      topic: 'Envíos',
      dueDate: null,
      important: false,
      labels: [],
      done: false,
      notes: 'Pedir tres presupuestos.',
      createdBy: 'Ana',
      createdAt: '2026-12-07T12:00:00.000Z',
      doneBy: null,
      doneAt: null,
    })
    expect(text(await call('get_task', { task: 'certificado perros' }))).toBe(
      [
        '#1 Sacar el certificado de salud de los perros',
        'Tema: Mascotas · Fecha: 2026-12-05 (Atrasado · 5 dic) · Importante · Etiquetas: acá',
        'Pendiente. Apuntado por Ana el 7 dic.',
        'Sin notas.',
      ].join('\n'),
    )
    const missing = await call('get_task', { task: 'gato' })
    expect(missing.isError).toBe(true)
    expect(text(missing)).toBe(
      '«gato» no aparece.\nUsa el número (#12) o un título más completo; list_tasks los muestra.',
    )
  })

  it('changes only what it is told, and adds to the notes', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    await call('add_tasks', { tasks: SAMPLE })
    const revision = (await ana.household()).revision

    const dated = await call('update_task', { task: '2', dueDate: '2027-01-10', important: true })
    expect(text(dated)).toBe(
      'Listo:\n- #2 Vender el carro · Ventas · fecha 2027-01-10 (dom 10 ene) · importante · etiquetas: acá',
    )
    expect((await ana.household()).revision).toBe(revision + 1)

    await call('update_task', { task: 'carro', appendNotes: 'Lo quiere comprar un vecino.' })
    const notes = await call('update_task', { task: '#2', appendNotes: '  Pide 3000.  ' })
    expect(notes.structuredContent?.notes).toBe('Lo quiere comprar un vecino.\n\nPide 3000.')

    const moved = await call('update_task', {
      task: 'vender el carro',
      title: 'vender el carro y la moto',
      topic: 'Dinero',
      dueDate: null,
      labels: [],
      notes: 'Todo junto.',
    })
    expect(moved.structuredContent).toMatchObject({
      number: 2,
      title: 'Vender el carro y la moto',
      topic: 'Dinero',
      dueDate: null,
      labels: [],
      notes: 'Todo junto.',
    })
    const task = (await ana.household()).tasks.find((one) => one.number === 2)
    expect(task).toMatchObject({ topic: 'money', dueDate: null, notes: 'Todo junto.' })
  })

  it('changes nothing when a change cannot be made', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    await call('add_tasks', { tasks: SAMPLE })
    const revision = (await ana.household()).revision
    const refusals: [Record<string, unknown>, string][] = [
      [
        { task: '2' },
        'Di qué cambiar: title, topic, dueDate, labels, important, notes o appendNotes.',
      ],
      [
        { task: '2', title: 'Comprar los pasajes' },
        'No se cambió nada: ya hay un pendiente con ese título (#3 Comprar los pasajes).',
      ],
      [
        { task: '2', topic: 'Coches' },
        '«Coches» no es un tema. Usa uno de estos: Legal, Dinero, Salud, Mascotas, Ventas, Envíos, Viaje, Casa, Compras, Otros.',
      ],
      [{ task: '2', dueDate: 'el lunes' }, 'La fecha tiene que ser AAAA-MM-DD y existir.'],
      [{ task: '99', important: true }, '«99» no aparece.'],
      [
        { task: '4', appendNotes: 'x'.repeat(3990) },
        'No se cambió nada: las notas pasarían de 4000 caracteres. Resume lo que añades, o reescríbelas enteras con notes.',
      ],
      [{ task: '4', notes: 'x'.repeat(4001) }, 'No se cambió nada: Las notas pueden tener'],
    ]
    for (const [args, message] of refusals) {
      const refused = await call('update_task', args)
      expect(refused.isError).toBe(true)
      expect(text(refused)).toContain(message)
    }
    expect((await ana.household()).revision).toBe(revision)
  })

  it('marks as done by number or by title, and back', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    await call('add_tasks', { tasks: SAMPLE })
    const revision = (await ana.household()).revision

    const done = await call('complete_tasks', { tasks: ['2', 'los pasajes'] })
    expect(text(done)).toBe('Hecho: #2 Vender el carro\nHecho: #3 Comprar los pasajes')
    expect(done.structuredContent).toEqual({
      changed: [
        expect.objectContaining({ number: 2, done: true }),
        expect.objectContaining({ number: 3, done: true }),
      ],
      unchanged: [],
    })
    const household = await ana.household()
    expect(household.revision).toBe(revision + 1)
    expect(household.tasks.filter((task) => task.doneAt).map((task) => task.doneBy)).toEqual([
      'Ana',
      'Ana',
    ])

    // Nothing to change: the revision stays.
    const again = await call('complete_tasks', { tasks: ['#2'] })
    expect(text(again)).toBe('Ya estaba hecho: #2 Vender el carro')
    expect((await ana.household()).revision).toBe(revision + 1)

    const back = await call('complete_tasks', { tasks: ['carro'], done: false })
    expect(text(back)).toBe('De vuelta a pendientes: #2 Vender el carro')
    expect((await ana.household()).tasks.find((task) => task.number === 2)?.doneAt).toBeNull()
  })

  it('marks the pending one when an old one has the same title', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    await call('add_tasks', { tasks: [{ title: 'Comprar los pasajes', topic: 'Viaje' }] })
    await call('complete_tasks', { tasks: ['1'] })
    await call('add_tasks', { tasks: [{ title: 'Comprar los pasajes', topic: 'Viaje' }] })

    expect(text(await call('complete_tasks', { tasks: ['ya compramos los pasajes'] }))).toContain(
      '«ya compramos los pasajes» no aparece.',
    )
    expect(text(await call('complete_tasks', { tasks: ['comprar los pasajes'] }))).toBe(
      'Hecho: #2 Comprar los pasajes',
    )
    // Both done: back to pending, the title is ambiguous until a number says which.
    const ambiguous = await call('complete_tasks', { tasks: ['pasajes'], done: false })
    expect(ambiguous.isError).toBe(true)
    expect(text(ambiguous)).toBe(
      [
        'No se cambió nada.',
        '«pasajes» coincide con varios: #1 Comprar los pasajes, #2 Comprar los pasajes.',
        'Usa el número (#12) o un título más completo; list_tasks los muestra.',
      ].join('\n'),
    )
    await call('complete_tasks', { tasks: ['1'], done: false })
    const taken = await call('complete_tasks', { tasks: ['2'], done: false })
    expect(text(taken)).toBe(
      'No se cambió nada: #2 Comprar los pasajes no puede volver a pendientes porque ya está pendiente #1 Comprar los pasajes.',
    )
  })

  it('changes none when one of the tasks is not found or is ambiguous', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    await call('add_tasks', {
      tasks: [...SAMPLE, { title: 'Vender la bicicleta', topic: 'Ventas' }],
    })
    const revision = (await ana.household()).revision

    const refused = await call('complete_tasks', { tasks: ['3', 'vender', 'gato'] })
    expect(refused.isError).toBe(true)
    expect(text(refused)).toBe(
      [
        'No se cambió nada.',
        '«vender» coincide con varios: #2 Vender el carro, #5 Vender la bicicleta.',
        '«gato» no aparece.',
        'Usa el número (#12) o un título más completo; list_tasks los muestra.',
      ].join('\n'),
    )
    const removal = await call('remove_tasks', { tasks: ['1', 'vender'] })
    expect(text(removal)).toContain('No se borró nada.')

    const household = await ana.household()
    expect(household.revision).toBe(revision)
    expect(household.tasks.every((task) => task.doneAt === null)).toBe(true)
    expect(household.tasks).toHaveLength(5)
  })

  it('removes what it is told, and the app no longer shows it', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    await call('add_tasks', { tasks: SAMPLE })
    const removed = await call('remove_tasks', { tasks: ['#2', 'contenedor', '2'] })
    expect(text(removed)).toBe('Borrado: #2 Vender el carro\nBorrado: #4 Cotizar un contenedor')
    expect(removed.structuredContent).toEqual({
      removed: [expect.objectContaining({ number: 2 }), expect.objectContaining({ number: 4 })],
    })
    expect((await ana.household()).tasks.map((task) => task.number)).toEqual([1, 3])
    expect(text(await call('get_task', { task: '2' }))).toContain('«2» no aparece.')
  })

  it('asks for the number to delete when a title fits a pending and a done one', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token })
    await call('add_tasks', { tasks: [{ title: 'Comprar los pasajes', topic: 'Viaje' }] })
    await call('complete_tasks', { tasks: ['1'] })
    await call('add_tasks', { tasks: [{ title: 'Comprar los pasajes', topic: 'Viaje' }] })

    const ambiguous = await call('remove_tasks', { tasks: ['comprar los pasajes'] })
    expect(ambiguous.isError).toBe(true)
    expect(text(ambiguous)).toContain(
      '«comprar los pasajes» coincide con varios: #1 Comprar los pasajes, #2 Comprar los pasajes.',
    )
    expect((await ana.household()).tasks).toHaveLength(2)
    expect(text(await call('remove_tasks', { tasks: ['#2'] }))).toBe(
      'Borrado: #2 Comprar los pasajes',
    )
  })

  it('sets the move: its date, and «Sobre la mudanza» replaced or added to', async () => {
    const test = await setup()
    const { app, ana } = test
    const householdId = await householdOf(app, ana.cookie)
    const luis = await withToken(
      test,
      await addMember(test, householdId, { name: 'Luis', email: 'luis@example.com' }),
    )
    const { call } = await connect(app, { 'x-api-key': ana.token })
    const revision = (await ana.household()).revision

    const dated = await call('update_move', { moveDate: '2027-03-15' })
    expect(text(dated)).toContain('Mudanza: lun 15 mar 2027 (2027-03-15); faltan 98 días.')
    expect(dated.structuredContent).toEqual({
      move: { date: '2027-03-15', daysLeft: 98, context: '' },
    })
    await call('update_move', { context: 'De acá a allá.' })
    const added = await call('update_move', {
      appendContext: 'El contrato de aquí vence en abril.',
    })
    expect(added.structuredContent?.move).toMatchObject({
      context: 'De acá a allá.\n\nEl contrato de aquí vence en abril.',
    })
    expect(text(added)).toContain(
      'Sobre la mudanza:\nDe acá a allá.\n\nEl contrato de aquí vence en abril.',
    )
    // The other member sees it, and every change raised the revision once.
    const seen = await luis.household()
    expect(seen.revision).toBe(revision + 3)
    expect(seen.household).toMatchObject({
      moveDate: '2027-03-15',
      context: 'De acá a allá.\n\nEl contrato de aquí vence en abril.',
    })

    const undated = await call('update_move', { moveDate: null })
    expect(undated.structuredContent?.move).toMatchObject({ date: null, daysLeft: null })
    for (const [args, message] of [
      [{}, 'Di qué cambiar: moveDate, context o appendContext.'],
      [{ moveDate: '1/3/2027' }, 'La fecha tiene que ser AAAA-MM-DD y existir.'],
      [{ appendContext: 'x'.repeat(3990) }, 'pasaría de 4000 caracteres'],
      [{ context: 'x'.repeat(4001) }, 'puede tener como mucho 4000 caracteres'],
    ] as const) {
      const refused = await call('update_move', args)
      expect(refused.isError).toBe(true)
      expect(text(refused)).toContain(message)
    }
  })

  it('counts the days in the household’s time zone', async () => {
    // 2026-12-07 at 23:30 in UTC is already the 8th in Kiritimati.
    const test = await makeTestApp({ start: Date.UTC(2026, 11, 7, 23, 30) })
    const ana = await account(test, { timezone: 'Pacific/Kiritimati' })
    const { call } = await connect(test.app, { 'x-api-key': ana.token })
    await call('add_tasks', { tasks: [{ title: 'Cancelar el internet', dueDate: '2026-12-07' }] })
    const overview = await call('get_overview')
    expect(overview.structuredContent?.today).toBe('2026-12-08')
    expect(text(overview)).toContain('fecha 2026-12-07 (Atrasado · 7 dic)')
  })

  it('serves the 2026 protocol too', async () => {
    const { app, ana } = await setup()
    const { call } = await connect(app, { 'x-api-key': ana.token }, 'modern')
    await call('add_tasks', { tasks: [{ title: 'Vender el carro', topic: 'Ventas' }] })
    expect(text(await call('list_tasks'))).toBe('Pendientes (1)\n\nVentas\n- #1 Vender el carro')
  })

  it('works on the household of each token’s account, and nothing else', async () => {
    const test = await setup()
    const beto = await account(test, { name: 'Beto', email: 'beto@example.com' })
    const ana = await connect(test.app, { 'x-api-key': test.ana.token })
    const asBeto = await connect(test.app, { authorization: `Bearer ${beto.token}` })

    await ana.call('add_tasks', { tasks: SAMPLE })
    await ana.call('update_move', { context: 'Lo de Ana.' })
    expect(text(await asBeto.call('list_tasks'))).toBe('Nada pendiente.')
    expect(text(await asBeto.call('get_task', { task: '1' }))).toContain('no aparece')
    expect((await asBeto.call('complete_tasks', { tasks: ['1'] })).isError).toBe(true)
    expect((await asBeto.call('remove_tasks', { tasks: ['carro'] })).isError).toBe(true)
    expect((await asBeto.call('update_task', { task: '2', important: true })).isError).toBe(true)
    expect(text(await asBeto.call('get_overview'))).toContain('Sobre la mudanza: vacío.')
    await asBeto.call('add_tasks', { tasks: [{ title: 'Vender el carro' }] })

    const anas = await test.ana.household()
    expect(anas.tasks.map((task) => [task.number, task.doneAt, task.important])).toEqual([
      [1, null, true],
      [2, null, false],
      [3, null, true],
      [4, null, false],
    ])
    expect(anas.household.context).toBe('Lo de Ana.')
    expect((await beto.household()).tasks.map((task) => task.number)).toEqual([1])
  })

  it('notes when each token was last used', async () => {
    const { app, ana, clock } = await setup()
    await connect(app, { 'x-api-key': ana.token })
    const tokens = await ana.api<TokensResponse>('GET', '/tokens')
    expect(tokens.tokens[0]?.lastUsedAt).toBe(new Date(clock.now).toISOString())
  })
})

describe('who can talk to /mcp', () => {
  const METADATA = 'resource_metadata="http://localhost:3001/.well-known/oauth-protected-resource"'

  it('says 401 with where the OAuth is, without a credential', async () => {
    const { app, ana } = await setup()
    const attempts: Record<string, string>[] = [
      {},
      { cookie: ana.cookie },
      { authorization: 'Basic YW5hOmNsYXZl' },
    ]
    for (const headers of attempts) {
      const res = await post(app, headers)
      expect(res.status).toBe(401)
      expect(res.headers.get('www-authenticate')).toBe(`Bearer ${METADATA}`)
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(await res.json()).toMatchObject({ code: 'unauthorized' })
    }
  })

  it('says 401 to a made-up, malformed or revoked token', async () => {
    const { app, ana } = await setup()
    const invented = `mpat_${'A'.repeat(43)}`
    const ok = await post(app, { 'x-api-key': ana.token })
    expect(ok.status).toBe(200)
    expect(ok.headers.get('cache-control')).toBe('no-store')
    await ana.api('DELETE', `/tokens/${ana.tokenId}`)
    for (const token of [invented, 'hola', `${ana.token}x`, ana.token]) {
      const ways: Record<string, string>[] = [
        { 'x-api-key': token },
        { authorization: `Bearer ${token}` },
      ]
      for (const headers of ways) {
        const res = await post(app, headers)
        expect(res.status).toBe(401)
        expect(res.headers.get('www-authenticate')).toBe(
          `Bearer error="invalid_token", ${METADATA}`,
        )
      }
    }
  })

  it('lets x-api-key win over a bearer the client put there', async () => {
    const { app, ana } = await setup()
    const res = await post(app, { 'x-api-key': ana.token, authorization: 'Bearer de-claude' })
    expect(res.status).toBe(200)
    expect(
      (await post(app, { 'x-api-key': 'mpat_nada', authorization: `Bearer ${ana.token}` })).status,
    ).toBe(401)
  })

  it('stops a token when the password of its account changes', async () => {
    const { app, ana, sql } = await setup()
    expect((await post(app, { 'x-api-key': ana.token })).status).toBe(200)
    await sql.query("UPDATE users SET password_hash = $1 WHERE email = 'ana@example.com'", [
      `$2b$04$${'c'.repeat(53)}`,
    ])
    expect((await post(app, { 'x-api-key': ana.token })).status).toBe(401)
  })

  it('answers only POST', async () => {
    const { app, ana } = await setup()
    for (const method of ['GET', 'DELETE', 'PUT']) {
      const res = await app.request('http://localhost/mcp', {
        method,
        headers: { host: 'localhost', 'x-api-key': ana.token },
      })
      expect(res.status).toBe(405)
      expect(res.headers.get('allow')).toBe('POST')
    }
  })

  it('answers only at its own address and at localhost (DNS rebinding)', async () => {
    const { app, ana } = await setup({ env: { APP_URL: 'https://migra.example.com' } })
    const headers = { 'x-api-key': ana.token }
    expect((await post(app, { ...headers, host: 'migra.example.com' })).status).toBe(200)
    expect((await post(app, { ...headers, host: 'localhost:5175' })).status).toBe(200)
    const evil = await post(app, { ...headers, host: 'evil.example.com' })
    expect(evil.status).toBe(403)
    const res = await post(app, { host: 'migra.example.com' })
    expect(res.headers.get('www-authenticate')).toBe(
      'Bearer resource_metadata="https://migra.example.com/.well-known/oauth-protected-resource"',
    )
  })

  it('turns down subscriptions/listen in the 2026 protocol: nothing is ever published', async () => {
    const { app, ana } = await setup()
    const { client } = await connect(app, { 'x-api-key': ana.token }, 'modern')
    await expect(client.listen({ toolsListChanged: true })).rejects.toThrow()
    const { tools } = await client.listTools()
    expect(tools).toHaveLength(8)
  })

  it('takes one message per request: a batch does nothing', async () => {
    const { app, ana } = await setup()
    const add = (id: number) => ({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: {
        name: 'add_tasks',
        arguments: { tasks: [{ title: `Pendiente ${id}`, topic: 'Otros' }] },
      },
    })
    const headers = { 'x-api-key': ana.token, 'mcp-protocol-version': '2025-06-18' }
    const res = await post(app, headers, [add(1), add(2)])
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32600 } })
    expect((await ana.household()).tasks).toEqual([])
  })

  it('refuses a body that is not JSON, is too large or does not say it is JSON', async () => {
    const { app, ana } = await setup()
    const send = (body: string, type = 'application/json') =>
      app.request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          host: 'localhost',
          'content-type': type,
          accept: 'application/json, text/event-stream',
          'x-api-key': ana.token,
        },
        body,
      })
    const broken = await send('{"jsonrpc":')
    expect(broken.status).toBe(400)
    expect(await broken.json()).toMatchObject({ error: { code: -32700 } })

    const padding = 'x'.repeat(300 * 1024)
    const big = await send(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { padding } }),
    )
    expect(big.status).toBe(413)
    expect(await big.json()).toMatchObject({ code: 'too_large' })

    const ping = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
    expect((await send(ping, 'text/plain')).status).toBe(415)
  })

  it('lets each account make 60 requests at once, then one per second', async () => {
    const { app, ana, clock } = await setup()
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' }
    for (let i = 0; i < 60; i++) {
      expect((await post(app, { 'x-api-key': ana.token }, ping)).status).not.toBe(429)
    }
    const limited = await post(app, { 'x-api-key': ana.token }, ping)
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('1')
    expect(await limited.json()).toMatchObject({ code: 'too_many_requests' })

    clock.now += 1_000
    expect((await post(app, { 'x-api-key': ana.token }, ping)).status).not.toBe(429)
  })
})
