import type {
  ApiErrorBody,
  ApiErrorCode,
  HouseholdResponse,
  InviteCodeResponse,
  InviteInfo,
  JoinResponse,
  LoginBody,
  RegisterBody,
  SessionInfo,
  UpdateMeResponse,
} from '../shared/api'
import type { HouseholdPatchInput, HouseholdSnapshot } from '../shared/household'
import type {
  AuthorizeDecisionBody,
  AuthorizeDecisionResponse,
  ConnectionsResponse,
  OAuthClientResponse,
} from '../shared/oauth'
import type {
  AddTasksResponse,
  NewTaskInput,
  RevisionResponse,
  TaskPatchInput,
  TaskResponse,
} from '../shared/task'
import type { CreatedTokenResponse, TokensResponse } from '../shared/tokens'

/** An API failure with a message that can be shown to the user as is. */
export class ApiError extends Error {
  readonly status: number
  readonly code: ApiErrorCode | 'network'
  readonly retryAfterSeconds: number | undefined
  readonly details: string[] | undefined

  constructor(status: number, body: ApiErrorBody | null, fallback: string) {
    super(body?.error ?? fallback)
    this.name = 'ApiError'
    this.status = status
    this.code = status === 0 ? 'network' : (body?.code ?? 'server_error')
    this.retryAfterSeconds = body?.retryAfterSeconds
    this.details = body?.details
  }
}

let unauthorizedHandler: (() => void) | null = null

/** Called when an API request answers 401: the session is gone. */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

function isErrorBody(value: unknown): value is ApiErrorBody {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { error?: unknown }).error === 'string'
  )
}

export interface RequestOptions {
  signal?: AbortSignal
  headers?: Record<string, string>
}

/**
 * An answer that takes longer than this is taken as lost, as with no
 * connection: with bad signal a request can hang for minutes, and the changes
 * of the household wait behind it. They are tried again later.
 */
export const REQUEST_TIMEOUT_MS = 20_000

/** The raw answer, for callers that need the status or headers (ETag, 304). */
export async function send(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  options: RequestOptions = {},
): Promise<Response> {
  const { signal } = options
  const controller = new AbortController()
  const stop = () => controller.abort(signal?.reason)
  if (signal?.aborted) stop()
  signal?.addEventListener('abort', stop)
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    return await fetch(`/api${path}`, {
      method,
      // Always JSON: the server rejects writes that are not (CSRF guard).
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...options.headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      signal: controller.signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ApiError(0, null, 'No hay conexión con el servidor.')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}

/** Turns a failed response into an ApiError (and reports a lost session). */
export async function failure(res: Response, path: string): Promise<ApiError> {
  const data: unknown = await res.json().catch(() => null)
  if (res.status === 401 && !path.startsWith('/auth/')) unauthorizedHandler?.()
  return new ApiError(
    res.status,
    isErrorBody(data) ? data : null,
    `El servidor respondió con un error (${res.status}).`,
  )
}

export async function request<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  options: RequestOptions = {},
): Promise<T> {
  const res = await send(method, path, body, options)
  if (!res.ok) throw await failure(res, path)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export const authApi = {
  session: () => request<SessionInfo>('GET', '/auth/session'),
  login: (body: LoginBody) => request<SessionInfo>('POST', '/auth/login', body),
  register: (body: RegisterBody) => request<SessionInfo>('POST', '/auth/register', body),
  logout: () => request<void>('POST', '/auth/logout'),
}

export const householdApi = {
  /** The household, or null when it has not changed since the copy with this ETag (304). */
  async get(tag?: string, options: RequestOptions = {}): Promise<HouseholdSnapshot | null> {
    const headers: Record<string, string> = tag ? { 'if-none-match': tag } : {}
    const res = await send('GET', '/household', undefined, { ...options, headers })
    if (res.status === 304) return null
    if (!res.ok) throw await failure(res, '/household')
    return (await res.json()) as HouseholdSnapshot
  },
  /** Name, time zone, date of the move or «Sobre la mudanza»: only what changes. */
  update: (patch: HouseholdPatchInput) => request<HouseholdResponse>('PATCH', '/household', patch),
  /** A new name for the account: how the household sees you. */
  updateMe: (name: string) => request<UpdateMeResponse>('PATCH', '/me', { name }),
  /** The code of the invitation link. */
  invite: () => request<InviteCodeResponse>('GET', '/household/invite'),
  /** «Cambiar el enlace»: the one before stops working. */
  changeInvite: () => request<InviteCodeResponse>('POST', '/household/invite'),
}

const invitePath = (code: string) => `/invites/${encodeURIComponent(code)}`

export const invitesApi = {
  /** Whose household it is, and what it would do with this session. */
  view: (code: string) => request<InviteInfo>('GET', invitePath(code)),
  join: (code: string) => request<JoinResponse>('POST', `${invitePath(code)}/join`),
}

export const tokensApi = {
  list: () => request<TokensResponse>('GET', '/tokens'),
  /** The answer carries the token itself: the only time it is seen. */
  create: (name: string) => request<CreatedTokenResponse>('POST', '/tokens', { name }),
  revoke: (id: string) => request<void>('DELETE', `/tokens/${encodeURIComponent(id)}`),
}

export const oauthApi = {
  /**
   * Who is asking, for which household and where the answer goes, for
   * «Conectar»: 404 when the client is unknown, 400 when the redirect_uri is
   * not one it registered.
   */
  client: (clientId: string, redirectUri: string) =>
    request<OAuthClientResponse>(
      'GET',
      `/oauth/client?${new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri })}`,
    ),
  /** «Permitir» or «Cancelar»: where the browser goes next. */
  authorize: (body: AuthorizeDecisionBody) =>
    request<AuthorizeDecisionResponse>('POST', '/oauth/authorize', body),
}

export const connectionsApi = {
  list: () => request<ConnectionsResponse>('GET', '/connections'),
  disconnect: (clientId: string) =>
    request<void>('DELETE', `/connections/${encodeURIComponent(clientId)}`),
}

const taskPath = (id: string) => `/tasks/${encodeURIComponent(id)}`

export const tasksApi = {
  add: (tasks: NewTaskInput[]) => request<AddTasksResponse>('POST', '/tasks', { tasks }),
  patch: (id: string, patch: TaskPatchInput) => request<TaskResponse>('PATCH', taskPath(id), patch),
  remove: (id: string) => request<RevisionResponse>('DELETE', taskPath(id)),
  restore: (id: string) => request<TaskResponse>('POST', `${taskPath(id)}/restore`),
}
