import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { ApiErrorBody } from '../../shared/api'
import { type HouseholdSnapshot, householdTag } from '../../shared/household'
import {
  type AddTasksResponse,
  MAX_TASKS_PER_HOUSEHOLD,
  type NewTaskInput,
  type RevisionResponse,
  type Task,
  type TaskPatchInput,
  type TaskResponse,
} from '../../shared/task'
import { Tasks } from '../domain/tasks'
import { DAY_MS } from '../maintenance'
import {
  addMember,
  householdOf,
  jsonInit,
  makeTestApp,
  only,
  seedTasks,
  type TestApp,
} from '../test-helpers'

const SOME_ID = '0b6e4f5a-6d1c-4f3e-9a51-2b7c8d9e0f12'
const NOT_FOUND = { error: 'Ese pendiente ya no está.', code: 'not_found' }
const TITLE_TAKEN = { error: 'Ya hay un pendiente igual.', code: 'title_taken' }

interface Reply<T> {
  status: number
  headers: Headers
  body: T
}

/** JSON calls to /api with the session of one account. */
function client(test: TestApp, cookie: string) {
  async function call<T>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Reply<T>> {
    const res = await test.app.request(
      `/api${path}`,
      jsonInit(method, body, { cookie, ...headers }),
    )
    const text = await res.text()
    return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as T }
  }
  return {
    household: (headers: Record<string, string> = {}) =>
      call<HouseholdSnapshot>('GET', '/household', undefined, headers),
    add: (tasks: NewTaskInput[]) => call<AddTasksResponse>('POST', '/tasks', { tasks }),
    update: (id: string, patch: TaskPatchInput) =>
      call<TaskResponse>('PATCH', `/tasks/${id}`, patch),
    remove: (id: string) => call<RevisionResponse>('DELETE', `/tasks/${id}`),
    restore: (id: string) => call<TaskResponse>('POST', `/tasks/${id}/restore`),
    call,
  }
}

type Client = ReturnType<typeof client>

/** The app with Ana and her household; more people on demand. */
async function setup() {
  const test = await makeTestApp()
  const cookie = await test.register()
  const householdId = await householdOf(test.app, cookie)
  return {
    ...test,
    cookie,
    householdId,
    ana: client(test, cookie),
    /** Luis, in Ana's household. */
    partner: async () => client(test, await addMember(test, householdId)),
    /** Bea, in a household of her own. */
    stranger: async () =>
      client(test, await test.register({ name: 'Bea', email: 'bea@example.com' })),
  }
}

/** Adds one task and gives it back. */
async function addOne(who: Client, entry: NewTaskInput): Promise<Task> {
  const res = await who.add([entry])
  expect(res.status).toBe(200)
  return only(res.body.results).task
}

const titles = (snapshot: HouseholdSnapshot) => snapshot.tasks.map((task) => task.title)

