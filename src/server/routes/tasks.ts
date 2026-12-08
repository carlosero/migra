import { Hono } from 'hono'
import type { ApiErrorBody } from '../../shared/api'
import {
  type AddTasksResponse,
  addTasksBodySchema,
  MAX_TASKS_PER_HOUSEHOLD,
  NOTES_MAX_LENGTH,
  type RevisionResponse,
  type TaskResponse,
  taskPatchSchema,
} from '../../shared/task'
import type { Tasks } from '../domain/tasks'
import { isUuid } from '../sql'
import { type AppEnv, sessionUser } from './auth'
import { readBody } from './request'

export interface TaskDeps {
  tasks: Tasks
}

const notFound = {
  error: 'Ese pendiente ya no está.',
  code: 'not_found',
} as const satisfies ApiErrorBody

const titleTaken = {
  error: 'Ya hay un pendiente igual.',
  code: 'title_taken',
} as const satisfies ApiErrorBody

const NOTES_TOO_LONG = `Las notas pueden tener como mucho ${NOTES_MAX_LENGTH} caracteres.`

const tooManyTasks = {
  error: `Tu hogar ya tiene ${MAX_TASKS_PER_HOUSEHOLD} pendientes contando los hechos: borra alguno para hacer sitio.`,
  code: 'too_many_tasks',
} as const satisfies ApiErrorBody

/** The tasks of the household of whoever calls: add, change, delete and «Deshacer». */
export function taskRoutes(deps: TaskDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>()

  app.post('/tasks', async (c) => {
    const body = await readBody(c, addTasksBodySchema)
    if (!body.ok) return body.response
    const user = sessionUser(c)
    const result = await deps.tasks.add(user.householdId, user.id, body.data.tasks)
    if (result === null) return c.json<ApiErrorBody>(notFound, 404)
    if (result === 'too_many_tasks') return c.json<ApiErrorBody>(tooManyTasks, 409)
    return c.json<AddTasksResponse>(result)
  })

  // An id that is not a uuid cannot be a task: 404 without asking Postgres.
  app.patch('/tasks/:id', async (c) => {
    const id = c.req.param('id')
    if (!isUuid(id)) return c.json<ApiErrorBody>(notFound, 404)
    const body = await readBody(c, taskPatchSchema)
    if (!body.ok) return body.response
    const user = sessionUser(c)
    const result = await deps.tasks.update(user.householdId, user.id, id, body.data)
    if (result === null) return c.json<ApiErrorBody>(notFound, 404)
    if (result === 'title_taken') return c.json<ApiErrorBody>(titleTaken, 409)
    // Only Claude adds to the notes (appendNotes); the API replaces them, within the schema.
    if (result === 'notes_too_long') {
      return c.json<ApiErrorBody>({ error: NOTES_TOO_LONG, code: 'bad_request' }, 400)
    }
    return c.json<TaskResponse>(result)
  })

  // Deleting what is no longer there is not an error: the device's queue
  // learns the revision it was left at.
  app.delete('/tasks/:id', async (c) => {
    const id = c.req.param('id')
    if (!isUuid(id)) return c.json<ApiErrorBody>(notFound, 404)
    const result = await deps.tasks.remove(sessionUser(c).householdId, id)
    if (result === null) return c.json<ApiErrorBody>(notFound, 404)
    return c.json<RevisionResponse>(result)
  })

  app.post('/tasks/:id/restore', async (c) => {
    const id = c.req.param('id')
    if (!isUuid(id)) return c.json<ApiErrorBody>(notFound, 404)
    const result = await deps.tasks.restore(sessionUser(c).householdId, id)
    if (result === null) return c.json<ApiErrorBody>(notFound, 404)
    if (result === 'title_taken') return c.json<ApiErrorBody>(titleTaken, 409)
    return c.json<TaskResponse>(result)
  })

  return app
}
