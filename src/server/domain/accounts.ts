import { INVITE_CODE, MAX_MEMBERS } from '../../shared/household'
import { hashToken, newToken, SESSION_TTL_MS } from '../auth'
import { isUniqueViolation } from '../errors'
import type { Sql } from '../sql'
import { bumpRevision, insertHousehold, memberCount } from './households'

/** Who is calling: the account and the household it is in now. */
export interface SessionUser {
  id: string
  email: string
  name: string
  householdId: string
}

export interface UserWithPassword extends SessionUser {
  passwordHash: string
}

export interface ActiveSession {
  user: SessionUser
  tokenHash: string
  expiresAt: number
}

export interface NewAccount {
  name: string
  /** Already normalized (lowercase, no spaces around). */
  email: string
  passwordHash: string
}

/** Why an invitation cannot take one more account. */
export type InviteRefusal = 'invalid_invite' | 'household_full'

interface UserRow {
  id: string
  email: string
  name: string
  household_id: string
}

function toSessionUser(row: UserRow): SessionUser {
  return { id: row.id, email: row.email, name: row.name, householdId: row.household_id }
}

/** Accounts, their sessions and the household each one belongs to. */
export class Accounts {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = Date.now,
  ) {}

  private timestamp(offsetMs = 0): string {
    return new Date(this.now() + offsetMs).toISOString()
  }

  /** Creates the account and, in the same transaction, its own new household. */
  async createWithHousehold(
    account: NewAccount,
    timezone: string,
  ): Promise<SessionUser | 'email_taken'> {
    return this.insertUser<never>(account, (tx) => insertHousehold(tx, timezone, this.timestamp()))
  }

  /** Creates the account inside an existing household, which sees one more member. */
  async createInHousehold(
    account: NewAccount,
    householdId: string,
  ): Promise<SessionUser | 'email_taken'> {
    return this.insertUser<never>(account, async (tx) => {
      await tx.query('SELECT id FROM households WHERE id = $1 FOR UPDATE', [householdId])
      await bumpRevision(tx, householdId)
      return householdId
    })
  }

  /**
   * Creates the account in the household of an invitation, if the code is
   * still its own (it may have changed) and the household has room.
   */
  async createWithInvite(
    account: NewAccount,
    code: string,
  ): Promise<SessionUser | 'email_taken' | InviteRefusal> {
    if (!INVITE_CODE.test(code)) return 'invalid_invite'
    return this.insertUser<InviteRefusal>(account, async (tx) => {
      // Locked: two accounts at once cannot both take the last place.
      const [household] = await tx.query<{ id: string }>(
        'SELECT id FROM households WHERE invite_code = $1 FOR UPDATE',
        [code],
      )
      if (!household) return { refused: 'invalid_invite' }
      if ((await memberCount(tx, household.id)) >= MAX_MEMBERS) return { refused: 'household_full' }
      await bumpRevision(tx, household.id)
      return household.id
    })
  }

  /** The account, in the household `householdFor` gives (or why there is none). */
  private async insertUser<Refusal extends InviteRefusal>(
    account: NewAccount,
    householdFor: (tx: Sql) => Promise<string | { refused: Refusal }>,
  ): Promise<SessionUser | 'email_taken' | Refusal> {
    try {
      return await this.sql.transaction(async (tx) => {
        const householdId = await householdFor(tx)
        if (typeof householdId !== 'string') return householdId.refused
        const [row] = await tx.query<UserRow>(
          `INSERT INTO users (email, password_hash, name, household_id, joined_at, created_at)
           VALUES ($1, $2, $3, $4, $5, $5)
           RETURNING id, email, name, household_id`,
          [account.email, account.passwordHash, account.name, householdId, this.timestamp()],
        )
        if (!row) throw new Error('INSERT returned no user')
        return toSessionUser(row)
      })
    } catch (error) {
      if (isUniqueViolation(error, 'users_email_key')) return 'email_taken'
      throw error
    }
  }

  async findUserByEmail(email: string): Promise<UserWithPassword | null> {
    const [row] = await this.sql.query<UserRow & { password_hash: string }>(
      'SELECT id, email, name, household_id, password_hash FROM users WHERE email = $1',
      [email],
    )
    return row ? { ...toSessionUser(row), passwordHash: row.password_hash } : null
  }

  async recordLogin(userId: string): Promise<void> {
    await this.sql.query('UPDATE users SET last_login_at = $2 WHERE id = $1', [
      userId,
      this.timestamp(),
    ])
  }

  /** Starts a session and returns the token for the cookie (only its hash is kept). */
  async createSession(userId: string): Promise<string> {
    const token = newToken()
    await this.sql.query(
      `INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [hashToken(token), userId, this.timestamp(), this.timestamp(SESSION_TTL_MS)],
    )
    return token
  }

  /**
   * The session behind a cookie token, if it exists and has not expired, with
   * the account as it is now (its household is read on every request).
   */
  async findSession(token: string): Promise<ActiveSession | null> {
    const tokenHash = hashToken(token)
    const [row] = await this.sql.query<UserRow & { expires_at: Date | string }>(
      `SELECT u.id, u.email, u.name, u.household_id, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.expires_at > $2`,
      [tokenHash, this.timestamp()],
    )
    if (!row) return null
    return { user: toSessionUser(row), tokenHash, expiresAt: new Date(row.expires_at).getTime() }
  }

  /** Moves the expiry to 30 days from now. Returns the new expiry. */
  async renewSession(tokenHash: string): Promise<number> {
    const expiresAt = this.now() + SESSION_TTL_MS
    await this.sql.query('UPDATE sessions SET expires_at = $2 WHERE token_hash = $1', [
      tokenHash,
      new Date(expiresAt).toISOString(),
    ])
    return expiresAt
  }

  async deleteSession(token: string): Promise<void> {
    await this.sql.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)])
  }

  /** Housekeeping: expired sessions are useless, so they go. Returns how many. */
  async deleteExpiredSessions(): Promise<number> {
    const rows = await this.sql.query<{ token_hash: string }>(
      'DELETE FROM sessions WHERE expires_at <= $1 RETURNING token_hash',
      [this.timestamp()],
    )
    return rows.length
  }

  /**
   * A new name for the account: the household sees it, so its revision goes
   * up. Null if the account no longer exists.
   */
  async rename(
    userId: string,
    name: string,
  ): Promise<{ revision: number; user: SessionUser } | null> {
    return this.sql.transaction(async (tx) => {
      const [current] = await tx.query<UserRow>(
        `SELECT u.id, u.email, u.name, u.household_id
           FROM users u JOIN households h ON h.id = u.household_id
          WHERE u.id = $1
            FOR UPDATE OF h`,
        [userId],
      )
      if (!current) return null
      if (current.name === name) {
        const [row] = await tx.query<{ revision: string }>(
          'SELECT revision FROM households WHERE id = $1',
          [current.household_id],
        )
        return { revision: Number(row?.revision ?? 0), user: toSessionUser(current) }
      }
      const [row] = await tx.query<UserRow>(
        'UPDATE users SET name = $2 WHERE id = $1 RETURNING id, email, name, household_id',
        [userId, name],
      )
      if (!row) return null
      const revision = await bumpRevision(tx, row.household_id)
      return { revision, user: toSessionUser(row) }
    })
  }
}
