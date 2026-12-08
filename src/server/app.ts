import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { routePath } from 'hono/route'
import type { ApiErrorBody, HealthInfo } from '../shared/api'
import { APP_VERSION } from '../shared/version'
import { BCRYPT_COST } from './auth'
import type { ServerConfig } from './config'
import { Accounts } from './domain/accounts'
import { Households } from './domain/households'
import { Invites } from './domain/invites'
import { OAuthStore } from './domain/oauth'
import { Tasks } from './domain/tasks'
import { PersonalTokens } from './domain/tokens'
import { describeError } from './errors'
import { httpsOnly } from './https'
import { type AuthLimiters, defaultAuthLimiters } from './limits'
import { mcpRoutes } from './mcp/http'
import { MCP_RATE_LIMIT, TokenBuckets } from './mcp/rateLimit'
import { type AppEnv, type AuthDeps, authRoutes, loadSession, requireSession } from './routes/auth'
import { connectionRoutes } from './routes/connections'
import { householdRoutes } from './routes/household'
import { inviteRoutes } from './routes/invites'
import {
  OAUTH_DECISION_LIMIT,
  OAUTH_REFRESH_LIMIT,
  type OAuthDeps,
  oauthApiRoutes,
  oauthRoutes,
} from './routes/oauth'
import { taskRoutes } from './routes/tasks'
import { tokenRoutes } from './routes/tokens'
import { csrfGuard, ROBOTS_TXT, securityHeaders } from './security'
import { ping, type Sql } from './sql'
import { mountClient } from './static'

export interface AppDeps {
  config: ServerConfig
  sql: Sql
  limiters?: AuthLimiters
  now?: () => number
  /** bcrypt cost; the tests lower it to stay fast. */
  bcryptCost?: number
  /** The limit of /mcp per account. */
  mcpLimiter?: TokenBuckets
}

export const MAX_BODY_BYTES = 256 * 1024

export function createApp(deps: AppDeps): Hono<AppEnv> {
  const { config, sql } = deps
  const now = deps.now ?? Date.now
  const accounts = new Accounts(sql, now)
  const households = new Households(sql)
  const tasks = new Tasks(sql, now)
  const invites = new Invites(sql, now)
  const tokens = new PersonalTokens(sql, now)
  const oauth = new OAuthStore(sql, now)
  const authDeps: AuthDeps = {
    accounts,
    limiters: deps.limiters ?? defaultAuthLimiters(),
    signupOpen: config.signupOpen,
    secureCookies: config.production,
    bcryptCost: deps.bcryptCost ?? BCRYPT_COST,
    now,
  }
  const oauthDeps: OAuthDeps = {
    oauth,
    households,
    appUrl: config.appUrl,
    registerByIp: authDeps.limiters.oauthRegisterByIp,
    registerAll: authDeps.limiters.oauthRegisterAll,
    decisions: new TokenBuckets(OAUTH_DECISION_LIMIT),
    refreshes: new TokenBuckets(OAUTH_REFRESH_LIMIT),
    now,
  }

  const app = new Hono<AppEnv>()

  app.onError((err, c) => {
    // The route as registered («/api/invites/:code»): an invitation code never reaches the logs.
    console.error('Error inesperado al atender', c.req.method, routePath(c), describeError(err))
    return c.json<ApiErrorBody>(
      { error: 'Algo salió mal en el servidor.', code: 'server_error' },
      500,
    )
  })

  app.use('*', httpsOnly())
  app.use('*', securityHeaders())

  app.use('/api/*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
  })
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) =>
        c.json<ApiErrorBody>(
          { error: 'El contenido es demasiado grande.', code: 'too_large' },
          413,
        ),
    }),
  )
  app.use('/api/*', csrfGuard())
  app.use(
    '/oauth/*',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) =>
        c.json(
          { error: 'invalid_request', error_description: 'El contenido es demasiado grande.' },
          413,
        ),
    }),
  )

  app.get('/robots.txt', (c) => c.text(ROBOTS_TXT))

  // Healthy only when Postgres answers: during a deployment that cannot reach
  // the database, Coolify keeps the previous container.
  let databaseUp = true
  app.get('/api/health', async (c) => {
    const ok = await ping(sql).then(
      () => true,
      (error: unknown) => {
        if (databaseUp) console.error('La base de datos no responde:', describeError(error))
        return false
      },
    )
    if (ok && !databaseUp) console.log('La base de datos vuelve a responder.')
    databaseUp = ok
    return c.json<HealthInfo>({ ok, version: APP_VERSION }, ok ? 200 : 503)
  })

  // From here on, the session cookie (if any) is read once per request.
  app.use('/api/*', loadSession(authDeps))
  app.route('/api/auth', authRoutes(authDeps))
  // Seeing an invitation needs no session (joining does).
  app.route('/api', inviteRoutes({ invites, limiters: authDeps.limiters, now }))

  // Everything else under /api needs a session.
  app.use('/api/*', requireSession())
  app.route('/api', householdRoutes({ accounts, households }))
  app.route('/api', taskRoutes({ tasks }))
  app.route('/api', tokenRoutes(tokens))
  app.route('/api', connectionRoutes(oauth))
  app.route('/api', oauthApiRoutes(oauthDeps))

  app.all('/api/*', (c) =>
    c.json<ApiErrorBody>({ error: 'No encontrado.', code: 'not_found' }, 404),
  )

  // The MCP for Claude: credentials in a header, never the session cookie.
  app.route(
    '/',
    mcpRoutes({
      appUrl: config.appUrl,
      households,
      tasks,
      tokens,
      oauth,
      limiter: deps.mcpLimiter ?? new TokenBuckets(MCP_RATE_LIMIT),
      now,
      maxBodyBytes: MAX_BODY_BYTES,
    }),
  )

  // OAuth 2.1 for connecting Claude: discovery, registration, authorize, token.
  app.route('/', oauthRoutes(oauthDeps))

  if (config.clientDir) mountClient(app, config.clientDir)

  return app
}
