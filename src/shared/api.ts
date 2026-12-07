// Shapes exchanged between the client and the server over /api.

export interface ApiErrorBody {
  /** Human-readable message in Spanish, safe to show as is. */
  error: string
  code: ApiErrorCode
  retryAfterSeconds?: number
  details?: string[]
}

export type ApiErrorCode = 'not_found' | 'server_error'

export interface HealthInfo {
  ok: boolean
  version: string
}
