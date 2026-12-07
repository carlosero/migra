import { afterEach, describe, expect, it, vi } from 'vitest'
import { sortTasks } from '../../shared/order'
import type { Task } from '../../shared/task'
import { setUnauthorizedHandler } from '../api'
import { type Handler, jsonResponse, mockApi } from '../test/fetch'
import { fakeHouseholdServer, makeTask } from '../test/householdServer'
import { createTasksStore, RETRY_DELAYS_MS, type TasksDeps } from './store'

const ANA = 'cuenta-de-ana'
const noNetwork = () => Promise.reject(new TypeError('Failed to fetch'))

const task = makeTask

type Routes = Record<string, Handler>

/** A store against a household server in memory; `change` replaces some of its answers. */
async function setup(
  tasks: Task[] = [],
  change: (routes: Routes) => Routes = () => ({}),
  deps: Partial<TasksDeps> = {},
) {
  const server = fakeHouseholdServer(tasks)
  const api = mockApi({ ...server.routes, ...change(server.routes) })
  const notify = vi.fn()
  const store = createTasksStore({ notify, online: () => true, me: () => 'Ana', ...deps })
  store.getState().open(ANA)
  await vi.waitFor(() => expect(store.getState().status).toBe('ready'))
  const keys = () => api.calls.map((call) => call.key)
  return { server, api, store, notify, keys }
}

type Store = Awaited<ReturnType<typeof setup>>['store']

async function settled(store: Store) {
  await vi.waitFor(() => expect(store.getState().queue).toHaveLength(0))
}

