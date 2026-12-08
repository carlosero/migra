import { type Context, Hono } from 'hono'
import { cors } from 'hono/cors'
import type { ApiErrorBody } from '../../shared/api'
import {
  type AuthorizeDecisionResponse,
  OAUTH_SCOPE,
  type OAuthClientResponse,
  UNNAMED_CLIENT,
} from '../../shared/oauth'
import { z } from '../../shared/zod'
import type { Households } from '../domain/households'
import type { OAuthStore } from '../domain/oauth'
import { ipLimitKey, type RateLimiter } from '../limits'
import type { BucketRule, TokenBuckets } from '../mcp/rateLimit'
import {
  type AuthorizeValidation,
  clientRedirect,
  errorPage,
  validateAuthorizeRequest,
} from '../oauth/authorize'
import { GRANT_TYPES, validateRegistration } from '../oauth/clients'
import { answerTokenRequest } from '../oauth/grants'
import { metadataRoutes } from '../oauth/metadata'
import { type AppEnv, clientIp, sessionUser } from './auth'
import { readBody } from './request'

export interface OAuthDeps {
  oauth: OAuthStore
  /** For the name of the household on «Conectar». */
  households: Households
  /** The issuer (APP_URL). */
  appUrl: string
  /** Registrations from one IP (an IPv6 by its /64). */
  registerByIp: RateLimiter
  /** Registrations from anywhere. */
  registerAll: RateLimiter
  /** «Permitir» and «Cancelar», per account (see OAUTH_DECISION_LIMIT). */
  decisions: TokenBuckets
  /** Refreshes, per grant: an app and an account (see OAUTH_REFRESH_LIMIT). */
  refreshes: TokenBuckets
  now: () => number
}

/** «Permitir» or «Cancelar» of one account: 10 in a row, then one every 6 seconds. */
export const OAUTH_DECISION_LIMIT: BucketRule = { capacity: 10, refillPerSecond: 1 / 6 }

/** Refreshes of one grant: 5 in a row, then one a minute (an app needs one an hour). */
export const OAUTH_REFRESH_LIMIT: BucketRule = { capacity: 5, refillPerSecond: 1 / 60 }

/** The key of the limit on registrations from anywhere. */
const ANYWHERE = '*'

/** No proxy or browser keeps a credential (RFC 6749 §5.1). */
function noStore(c: Context): void {
  c.header('Cache-Control', 'no-store')
  c.header('Pragma', 'no-cache')
}

/**
 * What the OAuth clients call, outside /api: discovery, registration,
 * authorization and tokens. No cookies here (PKCE and client credentials
 * instead), so the CSRF guard of /api does not apply and CORS is open for the
 * clients that live in a browser.
 */
export function oauthRoutes(deps: OAuthDeps): Hono {
  const app = new Hono()

  app.route('/', metadataRoutes(deps.appUrl))

  app.use(
    '/oauth/register',
    cors({
      origin: '*',
      allowMethods: ['POST', 'OPTIONS'],
      allowHeaders: ['content-type'],
      maxAge: 86400,
    }),
  )
  app.use(
    '/oauth/token',
    cors({
      origin: '*',
      allowMethods: ['POST', 'OPTIONS'],
      allowHeaders: ['content-type', 'authorization'],
      maxAge: 86400,
    }),
  )

  app.post('/oauth/register', async (c) => {
    noStore(c)
    const tooMany = (retryAfterSeconds: number, description: string) => {
      c.header('Retry-After', String(retryAfterSeconds))
      return c.json({ error: 'too_many_requests', error_description: description }, 429)
    }
    // Both slots are taken before any await, so registrations sent at once
    // cannot all pass; every client created counts.
    const now = deps.now()
    const ip = ipLimitKey(clientIp(c))
    const byIp = deps.registerByIp.start(ip, now)
    if (!byIp.allowed) {
      return tooMany(
        byIp.retryAfterSeconds,
        'Demasiados registros desde esta dirección. Espera un rato.',
      )
    }
    const anywhere = deps.registerAll.start(ANYWHERE, now)
    if (!anywhere.allowed) {
      deps.registerByIp.finish(ip, now, false)
      return tooMany(
        anywhere.retryAfterSeconds,
        'Demasiados registros ahora mismo. Espera un rato.',
      )
    }
    let created = false
    try {
      const body: unknown = await c.req.json().catch(() => undefined)
      const checked = validateRegistration(body)
      if (!checked.ok) return c.json(checked.error, 400)

      const client = await deps.oauth.registerClient(checked.client)
      created = true
      return c.json(
        {
          client_id: client.clientId,
          client_id_issued_at: Math.floor(Date.parse(client.createdAt) / 1000),
          ...(client.clientSecret === null
            ? {}
            : { client_secret: client.clientSecret, client_secret_expires_at: 0 }),
          ...(client.clientName === null ? {} : { client_name: client.clientName }),
          redirect_uris: client.redirectUris,
          grant_types: [...GRANT_TYPES],
          response_types: ['code'],
          token_endpoint_auth_method: client.authMethod,
          scope: OAUTH_SCOPE,
        },
        201,
      )
    } finally {
      deps.registerByIp.finish(ip, deps.now(), created)
      deps.registerAll.finish(ANYWHERE, deps.now(), created)
    }
  })

  app.get('/oauth/authorize', async (c) => {
    noStore(c)
    const url = new URL(c.req.url)
    const result = await validateAuthorizeRequest(url.searchParams, deps)
    if (result.kind === 'page') return c.html(errorPage(result.message), 400)
    // Registration is open, so a registered redirect_uri may be anyone's: a
    // link alone never sends the browser there, or this would be an open
    // redirector. Only a decision on /conectar, which shows the host, does.
    if (result.kind === 'redirect') return c.html(errorPage(result.description), 400)
    // The screen of «Permitir» takes the same query and sends it back.
    return c.redirect(`/conectar${url.search}`, 302)
  })

  app.post('/oauth/token', async (c) => {
    noStore(c)
    const answer = await answerTokenRequest({
      contentType: c.req.header('content-type'),
      authorization: c.req.header('authorization'),
      body: await c.req.text(),
      oauth: deps.oauth,
      appUrl: deps.appUrl,
      refreshes: deps.refreshes,
      now: deps.now,
    })
    if (answer.status === 401 && answer.basic) {
      c.header('WWW-Authenticate', 'Basic realm="migra"')
    }
    if (answer.status === 429) c.header('Retry-After', String(answer.retryAfterSeconds))
    return c.json(answer.body, answer.status)
  })

  return app
}

