/** Postgres error code for a UNIQUE violation. */
const UNIQUE_VIOLATION = '23505'

/** Whether a query failed on a UNIQUE constraint (that one, if named). */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  if (typeof error !== 'object' || error === null) return false
  const { code, constraint: name } = error as { code?: unknown; constraint?: unknown }
  return code === UNIQUE_VIOLATION && (constraint === undefined || name === constraint)
}

/**
 * A short description of an error for the logs. Node reports a refused
 * connection as an AggregateError with an empty message (one error per
 * address tried), so the inner errors are used then.
 */
export function describeError(error: unknown): string {
  if (error instanceof AggregateError && error.errors.length > 0) {
    return [...new Set(error.errors.map(describeError))].join('; ')
  }
  if (error instanceof Error) {
    const code = (error as NodeJS.ErrnoException).code
    return error.message || code || error.name
  }
  return String(error)
}