/** What the list shows, in its order: number, title and whether it is done. */
const titles = (store: Store) =>
  sortTasks(store.getState().tasks).map((t) => [t.number, t.title, t.doneAt !== null])

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the list of the household', () => {
  it('shows what is added at once, and then the numbers the server gives', async () => {
    const { store, server } = await setup([task(1, 'Vender el carro')])
    const feedback = store
      .getState()
      .add('comprar los pasajes\nvender el carro\n- Sacar el pasaporte')

    expect(feedback.map((entry) => [entry.title, entry.outcome])).toEqual([
      ['Comprar los pasajes', 'added'],
      ['Vender el carro', 'unchanged'],
      ['Sacar el pasaporte', 'added'],
    ])
    expect(titles(store)).toEqual([
      [1, 'Vender el carro', false],
      [null, 'Comprar los pasajes', false],
      [null, 'Sacar el pasaporte', false],
    ])
    await settled(store)
    expect(titles(store)).toEqual([
      [1, 'Vender el carro', false],
      [2, 'Comprar los pasajes', false],
      [3, 'Sacar el pasaporte', false],
    ])
    expect(server.state.tasks).toHaveLength(3)
  })

  it('reads labels and a date at the end, and shows it at once in the topic it will likely have', async () => {
    // Monday 7 December 2026, at noon.
    const now = () => Date.UTC(2026, 11, 7, 12)
    const { store, server, api } = await setup(
      [task(1, 'Sacar el pasaporte', { labels: ['Acá'] })],
      undefined,
      { now },
    )
    const [added] = store.getState().add('vender el carro #aca para el 15/1')
    const id = added?.id ?? ''
    expect(store.getState().tasks.find((t) => t.id === id)).toMatchObject({
      number: null,
      title: 'Vender el carro',
      topic: 'selling',
      labels: ['Acá'],
      dueDate: '2027-01-15',
    })
    await settled(store)
    // The topic is the server's to choose: it is not sent.
    expect(api.calls.find((call) => call.key === 'POST /api/tasks')?.body).toEqual({
      tasks: [{ id, title: 'Vender el carro', labels: ['Acá'], dueDate: '2027-01-15' }],
    })
    expect(server.state.tasks.at(-1)).toMatchObject({ number: 2, topic: 'selling' })
  })

  it('reads «mañana» as the day after today in the household, wherever the browser is', async () => {
    const now = () => Date.UTC(2026, 11, 7, 12)
    const { store, server } = await setup([], undefined, { now })
    // There it is already Tuesday 8 December (UTC+13).
    server.state.household.timezone = 'Pacific/Auckland'
    server.state.revision++
    await store.getState().load()
    const [added] = store.getState().add('Llamar al veterinario mañana')
    expect(store.getState().tasks.find((t) => t.id === added?.id)?.dueDate).toBe('2026-12-09')
  })

  it('sends the changes in order: marking what was just added waits for it', async () => {
    const { store, server, keys } = await setup()
    const [added] = store.getState().add('Comprar los pasajes')
    const id = added?.id ?? ''
    expect(store.getState().toggle(id)?.doneBy).toBe('Ana')
    await settled(store)
    expect(keys()).toEqual([
      'GET /api/household',
      'POST /api/tasks',
      `PATCH /api/tasks/${id}`,
      'GET /api/household',
    ])
    expect(server.state.tasks[0]).toMatchObject({ number: 1, doneBy: 'Ana' })
  })

  it('undoes marking as done', async () => {
    const { store, server } = await setup([task(1, 'Vender el carro')])
    const id = task(1, '').id
    store.getState().toggle(id)
    store.getState().toggle(id)
    expect(titles(store)).toEqual([[1, 'Vender el carro', false]])
    await settled(store)
    expect(server.state.tasks[0]).toMatchObject({ doneAt: null, doneBy: null })
  })

  it('brings a deleted task back with its number («Deshacer»)', async () => {
    const { store, server, keys } = await setup([task(1, 'Vender el carro'), task(2, 'Comprar')])
    const removed = store.getState().remove(task(1, '').id)
    expect(titles(store)).toEqual([[2, 'Comprar', false]])
    if (removed) store.getState().restore(removed)
    expect(titles(store)).toEqual([
      [1, 'Vender el carro', false],
      [2, 'Comprar', false],
    ])
    await settled(store)
    expect(keys()).toContain(`POST /api/tasks/${task(1, '').id}/restore`)
    expect(server.state.tasks.find((t) => t.number === 1)).toMatchObject({
      title: 'Vender el carro',
      createdBy: 'Ana',
    })
  })

  it('sends only what changed, and refuses a title that is pending already', async () => {
    const { store, api } = await setup([task(1, 'Vender el carro'), task(2, 'Comprar')])
    const [first, second] = [task(1, '').id, task(2, '').id]
    expect(store.getState().update(first, { title: ' vender  el carro ', notes: '' })).toBe('ok')
    expect(store.getState().update(second, { title: 'VENDER el carro.' })).toBe('title_taken')
    expect(store.getState().queue).toHaveLength(0)

    expect(store.getState().update(first, { notes: 'Ver https://example.com\r\n' })).toBe('ok')
    await settled(store)
    const patch = api.calls.find((call) => call.key.startsWith('PATCH'))
    expect(patch?.body).toEqual({ notes: 'Ver https://example.com' })
    expect(store.getState().update('no-existe', { title: 'Algo' })).toBe('not_found')
  })

  it('does not bring back to pending a title that is pending again', async () => {
    const { store, notify } = await setup([
      task(1, 'Vender el carro', { doneAt: '2026-12-04T10:00:00.000Z', doneBy: 'Luis' }),
      task(2, 'Vender el carro'),
    ])
    store.getState().toggle(task(1, '').id)
    expect(notify).toHaveBeenCalledWith('Ya hay un pendiente igual.')
    expect(store.getState().queue).toHaveLength(0)
  })

  it('drops a change the server refuses for good, and says why', async () => {
    const { store, server, notify } = await setup([task(1, 'Vender el carro')])
    // Meanwhile, someone else wrote down the same title.
    server.state.tasks = [...server.state.tasks, task(2, 'Comprar los pasajes')]
    store.getState().update(task(1, '').id, { title: 'Comprar los pasajes' })
    expect(titles(store)).toEqual([[1, 'Comprar los pasajes', false]])
    await settled(store)
    expect(notify).toHaveBeenCalledWith('Ya hay un pendiente igual.')
    expect(store.getState().tasks.find((t) => t.number === 1)?.title).toBe('Vender el carro')
  })

  it('catches up in full when something else changed the household meanwhile', async () => {
    const { store, server } = await setup([task(1, 'Vender el carro')])
    // Claude adds something while this device marks a task.
    server.state.tasks = [...server.state.tasks, task(2, 'Comprar los pasajes')]
    server.state.revision++
    store.getState().toggle(task(1, '').id)
    await vi.waitFor(() =>
      expect(titles(store)).toEqual([
        [2, 'Comprar los pasajes', false],
        [1, 'Vender el carro', true],
      ]),
    )
  })

  it('stops while the session has ended, and carries on after entering again', async () => {
    let ended = true
    const expired = vi.fn()
    setUnauthorizedHandler(expired)
    const { store, server } = await setup([], (routes) => ({
      'POST /api/tasks': (init, url) => {
        const add = routes['POST /api/tasks']
        return ended || !add
          ? jsonResponse({ error: 'Necesitas entrar de nuevo.', code: 'unauthorized' }, 401)
          : add(init, url)
      },
    }))
    store.getState().add('Comprar los pasajes')
    await vi.waitFor(() => expect(expired).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(store.getState().queue).toHaveLength(1)
    expect(server.state.tasks).toHaveLength(0)

    ended = false
    store.getState().resume()
    await settled(store)
    expect(titles(store)).toEqual([[1, 'Comprar los pasajes', false]])
    setUnauthorizedHandler(null)
  })

  it('forgets everything when the account leaves, answers on their way too', async () => {
    let answer = () => {}
    const { store } = await setup([], () => ({
      'POST /api/tasks': () =>
        new Promise((resolve) => {
          answer = () => resolve(jsonResponse({ revision: 2, results: [] }))
        }),
    }))
    store.getState().add('Comprar los pasajes')
    store.getState().reset()
    answer()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(store.getState()).toMatchObject({ status: 'idle', account: null, tasks: [], queue: [] })
  })
})

