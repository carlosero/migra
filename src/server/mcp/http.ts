import {
  type AuthInfo,
  createMcpHandler,
  hostHeaderValidationResponse,
} from '@modelcontextprotocol/server'
import { type Context, Hono } from 'hono'
import type { ApiErrorBody } from '../../shared/api'
import type { SessionUser } from '../domain/accounts'
import type { Households } from '../domain/households'
import type { OAuthStore } from '../domain/oauth'
import type { Tasks } from '../domain/tasks'
import type { PersonalTokens } from '../domain/tokens'
import { describeError } from '../errors'
import { presentedCredential, resolveCredential } from './credentials'
import type { TokenBuckets } from './rateLimit'
import { createMcpServer } from './server'

export interface McpDeps {
  /** The public address (APP_URL): its host is the one /mcp answers, with localhost. */
  appUrl: string
  households: Households
  tasks: Tasks
  tokens: PersonalTokens
  oauth: OAuthStore
  limiter: TokenBuckets
  now: () => number
  /** Largest body read, in bytes. */
  maxBodyBytes: number
}

/** Where the account travels from the credential check to the tools. */
const ACCOUNT = 'migra.account'

function tooManyRequests(c: Context, retryAfterSeconds: number, error: string) {
  c.header('Retry-After', String(retryAfterSeconds))
  return c.json<ApiErrorBody>({ error, code: 'too_many_requests', retryAfterSeconds }, 429)
}

const TOO_LARGE = Symbol('too large')
const NOT_JSON = Symbol('not JSON')

/** The body as JSON, read as it arrives and no further than `max` bytes. */
async function readJson(
  request: Request,
  max: number,
): Promise<unknown | typeof TOO_LARGE | typeof NOT_JSON> {
  if (Number(request.headers.get('content-length')) > max) return TOO_LARGE
  if (!request.body) return NOT_JSON
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      return TOO_LARGE
    }
    chunks.push(value)
  }
  try {
    return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)))
  } catch {
    return NOT_JSON
  }
}

/** A JSON-RPC error about the request itself (it has no id to answer to). */
function protocolError(c: Context, code: number, message: string) {
  return c.json({ jsonrpc: '2.0', id: null, error: { code, message } }, 400)
}

/** What the SDK reports when it turns down a subscriptions/listen (see maxSubscriptions). */
function isRefusedListen(error: Error): boolean {
  return error.message.startsWith('subscriptions/listen refused')
}

function accountOf(authInfo: AuthInfo | undefined): SessionUser {
  const user = authInfo?.extra?.[ACCOUNT] as SessionUser | undefined
  if (!user) throw new Error('An MCP request reached the tools without an account')
  return user
}

/**
 * POST /mcp: Streamable HTTP without state. Each request checks the host, the
 * method, the credential, the limit of its account and its body (one message,
 * not a batch), and only then gets a server of its own with the tools of that
 * account's household.
 */
export function mcpRoutes(deps: McpDeps): Hono {
  const app = new Hono()
  // DNS rebinding: a page cannot reach this server through a name of its own.
  const allowedHosts = [...new Set([new URL(deps.appUrl).hostname, 'localhost'])]
  // Without this in the 401, Claude does not find the OAuth.
  const resourceMetadata = `${deps.appUrl}/.well-known/oauth-protected-resource`

  const handler = createMcpHandler(
    ({ authInfo }) =>
      createMcpServer(accountOf(authInfo), {
        households: deps.households,
        tasks: deps.tasks,
        now: deps.now,
      }),
    {
      // The route reads the body itself (see readJson); this bounds the rest.
      maxRequestBodySize: deps.maxBodyBytes,
      // Nothing is ever published here (the tools never change, and the
      // server says so in its capabilities), so a subscriptions/listen stream
      // would only stay open, idle: every one is turned down.
      maxSubscriptions: 0,
      onerror: (error) => {
        if (isRefusedListen(error)) return
        console.error('Error en el MCP:', describeError(error))
      },
    },
  )

  app.use('/mcp', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
  })

  app.all('/mcp', async (c) => {
    const rejected = hostHeaderValidationResponse(c.req.raw, allowedHosts)
    if (rejected) return rejected

    if (c.req.method !== 'POST') {
      c.header('Allow', 'POST')
      return c.json<ApiErrorBody>(
        { error: 'El MCP solo atiende POST.', code: 'method_not_allowed' },
        405,
      )
    }

    // No limit by IP for the refused ones: tokens of 256 bits cannot be
    // guessed, and a 429 there would keep an app whose access token expired
    // from learning that it has to renew it (it does on the 401 below).
    const credential = presentedCredential(c.req.raw.headers)
    const user: SessionUser | null = credential ? await resolveCredential(credential, deps) : null
    if (!user) {
      c.header(
        'WWW-Authenticate',
        credential
          ? `Bearer error="invalid_token", resource_metadata="${resourceMetadata}"`
          : `Bearer resource_metadata="${resourceMetadata}"`,
      )
      return c.json<ApiErrorBody>(
        {
          error:
            'Falta un token válido: crea uno en Ajustes › Tokens personales, o conecta Claude como conector.',
          code: 'unauthorized',
        },
        401,
      )
    }

    const decision = deps.limiter.take(user.id, deps.now())
    if (!decision.allowed) {
      return tooManyRequests(
        c,
        decision.retryAfterSeconds,
        'Demasiadas peticiones seguidas. Espera un momento.',
      )
    }

    const body = await readJson(c.req.raw, deps.maxBodyBytes)
    if (body === TOO_LARGE) {
      return c.json<ApiErrorBody>(
        { error: 'El contenido es demasiado grande.', code: 'too_large' },
        413,
      )
    }
    if (body === NOT_JSON) return protocolError(c, -32700, 'Parse error: se esperaba JSON.')
    // One message per request: a batch would run up to 100 calls for one
    // token of the limit (and the protocol dropped batches in 2025-06-18).
    if (Array.isArray(body)) {
      return protocolError(c, -32600, 'Invalid Request: un solo mensaje por petición, sin lotes.')
    }

    const authInfo: AuthInfo = {
      token: 'verified',
      clientId: user.id,
      scopes: ['mcp'],
      extra: { [ACCOUNT]: user },
    }
    return handler.fetch(c.req.raw, { authInfo, parsedBody: body })
  })

  return app
}
