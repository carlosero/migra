import { getConnInfo } from '@hono/node-server/conninfo'
import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { checkEmail, checkName, checkNewPassword } from '../../shared/account'
import type { ApiErrorBody, SessionInfo } from '../../shared/api'
import { canonicalTimeZone } from '../../shared/household'
import {
  hashPassword,
  isWellFormedSessionToken,
  SESSION_COOKIE,
  SESSION_RENEW_AFTER_MS,
  SESSION_TTL_MS,
  verifyPassword,
} from '../auth'
import type { Accounts, SessionUser } from '../domain/accounts'
import { type AuthLimiters, ipLimitKey, type LimitDecision } from '../limits'
import { HOUSEHOLD_FULL, INVALID_INVITE } from './request'

/** What the session middleware leaves for the routes. */
export interface AppEnv {
  Variables: {
    /** The account of the request's session, or null without one. */
    user: SessionUser | null
    /** That session's hash (what the database keys it by), or null. */
    sessionHash: string | null
  }
}

export interface AuthDeps {
  accounts: Accounts
  limiters: AuthLimiters
  signupOpen: boolean
  secureCookies: boolean
  bcryptCost: number
  now: () => number
}

/** Cloudflare's view of the visitor first; the socket address otherwise. */
export function clientIp(c: Context): string {
  const fromCloudflare = c.req.header('cf-connecting-ip')?.trim()
  if (fromCloudflare) return fromCloudflare
  try {
    return getConnInfo(c).remote.address ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * Over https (production) the cookie is `__Host-migra_session`: only this exact
 * host can set it, so another site of the same domain cannot plant a session.
 */
function cookiePrefix(secure: boolean): 'host' | undefined {
  return secure ? 'host' : undefined
}

function cookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    path: '/',
    prefix: cookiePrefix(secure),
  } as const
}

function readSessionCookie(c: Context, deps: AuthDeps): string | undefined {
  return getCookie(c, SESSION_COOKIE, cookiePrefix(deps.secureCookies))
}

function setSessionCookie(c: Context, deps: AuthDeps, token: string, expiresAt: number): void {
  setCookie(c, SESSION_COOKIE, token, {
    ...cookieOptions(deps.secureCookies),
    maxAge: Math.max(0, Math.floor((expiresAt - deps.now()) / 1000)),
  })
}

/**
 * Reads the session cookie (if any) and leaves its account in `c.var.user`. A
 * session used more than a day after its last renewal gets 30 more days.
 */
export function loadSession(deps: AuthDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('user', null)
    c.set('sessionHash', null)
    const token = readSessionCookie(c, deps)
    if (isWellFormedSessionToken(token)) {
      const session = await deps.accounts.findSession(token)
      if (session) {
        c.set('user', session.user)
        c.set('sessionHash', session.tokenHash)
        if (session.expiresAt - deps.now() < SESSION_TTL_MS - SESSION_RENEW_AFTER_MS) {
          const expiresAt = await deps.accounts.renewSession(session.tokenHash)
          setSessionCookie(c, deps, token, expiresAt)
        }
      }
    }
    return next()
  }
}

export function requireSession(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!c.get('user')) {
      return c.json<ApiErrorBody>(
        { error: 'Necesitas entrar de nuevo.', code: 'unauthorized' },
        401,
      )
    }
    return next()
  }
}

/** The account of a route behind requireSession(). */
export function sessionUser(c: Context<AppEnv>): SessionUser {
  const user = c.get('user')
  if (!user) throw new Error('sessionUser() used on a route without requireSession()')
  return user
}

export function tooManyAttempts(c: Context, decision: Extract<LimitDecision, { allowed: false }>) {
  c.header('Retry-After', String(decision.retryAfterSeconds))
  return c.json<ApiErrorBody>(
    {
      error: 'Demasiados intentos. Espera unos minutos y vuelve a probar.',
      code: 'too_many_attempts',
      retryAfterSeconds: decision.retryAfterSeconds,
    },
    429,
  )
}

/** The fields of a JSON object body; nothing when the body is not one. */
async function readFields(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null)
  return body && typeof body === 'object' && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {}
}

export function sessionInfo(user: SessionUser | null, signupOpen: boolean): SessionInfo {
  return {
    authenticated: user !== null,
    user: user
      ? { id: user.id, email: user.email, name: user.name, householdId: user.householdId }
      : null,
    signupOpen,
  }
}