describe('POST /api/tasks', () => {
  it('adds several as one change, numbered one after another', async () => {
    const { ana, clock } = await setup()
    const res = await ana.add([
      {
        title: '  sacar   el pasaporte ',
        topic: 'legal',
        notes: ' Pedir cita en el consulado ',
        dueDate: '2027-01-15',
        important: true,
        labels: ['#acá', 'Urgente'],
      },
      { title: 'Llamar a la abuela' },
      { title: 'Comprar transportadoras', topic: 'pets' },
    ])
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.body.revision).toBe(1)
    expect(res.body.results.map(({ outcome, task }) => [outcome, task.number, task.title])).toEqual(
      [
        ['added', 1, 'Sacar el pasaporte'],
        ['added', 2, 'Llamar a la abuela'],
        ['added', 3, 'Comprar transportadoras'],
      ],
    )
    const at = new Date(clock.now).toISOString()
    expect(res.body.results[0]?.task).toEqual({
      id: expect.any(String),
      number: 1,
      title: 'Sacar el pasaporte',
      topic: 'legal',
      notes: 'Pedir cita en el consulado',
      dueDate: '2027-01-15',
      important: true,
      labels: ['acá', 'Urgente'],
      doneAt: null,
      doneBy: null,
      createdBy: 'Ana',
      createdAt: at,
      updatedAt: at,
    })
    // Without a topic its title decides (nothing in this one: «Otros»); the rest, empty.
    expect(res.body.results[1]?.task).toMatchObject({
      topic: 'other',
      notes: '',
      dueDate: null,
      important: false,
      labels: [],
    })

    const household = await ana.household()
    expect(household.body.revision).toBe(1)
    expect(household.body.tasks).toEqual(res.body.results.map((result) => result.task))
  })

  it('keeps the id the client made', async () => {
    const { ana } = await setup()
    const id = randomUUID()
    expect((await addOne(ana, { id, title: 'Vender el carro' })).id).toBe(id)
  })

  it('never repeats a pending title, also within one request and however it is written', async () => {
    const { ana } = await setup()
    const pasaporte = await addOne(ana, { title: 'Sacar el pasaporte' })
    const res = await ana.add([
      { title: '¡SACAR el pasapórte!' },
      { title: 'Vacunar a los perros' },
      { title: 'vacunar  a los perros.' },
    ])
    expect(res.body.revision).toBe(2)
    expect(res.body.results.map((result) => result.outcome)).toEqual([
      'unchanged',
      'added',
      'unchanged',
    ])
    expect(res.body.results[0]?.task).toEqual(pasaporte)
    expect(res.body.results[2]?.task).toEqual(res.body.results[1]?.task)
    expect(titles((await ana.household()).body)).toEqual([
      'Sacar el pasaporte',
      'Vacunar a los perros',
    ])

    // Nothing but duplicates: nothing changes, not even the revision.
    const again = await ana.add([{ title: 'sacar el pasaporte' }])
    expect(again.body).toEqual({
      revision: 2,
      results: [{ outcome: 'unchanged', task: pasaporte }],
    })
  })

  it('adds again a title that is done or deleted: only pending titles are unique', async () => {
    const { ana } = await setup()
    const banco = await addOne(ana, { title: 'Llamar al banco' })
    await ana.update(banco.id, { done: true })
    const again = await ana.add([{ title: 'Llamar al banco' }])
    expect(again.body.results[0]).toMatchObject({
      outcome: 'added',
      task: { number: 2, doneAt: null },
    })
    expect(again.body.results[0]?.task.id).not.toBe(banco.id)

    const carro = await addOne(ana, { title: 'Vender el carro' })
    await ana.remove(carro.id)
    const sold = await ana.add([{ title: 'Vender el carro' }])
    expect(sold.body.results[0]).toMatchObject({ outcome: 'added', task: { number: 4 } })
  })

  it('takes a known id as a harmless retry that adds nothing', async () => {
    const { ana } = await setup()
    const id = randomUUID()
    const first = await ana.add([{ id, title: 'Sacar el pasaporte' }])
    const retry = await ana.add([{ id, title: 'Sacar el pasaporte' }])
    expect(retry.body).toEqual({
      revision: 1,
      results: [{ outcome: 'unchanged', task: first.body.results[0]?.task }],
    })

    // The id decides, whatever the title; the same id twice in a request adds once.
    const other = randomUUID()
    const res = await ana.add([
      { id, title: 'Otra cosa' },
      { id: other, title: 'Vender el carro' },
      { id: other, title: 'Vender la moto' },
    ])
    expect(res.body.results.map(({ outcome, task }) => [outcome, task.id, task.number])).toEqual([
      ['unchanged', id, 1],
      ['added', other, 2],
      ['unchanged', other, 2],
    ])

    // Also once deleted: a late retry does not bring it back.
    await ana.remove(id)
    const late = await ana.add([{ id, title: 'Sacar el pasaporte' }])
    expect(late.body.results[0]).toMatchObject({ outcome: 'unchanged', task: { id, number: 1 } })
    const household = (await ana.household()).body
    expect(late.body.revision).toBe(household.revision)
    expect(titles(household)).toEqual(['Vender el carro'])

    // No number went to the retries.
    expect((await addOne(ana, { title: 'Comprar maletas' })).number).toBe(3)
  })

  it('never reveals nor touches an id of another household: it uses a new one', async () => {
    const { ana, stranger } = await setup()
    const bea = await stranger()
    const ofAna = await addOne(ana, { title: 'Sacar el pasaporte' })
    const res = await bea.add([{ id: ofAna.id, title: 'Vender el carro' }])
    expect(res.status).toBe(200)
    expect(res.body.results[0]).toMatchObject({
      outcome: 'added',
      task: { number: 1, title: 'Vender el carro', createdBy: 'Bea' },
    })
    expect(res.body.results[0]?.task.id).not.toBe(ofAna.id)
    expect((await ana.household()).body).toMatchObject({ revision: 1, tasks: [ofAna] })
  })

  it('never reuses a number, not after deleting nor after the cleanup', async () => {
    const { ana, sql, clock } = await setup()
    const added = await ana.add([{ title: 'Uno' }, { title: 'Dos' }])
    const dos = added.body.results[1]?.task as Task
    await ana.remove(dos.id)
    expect((await addOne(ana, { title: 'Tres' })).number).toBe(3)

    clock.now += 8 * DAY_MS
    expect(await new Tasks(sql, () => clock.now).purgeDeleted()).toBe(1)
    expect((await addOne(ana, { title: 'Cuatro' })).number).toBe(4)
    // Gone for good: «Deshacer» can no longer bring it back.
    expect((await ana.restore(dos.id)).status).toBe(404)
  })

  it('stops at 2000 tasks counting the done ones, adding nothing of a request that passes them', async () => {
    const { ana, sql, householdId } = await setup()
    await seedTasks(sql, householdId, MAX_TASKS_PER_HOUSEHOLD - 1)
    await sql.query('UPDATE tasks SET done_at = $2 WHERE household_id = $1 AND number % 2 = 0', [
      householdId,
      '2026-12-01T10:00:00Z',
    ])
    const state = async () =>
      only(
        await sql.query<{ tasks: number; revision: number; next_number: number }>(
          `SELECT (SELECT count(*)::int FROM tasks WHERE household_id = $1) AS tasks,
                  revision::int AS revision, next_number
             FROM households WHERE id = $1`,
          [householdId],
        ),
      )

    const full = await ana.call<ApiErrorBody>('POST', '/tasks', {
      tasks: [{ title: 'Una más' }, { title: 'Y otra' }],
    })
    expect(full.status).toBe(409)
    expect(full.body).toEqual({
      error:
        'Tu hogar ya tiene 2000 pendientes contando los hechos: borra alguno para hacer sitio.',
      code: 'too_many_tasks',
    })
    expect(await state()).toEqual({ tasks: 1999, revision: 0, next_number: 2000 })

    const last = await addOne(ana, { title: 'Una más' })
    expect(last.number).toBe(2000)
    // Full: a duplicate needs no room, something new does, and deleting makes some.
    expect((await ana.add([{ title: 'una más' }])).body.results[0]?.outcome).toBe('unchanged')
    expect((await ana.add([{ title: 'Y otra' }])).status).toBe(409)
    await ana.remove(last.id)
    expect((await addOne(ana, { title: 'Y otra' })).number).toBe(2001)
  })

  it.each([
    ['no list', {}],
    ['an empty list', { tasks: [] }],
    ['more than 50', { tasks: Array.from({ length: 51 }, (_, i) => ({ title: `Cosa ${i}` })) }],
    ['an empty title', { tasks: [{ title: '   ' }] }],
    ['a title over 120 characters', { tasks: [{ title: 'a'.repeat(121) }] }],
    ['NUL in a title', { tasks: [{ title: 'Sacar el\u0000pasaporte' }] }],
    ['NUL in the notes', { tasks: [{ title: 'Sacar el pasaporte', notes: 'Cita\u0000' }] }],
    ['NUL in a label', { tasks: [{ title: 'Sacar el pasaporte', labels: ['acá\u0000'] }] }],
    ['a topic that does not exist', { tasks: [{ title: 'Sacar el pasaporte', topic: 'cats' }] }],
    [
      'a date that does not exist',
      { tasks: [{ title: 'Sacar el pasaporte', dueDate: '2027-02-30' }] },
    ],
    [
      'six labels',
      { tasks: [{ title: 'Sacar el pasaporte', labels: ['a', 'b', 'c', 'd', 'e', 'f'] }] },
    ],
    ['an id that is not a uuid', { tasks: [{ id: 'pasaporte-1', title: 'Sacar el pasaporte' }] }],
    ['one bad entry among good ones', { tasks: [{ title: 'Vender el carro' }, { title: '' }] }],
  ])('answers 400 for %s, adding nothing', async (_, body) => {
    const { ana } = await setup()
    const res = await ana.call<ApiErrorBody>('POST', '/tasks', body)
    expect(res.status).toBe(400)
    expect(res.body.code).toBe('bad_request')
    expect(res.body.details?.length).toBeGreaterThan(0)
    expect((await ana.household()).body).toMatchObject({ revision: 0, tasks: [] })
  })

  it('says what is wrong in Spanish, also when the body is not JSON', async () => {
    const { ana, app, cookie } = await setup()
    const nul = await ana.call<ApiErrorBody>('POST', '/tasks', {
      tasks: [{ title: 'Sacar el\u0000pasaporte' }],
    })
    const message = 'El texto lleva un carácter que no se puede guardar.'
    expect(nul.body).toEqual({ error: message, code: 'bad_request', details: [message] })

    const res = await app.request('/api/tasks', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: 'sacar el pasaporte',
    })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: 'No se entendió la petición: se esperaba JSON.',
      code: 'bad_request',
    })
  })
})

