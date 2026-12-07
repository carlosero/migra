import { Hono } from 'hono'
import type { ApiErrorBody, InviteInfo, JoinResponse } from '../../shared/api'
import type { Invites } from '../domain/invites'
import { type AuthLimiters, ipLimitKey } from '../limits'
import { type AppEnv, clientIp, requireSession, sessionUser, tooManyAttempts } from './auth'
import { HOUSEHOLD_FULL, INVALID_INVITE } from './request'

export interface InviteDeps {
  invites: Invites
  limiters: AuthLimiters
  now: () => number
}

const NOT_EMPTY = {
  error:
    'Tu hogar ya tiene pendientes o a otra persona: para unirte a otro, el tuyo tiene que estar vacío. No se ha tocado nada.',
  code: 'not_empty',
} as const satisfies ApiErrorBody

/**
 * Seeing an invitation (with or without a session) and joining its household.
 * Codes that open nothing count against the IP; the ones that do, never.
 */
export function inviteRoutes(deps: InviteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>()
  const limiter = deps.limiters.invitesByIp

  app.get('/invites/:code', async (c) => {
    const ip = ipLimitKey(clientIp(c))
    const attempt = limiter.start(ip, deps.now())
    if (!attempt.allowed) return tooManyAttempts(c, attempt)
    let invalid = false
    try {
      const view = await deps.invites.view(c.req.param('code'), c.get('user')?.id ?? null)
      if (!view) {
        invalid = true
        return c.json<ApiErrorBody>(INVALID_INVITE, 404)
      }
      return c.json<InviteInfo>(view)
    } finally {
      limiter.finish(ip, deps.now(), invalid)
    }
  })

  app.post('/invites/:code/join', requireSession(), async (c) => {
    const user = sessionUser(c)
    const ip = ipLimitKey(clientIp(c))
    const attempt = limiter.start(ip, deps.now())
    if (!attempt.allowed) return tooManyAttempts(c, attempt)
    let invalid = false
    try {
      const outcome = await deps.invites.join(c.req.param('code'), user.id)
      if (outcome === 'invalid_invite') {
        invalid = true
        return c.json<ApiErrorBody>(INVALID_INVITE, 404)
      }
      if (outcome === 'household_full') return c.json<ApiErrorBody>(HOUSEHOLD_FULL, 409)
      if (outcome === 'not_empty') return c.json<ApiErrorBody>(NOT_EMPTY, 409)
      return c.json<JoinResponse>({ householdId: outcome.householdId })
    } finally {
      limiter.finish(ip, deps.now(), invalid)
    }
  })

  return app
}