export function authRoutes(deps: AuthDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>()

  async function startSession(c: Context, user: SessionUser): Promise<SessionInfo> {
    // The session this browser had (another account, or one «Salir» could not
    // close without a network) is replaced: it is closed, not left open.
    const previous = readSessionCookie(c, deps)
    if (isWellFormedSessionToken(previous)) await deps.accounts.deleteSession(previous)
    const token = await deps.accounts.createSession(user.id)
    setSessionCookie(c, deps, token, deps.now() + SESSION_TTL_MS)
    return sessionInfo(user, deps.signupOpen)
  }

  app.get('/session', (c) => c.json<SessionInfo>(sessionInfo(c.get('user'), deps.signupOpen)))

  app.post('/register', async (c) => {
    const body = await readFields(c)
    // With an invitation the account joins that household, also with signup closed.
    const invite = body.invite === undefined || body.invite === null ? null : body.invite
    if (!deps.signupOpen && invite === null) {
      return c.json<ApiErrorBody>(
        { error: 'Ahora mismo no se pueden crear cuentas nuevas.', code: 'signup_closed' },
        403,
      )
    }
    const ip = ipLimitKey(clientIp(c))
    const blocked = deps.limiters.signupByIp.check(ip, deps.now())
    if (!blocked.allowed) return tooManyAttempts(c, blocked)
    if (invite !== null) {
      const guessing = deps.limiters.invitesByIp.check(ip, deps.now())
      if (!guessing.allowed) return tooManyAttempts(c, guessing)
    }

    const name = checkName(body.name)
    const email = checkEmail(body.email)
    const password = checkNewPassword(body.password)
    if (!name.ok || !email.ok || !password.ok) {
      const details = [name, email, password].flatMap((check) => (check.ok ? [] : [check.error]))
      return c.json<ApiErrorBody>(
        { error: details[0] ?? 'Revisa los datos.', code: 'bad_request', details },
        400,
      )
    }

    // Every attempt counts, an email already taken too (hashing is the
    // expensive part), and it counts from now: no await before taking it.
    const attempt = deps.limiters.signupByIp.start(ip, deps.now())
    if (!attempt.allowed) return tooManyAttempts(c, attempt)
    const withInvite = invite === null ? null : deps.limiters.invitesByIp.start(ip, deps.now())
    if (withInvite && !withInvite.allowed) {
      // Nothing was tried: it does not count as a sign-up.
      deps.limiters.signupByIp.finish(ip, deps.now(), false)
      return tooManyAttempts(c, withInvite)
    }
    let invalidInvite = false
    try {
      const passwordHash = await hashPassword(password.value, deps.bcryptCost)
      const account = { name: name.value, email: email.value, passwordHash }
      const timezone = canonicalTimeZone(body.timezone) ?? 'UTC'
      const user =
        invite === null
          ? await deps.accounts.createWithHousehold(account, timezone)
          : await deps.accounts.createWithInvite(account, typeof invite === 'string' ? invite : '')
      if (user === 'invalid_invite') {
        invalidInvite = true
        return c.json<ApiErrorBody>(INVALID_INVITE, 404)
      }
      if (user === 'household_full') return c.json<ApiErrorBody>(HOUSEHOLD_FULL, 409)
      if (user === 'email_taken') {
        return c.json<ApiErrorBody>(
          {
            error: 'Ya hay una cuenta con ese correo. Si es tuya, entra con tu contraseña.',
            code: 'email_taken',
          },
          409,
        )
      }
      return c.json<SessionInfo>(await startSession(c, user), 201)
    } finally {
      deps.limiters.signupByIp.finish(ip, deps.now(), true)
      if (withInvite) deps.limiters.invitesByIp.finish(ip, deps.now(), invalidInvite)
    }
  })

  app.post('/login', async (c) => {
    const ip = ipLimitKey(clientIp(c))
    const blocked = deps.limiters.loginByIp.check(ip, deps.now())
    if (!blocked.allowed) return tooManyAttempts(c, blocked)

    const body = await readFields(c)
    if (
      typeof body.email !== 'string' ||
      typeof body.password !== 'string' ||
      body.email.trim().length === 0 ||
      body.password.length === 0 ||
      body.password.length > 1024
    ) {
      return c.json<ApiErrorBody>(
        { error: 'Escribe tu correo y tu contraseña.', code: 'bad_request' },
        400,
      )
    }

    // A malformed email cannot belong to anyone: it fails like a wrong one
    // (and, belonging to no one, it has no account to block).
    const email = checkEmail(body.email)
    const accountKey = email.ok ? email.value : null

    // The attempt counts from now, on the IP and on the account: attempts
    // sent at the same time cannot all pass before any of them has failed.
    const byIp = deps.limiters.loginByIp.start(ip, deps.now())
    if (!byIp.allowed) return tooManyAttempts(c, byIp)
    const byAccount = accountKey
      ? deps.limiters.loginByAccount.start(accountKey, deps.now())
      : ({ allowed: true } as const)
    if (!byAccount.allowed) {
      deps.limiters.loginByIp.finish(ip, deps.now(), false)
      return tooManyAttempts(c, byAccount)
    }

    let outcome: 'ok' | 'wrong' | 'error' = 'error'
    try {
      const user = email.ok ? await deps.accounts.findUserByEmail(email.value) : null
      const valid = await verifyPassword(body.password, user?.passwordHash ?? null, deps.bcryptCost)
      if (!user || !valid) {
        outcome = 'wrong'
        return c.json<ApiErrorBody>(
          { error: 'El correo o la contraseña no son correctos.', code: 'wrong_credentials' },
          401,
        )
      }
      outcome = 'ok'
      await deps.accounts.recordLogin(user.id)
      return c.json<SessionInfo>(await startSession(c, user))
    } finally {
      // Only failures count. Getting in clears the account's failures, never
      // the IP's: logging in to one's own account does not reset a guess.
      const failed = outcome === 'wrong'
      deps.limiters.loginByIp.finish(ip, deps.now(), failed)
      if (accountKey) {
        deps.limiters.loginByAccount.finish(accountKey, deps.now(), failed)
        if (outcome === 'ok') deps.limiters.loginByAccount.clear(accountKey)
      }
    }
  })

  // «Salir» always works: without a session there is nothing to close.
  app.post('/logout', async (c) => {
    const token = readSessionCookie(c, deps)
    if (token) await deps.accounts.deleteSession(token)
    deleteCookie(c, SESSION_COOKIE, cookieOptions(deps.secureCookies))
    return c.body(null, 204)
  })

  return app
}