describe('PATCH /api/tasks/:id', () => {
  it('changes only the fields that come', async () => {
    const { ana, clock } = await setup()
    const task = await addOne(ana, { title: 'Sacar el pasaporte', topic: 'legal', labels: ['acá'] })
    clock.now += 60_000

    const notes = await ana.update(task.id, { notes: ' Pedir cita en el consulado ' })
    expect(notes.status).toBe(200)
    expect(notes.body).toEqual({
      revision: 2,
      task: {
        ...task,
        notes: 'Pedir cita en el consulado',
        updatedAt: new Date(clock.now).toISOString(),
      },
    })

    const date = await ana.update(task.id, { dueDate: '2027-01-15', important: true })
    expect(date.body).toEqual({
      revision: 3,
      task: { ...notes.body.task, dueDate: '2027-01-15', important: true },
    })

    const more = await ana.update(task.id, {
      title: ' renovar   el pasaporte ',
      topic: 'travel',
      labels: ['allá', 'Urgente'],
      dueDate: null,
    })
    expect(more.body).toEqual({
      revision: 4,
      task: {
        ...date.body.task,
        title: 'Renovar el pasaporte',
        topic: 'travel',
        labels: ['allá', 'Urgente'],
        dueDate: null,
      },
    })
    expect((await ana.household()).body.tasks).toEqual([more.body.task])
  })

  it('keeps both of two changes to different fields of a task', async () => {
    const { ana, partner } = await setup()
    const luis = await partner()
    const task = await addOne(ana, { title: 'Sacar el pasaporte' })
    // Each device sends only the field it changed, at the same time.
    const [notes, date] = await Promise.all([
      ana.update(task.id, { notes: 'Con cita el martes' }),
      luis.update(task.id, { dueDate: '2027-01-15' }),
    ])
    expect([notes.status, date.status]).toEqual([200, 200])
    const household = (await ana.household()).body
    expect(household.tasks[0]).toMatchObject({ notes: 'Con cita el martes', dueDate: '2027-01-15' })
    expect(household.revision).toBe(Math.max(notes.body.revision, date.body.revision))
  })

  it('marks as done with who and when, keeps them when marked again, and clears them when back to pending', async () => {
    const { ana, partner, clock } = await setup()
    const luis = await partner()
    const task = await addOne(ana, { title: 'Sacar el pasaporte' })
    clock.now += 60_000
    const at = new Date(clock.now).toISOString()

    const done = await luis.update(task.id, { done: true })
    expect(done.status).toBe(200)
    expect(done.body.task).toEqual({ ...task, doneAt: at, doneBy: 'Luis', updatedAt: at })

    clock.now += 60_000
    expect((await ana.update(task.id, { done: true })).body).toEqual(done.body)

    const pending = await ana.update(task.id, { done: false })
    expect(pending.body).toEqual({
      revision: done.body.revision + 1,
      task: { ...task, updatedAt: new Date(clock.now).toISOString() },
    })
    expect((await ana.update(task.id, { done: false })).body).toEqual(pending.body)
  })

  it('changes nothing, not even the revision, when the values are the same', async () => {
    const { ana } = await setup()
    const fields = {
      title: 'Sacar el pasaporte',
      topic: 'legal',
      notes: 'Con cita',
      dueDate: '2027-01-15',
      important: true,
      labels: ['acá', 'Urgente'],
    } satisfies NewTaskInput
    const task = await addOne(ana, fields)
    expect((await ana.update(task.id, { ...fields, done: false })).body).toEqual({
      revision: 1,
      task,
    })
    expect((await ana.update(task.id, {})).body).toEqual({ revision: 1, task })
  })

  it('refuses a title that another pending task has, changing nothing', async () => {
    const { ana } = await setup()
    const added = await ana.add([{ title: 'Sacar el pasaporte' }, { title: 'Vender el carro' }])
    const [pasaporte, carro] = added.body.results.map((result) => result.task)
    if (!pasaporte || !carro) throw new Error('missing tasks')
    const res = await ana.call<ApiErrorBody>('PATCH', `/tasks/${carro.id}`, {
      title: '¡sacar el PASAPORTE!',
      notes: 'Algo',
    })
    expect(res.status).toBe(409)
    expect(res.body).toEqual(TITLE_TAKEN)
    expect((await ana.household()).body).toMatchObject({ revision: 1, tasks: [pasaporte, carro] })

    // Its own title, written another way, is fine.
    expect((await ana.update(carro.id, { title: 'vender el CARRO' })).body.task.title).toBe(
      'Vender el CARRO',
    )
    // A done task does not hold its title: renaming while marking it done is fine.
    const done = await ana.update(carro.id, { title: 'Sacar el pasaporte', done: true })
    expect(done.status).toBe(200)
    // …but it cannot be pending again while the other one is.
    const back = await ana.call<ApiErrorBody>('PATCH', `/tasks/${carro.id}`, { done: false })
    expect(back.status).toBe(409)
    expect(back.body).toEqual(TITLE_TAKEN)
    expect((await ana.household()).body.tasks[1]?.doneAt).toBe(done.body.task.doneAt)
  })

  it('refuses to bring back to pending a task whose title was added again', async () => {
    const { ana } = await setup()
    const first = await addOne(ana, { title: 'Llamar al banco' })
    await ana.update(first.id, { done: true })
    await addOne(ana, { title: 'Llamar al banco' })
    const res = await ana.call<ApiErrorBody>('PATCH', `/tasks/${first.id}`, { done: false })
    expect(res.status).toBe(409)
    expect(res.body).toEqual(TITLE_TAKEN)
  })

  it('answers 404 for a task that is not there or is deleted', async () => {
    const { ana } = await setup()
    const missing = await ana.call<ApiErrorBody>('PATCH', `/tasks/${randomUUID()}`, { done: true })
    expect(missing.status).toBe(404)
    expect(missing.body).toEqual(NOT_FOUND)

    const task = await addOne(ana, { title: 'Sacar el pasaporte' })
    await ana.remove(task.id)
    expect((await ana.update(task.id, { done: true })).status).toBe(404)
  })

  it.each([
    ['an empty title', { title: '' }],
    ['NUL in the title', { title: 'Sacar\u0000' }],
    ['NUL in the notes', { notes: 'Cita\u0000' }],
    ['done that is not true or false', { done: 'sí' }],
    ['a date that does not exist', { dueDate: '2027-13-01' }],
    ['a topic that does not exist', { topic: 'cats' }],
    ['labels that are not a list', { labels: 'acá' }],
  ])('answers 400 for %s, changing nothing', async (_, patch) => {
    const { ana } = await setup()
    const task = await addOne(ana, { title: 'Sacar el pasaporte' })
    const res = await ana.call<ApiErrorBody>('PATCH', `/tasks/${task.id}`, patch)
    expect(res.status).toBe(400)
    expect(res.body.code).toBe('bad_request')
    expect((await ana.household()).body).toMatchObject({ revision: 1, tasks: [task] })
  })
})