describe('without a connection', () => {
  it('keeps the changes, and tries again after a while', async () => {
    let connected = false
    const server = fakeHouseholdServer()
    const add = server.routes['POST /api/tasks']
    mockApi({
      ...server.routes,
      'POST /api/tasks': (init, url) => (connected && add ? add(init, url) : noNetwork()),
    })
    const store = createTasksStore({ notify: vi.fn(), online: () => true, me: () => 'Ana' })
    store.getState().open(ANA)
    await vi.waitFor(() => expect(store.getState().status).toBe('ready'))

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    store.getState().add('Comprar los pasajes')
    await vi.advanceTimersByTimeAsync(0)
    expect(store.getState()).toMatchObject({ offline: true, backlog: true, failures: 1 })
    expect(titles(store)).toEqual([[null, 'Comprar los pasajes', false]])

    connected = true
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0])
    expect(store.getState()).toMatchObject({ offline: false, backlog: false, failures: 0 })
    expect(titles(store)).toEqual([[1, 'Comprar los pasajes', false]])
  })

  it('gives up a change the server keeps failing on, and says so', async () => {
    const server = fakeHouseholdServer()
    mockApi({ ...server.routes, 'POST /api/tasks': () => jsonResponse({ error: 'x' }, 500) })
    const notify = vi.fn()
    const store = createTasksStore({ notify, online: () => true, me: () => 'Ana' })
    store.getState().open(ANA)
    await vi.waitFor(() => expect(store.getState().status).toBe('ready'))

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    store.getState().add('Comprar los pasajes')
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0])
    expect(store.getState().queue).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[1])
    expect(store.getState().queue).toHaveLength(0)
    expect(store.getState().tasks).toEqual([])
    expect(notify).toHaveBeenCalledWith('No se pudo guardar un cambio. Vuelve a probar.')
  })
})
