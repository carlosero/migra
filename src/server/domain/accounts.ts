import type { Sql } from '../sql'

/** Accounts and their sessions. */
export class Accounts {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = Date.now,
  ) {}

  private timestamp(offsetMs = 0): string {
    return new Date(this.now() + offsetMs).toISOString()
  }

  /** Removes the sessions that expired; returns how many. */
  async deleteExpiredSessions(): Promise<number> {
    const rows = await this.sql.query<{ token_hash: string }>(
      'DELETE FROM sessions WHERE expires_at <= $1 RETURNING token_hash',
      [this.timestamp()],
    )
    return rows.length
  }
}