describe('DELETE /api/tasks/:id', () => {
  it('deletes softly, and deleting again answers the revision without raising it', async () => {
    const { ana, sql, clock } = await setup()
    const added = await ana.add([{ title: 'Uno' }, { title: 'Dos' }])
    const uno = added.body.results[0]?.task as Task
    clock.now += 60_000

    const first = await ana.remove(uno.id)
    expect(first).toMatchObject({ status: 200, body: { revision: 2 } })
    expect(titles((await ana.household()).body)).toEqual(['Dos'])
    // The row stays, marked, so «Deshacer» can bring it back.
    const row = only(
      await sql.query<{ deleted_at: Date }>('SELECT deleted_at FROM tasks WHERE id = $1', [uno.id]),
    )
    expect(row.deleted_at.toISOString()).toBe(new Date(clock.now).toISOString())

    expect((await ana.remove(uno.id)).body).toEqual({ revision: 2 })
    expect((await ana.remove(randomUUID())).body).toEqual({ revision: 2 })
  })
})

describe('POST /api/tasks/:id/restore', () => {
  it('brings a deleted task back as it was: its number, its state and who wrote it down', async () => {
    const { ana, partner, clock } = await setup()
    const luis = await partner()
    const added = await ana.add([
      { title: 'Uno' },
      { title: 'Dos', notes: 'Con notas' },
      { title: 'Tres' },
    ])
    const dos = added.body.results[1]?.task as Task
    const done = (await luis.update(dos.id, { done: true })).body.task
    const deleted = await luis.remove(dos.id)
    expect(titles((await ana.household()).body)).toEqual(['Uno', 'Tres'])

    clock.now += 60_000
    const res = await luis.restore(dos.id)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ revision: deleted.body.revision + 1, task: done })
    const household = (await ana.household()).body
    expect(household.tasks.map((task) => [task.number, task.title])).toEqual([
      [1, 'Uno'],
      [2, 'Dos'],
      [3, 'Tres'],
    ])
    expect(household.tasks[1]).toEqual(done)

    // What is not deleted comes back as it is, changing nothing.
    expect((await ana.restore(dos.id)).body).toEqual(res.body)
  })

  it('refuses to bring back a pending task whose title was added again', async () => {
    const { ana } = await setup()
    const first = await addOne(ana, { title: 'Vender el carro' })
    await ana.remove(first.id)
    const second = await addOne(ana, { title: 'vender el carro' })
    const res = await ana.call<ApiErrorBody>('POST', `/tasks/${first.id}/restore`)
    expect(res.status).toBe(409)
    expect(res.body).toEqual(TITLE_TAKEN)
    expect((await ana.household()).body.tasks).toEqual([second])

    // A done one holds no title: it comes back.
    const banco = await addOne(ana, { title: 'Llamar al banco' })
    await ana.update(banco.id, { done: true })
    await ana.remove(banco.id)
    await addOne(ana, { title: 'Llamar al banco' })
    expect((await ana.restore(banco.id)).status).toBe(200)
  })

  it('answers 404 for what is not there', async () => {
    const { ana } = await setup()
    const res = await ana.call<ApiErrorBody>('POST', `/tasks/${randomUUID()}/restore`)
    expect(res.status).toBe(404)
    expect(res.body).toEqual(NOT_FOUND)
  })
})

