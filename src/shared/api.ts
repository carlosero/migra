// Shapes exchanged between the client and the server over /api.
import type { Household } from './household'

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

/** GET and POST /api/household/invite: the link is /unirse/<code>. */
export interface InviteCodeResponse {
  code: string
}

/**
 * What an invitation would do with whoever opens it: `anonymous` (no session),
 * `can_join` (your household is empty), `member` (you are in it already),
 * `not_empty` (yours has tasks or someone else) or `full` (it has 8 people).
 */
export type InviteStatus = 'anonymous' | 'can_join' | 'member' | 'not_empty' | 'full'

/** GET /api/invites/:code */
export interface InviteInfo {
  householdName: string
  /** Who arrived first: «Ana y 1 persona más». */
  firstMember: string
  memberCount: number
  status: InviteStatus
}

/** POST /api/invites/:code/join */
export interface JoinResponse {
  householdId: string
}

/** PATCH /api/household: the household as it is now. */
export interface HouseholdResponse {
  revision: number
  household: Household
}

/** PATCH /api/me */
export interface UpdateMeBody {
  name: string
}

export interface UpdateMeResponse {
  revision: number
  user: SessionUserInfo
}
