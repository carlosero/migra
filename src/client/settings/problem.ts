import { ApiError } from '../api'

/** Why it did not happen: no signal, what the server said, or something else. */
export function problem(error: unknown, offline: string, fallback: string): string {
  if (error instanceof ApiError) return error.code === 'network' ? offline : error.message
  return fallback
}
