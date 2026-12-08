import { Hono } from 'hono'
import { checkName } from '../../shared/account'
import type {
  ApiErrorBody,
  HouseholdResponse,
  InviteCodeResponse,
  UpdateMeResponse,
} from '../../shared/api'
import { type HouseholdSnapshot, householdPatchSchema, householdTag } from '../../shared/household'
import type { Accounts } from '../domain/accounts'
import type { Households } from '../domain/households'
import { type AppEnv, sessionInfo, sessionUser } from './auth'
import { readBody } from './request'

export interface HouseholdDeps {
  accounts: Accounts
  households: Households
}

const notFound = { error: 'No encontrado.', code: 'not_found' } as const satisfies ApiErrorBody

/** The household of whoever calls: what it has, and how its members are called. */
export function householdRoutes(deps: HouseholdDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>()

  // The whole snapshot, or 304 when the device already has this revision.
  app.get('/household', async (c) => {
    const { householdId } = sessionUser(c)
    const revision = await deps.households.revision(householdId)
    if (revision === null) return c.json<ApiErrorBody>(notFound, 404)
    if (c.req.header('if-none-match') === householdTag(householdId, revision)) {
      c.header('ETag', householdTag(householdId, revision))
      return c.body(null, 304)
    }
    const snapshot = await deps.households.snapshot(householdId)
    if (!snapshot) return c.json<ApiErrorBody>(notFound, 404)
    c.header('ETag', householdTag(householdId, snapshot.revision))
    return c.json<HouseholdSnapshot>(snapshot)
  })

  // Name, time zone, date of the move or «Sobre la mudanza»: any member.
  app.patch('/household', async (c) => {
    const body = await readBody(c, householdPatchSchema)
    if (!body.ok) return body.response
    const result = await deps.households.update(sessionUser(c).householdId, body.data)
    if (!result) return c.json<ApiErrorBody>(notFound, 404)
    // Only Claude adds to the context (appendContext); the API replaces it, within the schema.
    if (result === 'context_too_long') {
      return c.json<ApiErrorBody>(
        { error: '«Sobre la mudanza» no cabe: como mucho 4000 caracteres.', code: 'bad_request' },
        400,
      )
    }
    return c.json<HouseholdResponse>(result)
  })

  // The link to invite someone: /unirse/<code>. Anyone in the household sees it.
  app.get('/household/invite', async (c) => {
    const code = await deps.households.inviteCode(sessionUser(c).householdId)
    if (code === null) return c.json<ApiErrorBody>(notFound, 404)
    return c.json<InviteCodeResponse>({ code })
  })

  // «Cambiar el enlace»: the one before stops working.
  app.post('/household/invite', async (c) => {
    const code = await deps.households.changeInviteCode(sessionUser(c).householdId)
    if (code === null) return c.json<ApiErrorBody>(notFound, 404)
    return c.json<InviteCodeResponse>({ code })
  })

  app.patch('/me', async (c) => {
    const user = sessionUser(c)
    const body: unknown = await c.req.json().catch(() => null)
    const name = checkName(
      body && typeof body === 'object' ? (body as { name?: unknown }).name : '',
    )
    if (!name.ok) {
      return c.json<ApiErrorBody>(
        { error: name.error, code: 'bad_request', details: [name.error] },
        400,
      )
    }
    const result = await deps.accounts.rename(user.id, name.value)
    if (!result) return c.json<ApiErrorBody>(notFound, 404)
    const info = sessionInfo(result.user, false).user
    if (!info) throw new Error('No user after renaming')
    return c.json<UpdateMeResponse>({ revision: result.revision, user: info })
  })

  return app
}
