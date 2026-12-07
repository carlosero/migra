import { Hono } from 'hono'
import { checkName } from '../../shared/account'
import type { ApiErrorBody, UpdateMeResponse } from '../../shared/api'
import { type HouseholdSnapshot, householdTag } from '../../shared/household'
import type { Accounts } from '../domain/accounts'
import type { Households } from '../domain/households'
import { type AppEnv, sessionInfo, sessionUser } from './auth'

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