describe('topics and labels', () => {
  it('puts what comes without a topic where its title says, and keeps the topic that comes', async () => {
    const { ana } = await setup()
    const res = await ana.add([
      { title: 'Vender el carro' },
      { title: 'Certificado de salud de los perros' },
      { title: 'Comprar un colchón' },
      { title: 'Llamar a la abuela' },
      // Claude always says the topic: it knows better than the dictionary.
      { title: 'Comprar los pasajes', topic: 'shopping' },
    ])
    expect(res.body.results.map(({ task }) => task.topic)).toEqual([
      'selling',
      'pets',
      'shopping',
      'other',
      'shopping',
    ])
  })

  it('keeps each label as the household wrote it first, however it comes', async () => {
    const { ana } = await setup()
    const first = await addOne(ana, { title: 'Vender el carro', labels: ['Acá'] })
    expect(first.labels).toEqual(['Acá'])

    const res = await ana.add([
      { title: 'Vender la moto', labels: ['aca', 'ACÁ', 'urgente'] },
      { title: 'Cerrar la cuenta del banco', labels: ['allá'] },
      // Within the same request too.
      { title: 'Abrir una cuenta allá', labels: ['#ALLA', ' Urgente '] },
    ])
    expect(res.body.results.map(({ task }) => task.labels)).toEqual([
      ['Acá', 'urgente'],
      ['allá'],
      ['allá', 'urgente'],
    ])

    const changed = await ana.update(first.id, { labels: ['URGENTE', 'aca', 'Nuevo'] })
    expect(changed.body.task.labels).toEqual(['urgente', 'Acá', 'Nuevo'])
  })

  it('forgets the form of a label no task uses any more', async () => {
    const { ana } = await setup()
    const task = await addOne(ana, { title: 'Vender el carro', labels: ['Acá'] })
    await ana.remove(task.id)
    expect((await addOne(ana, { title: 'Vender la moto', labels: ['aca'] })).labels).toEqual([
      'aca',
    ])
  })
})

