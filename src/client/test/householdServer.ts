import {
  type Household,
  type HouseholdSnapshot,
  householdPatchSchema,
  householdTag,
} from '../../shared/household'
import { cleanLabels } from '../../shared/labels'
import type { ConnectionInfo } from '../../shared/oauth'
import type { NewTaskInput, Task, TaskPatchInput } from '../../shared/task'
import { titleKey } from '../../shared/text'
import { createTokenBodySchema, type PersonalTokenInfo } from '../../shared/tokens'
import { classify } from '../../shared/topics/classify'
import { applyOp, titleTaken } from '../tasks/ops'
import { householdLabels } from '../tasks/views'
import { type Handler, jsonResponse } from './fetch'

const body = (init: RequestInit | undefined): unknown => JSON.parse(String(init?.body ?? '{}'))
const segments = (url: string) => new URL(url, 'http://localhost').pathname.split('/')
const notFound = () => jsonResponse({ error: 'Ese pendiente ya no está.', code: 'not_found' }, 404)
const titleTakenResponse = () =>
  jsonResponse({ error: 'Ya hay un pendiente igual.', code: 'title_taken' }, 409)

export const HOUSEHOLD_ID = 'hogar-1'

/** A task as the server has it: number 1 gets the id …000001. Written down by Ana on 3 Dec. */
export function makeTask(number: number, title: string, fields: Partial<Task> = {}): Task {
  const at = '2026-12-03T10:00:00.000Z'
  return {
    id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
    number,
    title,
    topic: 'other',
    notes: '',
    dueDate: null,
    important: false,
    labels: [],
    doneAt: null,
    doneBy: null,
    createdBy: 'Ana',
    createdAt: at,
    updatedAt: at,
    ...fields,
  }
}

/**
 * A household server in memory with the same rules as the real one, as
 * routes for mockApi. `me` is the name of whoever calls.
 */
