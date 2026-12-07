// Shapes exchanged between the client and the server over /api.

export interface ApiErrorBody {
  /** Human-readable message in Spanish, safe to show as is. */
  error: string
  code: ApiErrorCode
  retryAfterSeconds?: number
  details?: string[]
}

export type ApiErrorCode =
  | 'bad_request'
  | 'csrf'
  | 'email_taken'
  | 'household_full'
  | 'invalid_invite'
  | 'method_not_allowed'
  | 'not_empty'
  | 'not_found'
  | 'server_error'
  | 'signup_closed'
  | 'title_taken'
  | 'too_large'
  | 'too_many_attempts'
  | 'too_many_requests'
  | 'too_many_tasks'
  | 'too_many_tokens'
  | 'unauthorized'
  | 'wrong_credentials'

export interface HealthInfo {
  /** false (with status 503) when the database does not answer. */
  ok: boolean
  version: string
}

export interface SessionUserInfo {
  /** The account's own id: this device keeps its copy of the household under it. */
  id: string
  email: string
  /** How the household sees this person. */
  name: string
  householdId: string
}

export interface SessionInfo {
  authenticated: boolean
  /** The account of the session, or null without one. */
  user: SessionUserInfo | null
  /** Whether «Crear cuenta» without an invitation is available (MIGRA_SIGNUP is not «closed»). */
  signupOpen: boolean
}

/** POST /api/auth/login */
export interface LoginBody {
  email: string
  password: string
}

/** POST /api/auth/register */
export interface RegisterBody {
  name: string
  email: string
  password: string
  /** The browser's IANA time zone, for a new household (UTC if it is not valid). */
  timezone?: string
  /** The code of an invitation: the account joins that household. */
  invite?: string
}

/** PATCH /api/me */
export interface UpdateMeBody {
  name: string
}

export interface UpdateMeResponse {
  revision: number
  user: SessionUserInfo
}