function errorRedirect(
  result: Extract<AuthorizeValidation, { kind: 'redirect' }>,
  issuer: string,
): string {
  return clientRedirect(
    result.redirectUri,
    { error: result.error, error_description: result.description },
    result.state,
    issuer,
  )
}

const MAX_QUERY_LENGTH = 8 * 1024

const decisionSchema = z.object({
  approve: z.boolean('Falta la decisión: permitir o cancelar.'),
  query: z
    .string('Falta la petición de la app.')
    .max(MAX_QUERY_LENGTH, 'La petición de la app es demasiado larga.'),
})

/** What /conectar asks, under /api: it needs the session (and the CSRF guard). */
export function oauthApiRoutes(deps: OAuthDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>()

  // Who asks and where the code goes. Registration is open, so anyone can
  // call their client «Claude»: the screen shows the host as well.
  app.get('/oauth/client', async (c) => {
    const clientId = c.req.query('client_id')
    const client = clientId ? await deps.oauth.findClient(clientId) : null
    if (!client) {
      return c.json<ApiErrorBody>(
        { error: 'Esta app no está registrada en Migra.', code: 'not_found' },
        404,
      )
    }
    const redirectUri = c.req.query('redirect_uri')
    if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
      return c.json<ApiErrorBody>(
        {
          error:
            'La dirección de vuelta (redirect_uri) no es ninguna de las que registró esta app.',
          code: 'bad_request',
        },
        400,
      )
    }
    const householdName = await deps.households.name(sessionUser(c).householdId)
    if (householdName === null) {
      return c.json<ApiErrorBody>({ error: 'Tu hogar ya no existe.', code: 'not_found' }, 404)
    }
    return c.json<OAuthClientResponse>({
      clientName: client.clientName ?? UNNAMED_CLIENT,
      householdName,
      redirectHost: new URL(redirectUri).host,
    })
  })

  // «Permitir» or «Cancelar». Everything is checked again: the query came
  // through the browser.
  app.post('/oauth/authorize', async (c) => {
    const user = sessionUser(c)
    const allowed = deps.decisions.take(user.id, deps.now())
    if (!allowed.allowed) {
      c.header('Retry-After', String(allowed.retryAfterSeconds))
      return c.json<ApiErrorBody>(
        {
          error: 'Demasiados intentos seguidos. Espera un momento y vuelve a probar.',
          code: 'too_many_requests',
        },
        429,
      )
    }
    const body = await readBody(c, decisionSchema)
    if (!body.ok) return body.response
    const query = body.data.query.startsWith('?') ? body.data.query.slice(1) : body.data.query
    const result = await validateAuthorizeRequest(new URLSearchParams(query), deps)
    if (result.kind === 'page') {
      return c.json<ApiErrorBody>({ error: result.message, code: 'bad_request' }, 400)
    }
    if (result.kind === 'redirect') {
      return c.json<AuthorizeDecisionResponse>({ redirectTo: errorRedirect(result, deps.appUrl) })
    }
    const { request } = result
    if (!body.data.approve) {
      return c.json<AuthorizeDecisionResponse>({
        redirectTo: clientRedirect(
          request.redirectUri,
          { error: 'access_denied', error_description: 'La persona no dio acceso.' },
          request.state,
          deps.appUrl,
        ),
      })
    }
    const sessionHash = c.get('sessionHash')
    const code =
      sessionHash === null
        ? null
        : await deps.oauth.issueCode({
            clientId: request.client.clientId,
            userId: user.id,
            sessionHash,
            redirectUri: request.redirectUri,
            codeChallenge: request.codeChallenge,
            resource: request.resource,
          })
    // The session ended meanwhile (the password changed): no code from it.
    if (code === null) {
      return c.json<ApiErrorBody>(
        { error: 'Necesitas entrar de nuevo.', code: 'unauthorized' },
        401,
      )
    }
    return c.json<AuthorizeDecisionResponse>({
      redirectTo: clientRedirect(request.redirectUri, { code }, request.state, deps.appUrl),
    })
  })

  return app
}