export function fakeHouseholdServer(tasks: Task[] = [], me = 'Ana') {
  const state = {
    revision: 1,
    tasks,
    deleted: [] as Task[],
    nextNumber: Math.max(0, ...tasks.map((task) => task.number ?? 0)) + 1,
    household: {
      id: HOUSEHOLD_ID,
      name: 'Nuestra mudanza',
      moveDate: null,
      context: '',
      timezone: 'UTC',
    } as Household,
    members: [{ id: 'cuenta-de-ana', name: 'Ana' }],
    inviteCode: 'invitacion-0001x',
    tokens: [] as PersonalTokenInfo[],
    connections: [] as ConnectionInfo[],
  }
  let ids = 0
  let codes = 1
  let tokenIds = 0

  const snapshot = (): HouseholdSnapshot => ({
    revision: state.revision,
    household: state.household,
    members: state.members,
    tasks: state.tasks,
  })
  const find = (id: string) => state.tasks.find((task) => task.id === id)

  const routes: Record<string, Handler> = {
    'GET /api/household': (init) => {
      const tag = householdTag(HOUSEHOLD_ID, state.revision)
      if (new Headers(init?.headers).get('if-none-match') === tag) {
        return new Response(null, { status: 304, headers: { etag: tag } })
      }
      return jsonResponse(snapshot(), 200, { etag: tag })
    },
    'PATCH /api/household': (init) => {
      const parsed = householdPatchSchema.safeParse(body(init))
      if (!parsed.success) {
        const error = parsed.error.issues[0]?.message ?? 'No vale.'
        return jsonResponse({ error, code: 'bad_request', details: [error] }, 400)
      }
      const next = { ...state.household }
      for (const [key, value] of Object.entries(parsed.data)) {
        if (value !== undefined) Object.assign(next, { [key]: value })
      }
      if (JSON.stringify(next) !== JSON.stringify(state.household)) {
        state.household = next
        state.revision++
      }
      return jsonResponse({ revision: state.revision, household: state.household })
    },
    'GET /api/household/invite': () => jsonResponse({ code: state.inviteCode }),
    'POST /api/household/invite': () => {
      state.inviteCode = `invitacion-${String(++codes).padStart(4, '0')}x`
      return jsonResponse({ code: state.inviteCode })
    },
    'GET /api/tokens': () => jsonResponse({ tokens: state.tokens }),
    'POST /api/tokens': (init) => {
      const parsed = createTokenBodySchema.safeParse(body(init))
      if (!parsed.success) {
        const error = parsed.error.issues[0]?.message ?? 'No vale.'
        return jsonResponse({ error, code: 'bad_request', details: [error] }, 400)
      }
      const info: PersonalTokenInfo = {
        id: `token-${++tokenIds}`,
        name: parsed.data.name,
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
      }
      state.tokens = [info, ...state.tokens]
      return jsonResponse({ ...info, token: `mpat_${String(tokenIds).padStart(43, 'x')}` }, 201)
    },
    'DELETE /api/tokens/:id': (_init, url) => {
      const id = segments(url)[3] ?? ''
      if (!state.tokens.some((token) => token.id === id)) {
        return jsonResponse({ error: 'Ese token ya no existe.', code: 'not_found' }, 404)
      }
      state.tokens = state.tokens.filter((token) => token.id !== id)
      return new Response(null, { status: 204 })
    },
    'GET /api/connections': () => jsonResponse({ connections: state.connections }),
    'DELETE /api/connections/:clientId': (_init, url) => {
      const clientId = decodeURIComponent(segments(url)[3] ?? '')
      if (!state.connections.some((connection) => connection.clientId === clientId)) {
        return jsonResponse({ error: 'Esa app ya no está conectada.', code: 'not_found' }, 404)
      }
      state.connections = state.connections.filter((connection) => connection.clientId !== clientId)
      return new Response(null, { status: 204 })
    },
    'POST /api/tasks': (init) => {
      const { tasks: entries } = body(init) as { tasks: NewTaskInput[] }
      const at = new Date().toISOString()
      let added = false
      const results = entries.map((entry) => {
        const known =
          (entry.id ? find(entry.id) : undefined) ??
          state.tasks.find(
            (task) => task.doneAt === null && titleKey(task.title) === titleKey(entry.title),
          )
        if (known) return { task: known, outcome: 'unchanged' }
        const task: Task = {
          id: entry.id ?? `server-${++ids}`,
          number: state.nextNumber++,
          title: entry.title,
          topic: entry.topic ?? classify(entry.title),
          notes: entry.notes ?? '',
          dueDate: entry.dueDate ?? null,
          important: entry.important ?? false,
          labels: cleanLabels(entry.labels ?? [], householdLabels(state.tasks)),
          doneAt: null,
          doneBy: null,
          createdBy: me,
          createdAt: at,
          updatedAt: at,
        }
        state.tasks = [...state.tasks, task]
        added = true
        return { task, outcome: 'added' }
      })
      if (added) state.revision++
      return jsonResponse({ revision: state.revision, results })
    },
    'PATCH /api/tasks/:id': (init, url) => {
      const id = segments(url)[3] ?? ''
      const current = find(id)
      if (!current) return notFound()
      const sent = body(init) as TaskPatchInput
      const patch = sent.labels
        ? { ...sent, labels: cleanLabels(sent.labels, householdLabels(state.tasks)) }
        : sent
      const pending = patch.done === undefined ? current.doneAt === null : !patch.done
      if (pending && titleTaken(state.tasks, patch.title ?? current.title, id)) {
        return titleTakenResponse()
      }
      const before = JSON.stringify(current)
      const at = new Date().toISOString()
      state.tasks = applyOp(state.tasks, { kind: 'patch', at, by: me, id, patch })
      const after = find(id) as Task
      const same = { ...after, updatedAt: current.updatedAt }
      if (JSON.stringify(same) === before) {
        state.tasks = state.tasks.map((task) => (task.id === id ? current : task))
        return jsonResponse({ revision: state.revision, task: current })
      }
      state.revision++
      return jsonResponse({ revision: state.revision, task: after })
    },
    'DELETE /api/tasks/:id': (_init, url) => {
      const task = find(segments(url)[3] ?? '')
      if (task) {
        state.tasks = state.tasks.filter((other) => other !== task)
        state.deleted = [...state.deleted, task]
        state.revision++
      }
      return jsonResponse({ revision: state.revision })
    },
    'POST /api/tasks/:id/restore': (_init, url) => {
      const id = segments(url)[3] ?? ''
      const present = find(id)
      if (present) return jsonResponse({ revision: state.revision, task: present })
      const task = state.deleted.find((other) => other.id === id)
      if (!task) return notFound()
      if (task.doneAt === null && titleTaken(state.tasks, task.title)) return titleTakenResponse()
      state.deleted = state.deleted.filter((other) => other !== task)
      state.tasks = [...state.tasks, task]
      state.revision++
      return jsonResponse({ revision: state.revision, task })
    },
  }
  return { state, routes }
}