describe('the revision of the household', () => {
  it('goes up once with every change, and so does the ETag; what changes nothing keeps them', async () => {
    const { ana, householdId } = await setup()
    let tag = (await ana.household()).headers.get('etag') ?? ''
    async function expectChange(revision: number) {
      const res = await ana.household({ 'if-none-match': tag })
      expect(res.status).toBe(200)
      expect(res.body.revision).toBe(revision)
      tag = householdTag(householdId, revision)
      expect(res.headers.get('etag')).toBe(tag)
    }
    async function expectNoChange() {
      expect((await ana.household({ 'if-none-match': tag })).status).toBe(304)
    }

    const added = await ana.add([{ title: 'Uno' }, { title: 'Dos' }, { title: 'Tres' }])
    expect(added.body.revision).toBe(1)
    await expectChange(1)
    const uno = added.body.results[0]?.task as Task
    await ana.add([{ title: 'uno' }, { id: uno.id, title: 'Uno' }])
    await expectNoChange()

    expect((await ana.update(uno.id, { notes: 'Algo' })).body.revision).toBe(2)
    await expectChange(2)
    await ana.update(uno.id, { notes: 'Algo' })
    await expectNoChange()

    expect((await ana.update(uno.id, { done: true })).body.revision).toBe(3)
    await expectChange(3)
    await ana.update(uno.id, { done: true })
    await ana.restore(uno.id)
    await ana.update(randomUUID(), { done: true })
    await expectNoChange()

    expect((await ana.remove(uno.id)).body.revision).toBe(4)
    await expectChange(4)
    await ana.remove(uno.id)
    await expectNoChange()

    expect((await ana.restore(uno.id)).body.revision).toBe(5)
    await expectChange(5)
  })
})

describe('two households', () => {
  it('never see nor change each other’s tasks', async () => {
    const { ana, stranger } = await setup()
    const bea = await stranger()
    const ofAna = await addOne(ana, { title: 'Sacar el pasaporte' })
    const deleted = await addOne(ana, { title: 'Vender el carro' })
    await ana.remove(deleted.id)

    expect((await bea.household()).body).toMatchObject({ revision: 0, tasks: [] })
    for (const id of [ofAna.id, deleted.id]) {
      expect((await bea.update(id, { title: 'Mío', done: true })).status).toBe(404)
      expect((await bea.restore(id)).status).toBe(404)
      expect((await bea.remove(id)).body).toEqual({ revision: 0 })
    }
    // The same title is another task in another household.
    expect((await bea.add([{ title: 'Sacar el pasaporte' }])).body.results[0]).toMatchObject({
      outcome: 'added',
      task: { number: 1, createdBy: 'Bea' },
    })

    expect((await ana.household()).body).toMatchObject({ revision: 3, tasks: [ofAna] })
    expect((await ana.restore(deleted.id)).status).toBe(200)
  })
})

describe('an id that is not a uuid', () => {
  it.each([
    ['PATCH', '/tasks/pasaporte', { done: true }],
    ['DELETE', '/tasks/12', undefined],
    ['POST', '/tasks/pasaporte/restore', undefined],
  ])('%s %s answers 404 without asking the database', async (method, path, body) => {
    const { ana, sql } = await setup()
    const transaction = vi.spyOn(sql, 'transaction')
    const res = await ana.call<ApiErrorBody>(method, path, body)
    expect(res.status).toBe(404)
    expect(res.body).toEqual(NOT_FOUND)
    expect(transaction).not.toHaveBeenCalled()
  })
})

describe('without a session', () => {
  it.each([
    ['POST', '/api/tasks', { tasks: [{ title: 'Sacar el pasaporte' }] }],
    ['PATCH', `/api/tasks/${SOME_ID}`, { done: true }],
    ['DELETE', `/api/tasks/${SOME_ID}`, undefined],
    ['POST', `/api/tasks/${SOME_ID}/restore`, undefined],
  ])('%s %s answers 401', async (method, path, body) => {
    const { app } = await makeTestApp()
    const res = await app.request(path, jsonInit(method, body))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Necesitas entrar de nuevo.', code: 'unauthorized' })
  })
})
