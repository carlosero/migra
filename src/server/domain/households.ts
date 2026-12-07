import { randomBytes } from 'node:crypto'
import { DEFAULT_HOUSEHOLD_NAME, type HouseholdSnapshot, type Member } from '../../shared/household'
import { isUniqueViolation } from '../errors'
import type { Sql } from '../sql'
import { tasksOf } from './tasks'

/** A fresh invitation code: 12 random bytes in base64url (16 characters, 96 bits). */
export function newInviteCode(): string {
  return randomBytes(12).toString('base64url')
}

/**
 * Creates the household «Nuestra mudanza» inside the caller's transaction and
 * returns its id.
 */
export async function insertHousehold(tx: Sql, timezone: string, at: string): Promise<string> {
  const [row] = await tx.query<{ id: string }>(
    `INSERT INTO households (name, timezone, invite_code, created_at)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [DEFAULT_HOUSEHOLD_NAME, timezone, newInviteCode(), at],
  )
  if (!row) throw new Error('INSERT returned no household')
  return row.id
}

/** How many people a household has. */
export async function memberCount(tx: Sql, householdId: string): Promise<number> {
  const [row] = await tx.query<{ members: number }>(
    'SELECT count(*)::int AS members FROM users WHERE household_id = $1',
    [householdId],
  )
  return row?.members ?? 0
}

/**
 * Whether the household has nothing of anyone but this account: nobody else
 * and no task, pending or done (deleted ones do not count).
 */
export async function isEmptyBut(tx: Sql, householdId: string, userId: string): Promise<boolean> {
  const [row] = await tx.query<{ busy: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM users WHERE household_id = $1 AND id <> $2)
         OR EXISTS (SELECT 1 FROM tasks WHERE household_id = $1 AND deleted_at IS NULL) AS busy`,
    [householdId, userId],
  )
  return row?.busy === false
}

/** Raises the revision of a household the caller has locked; returns the new one. */
export async function bumpRevision(tx: Sql, householdId: string): Promise<number> {
  const [row] = await tx.query<{ revision: string }>(
    'UPDATE households SET revision = revision + 1 WHERE id = $1 RETURNING revision',
    [householdId],
  )
  if (!row) throw new Error('No household to bump')
  return Number(row.revision)
}

interface HouseholdRow {
  id: string
  name: string
  move_date: string | null
  context: string
  timezone: string
  revision: string
}

/** What each household has, always read for the household of whoever calls. */
export class Households {
  constructor(private readonly sql: Sql) {}

  /** The revision alone, for a cheap «has anything changed?». Null if it does not exist. */
  async revision(householdId: string): Promise<number | null> {
    const [row] = await this.sql.query<{ revision: string }>(
      'SELECT revision FROM households WHERE id = $1',
      [householdId],
    )
    return row ? Number(row.revision) : null
  }

  /** The code of the household's invitation link; null if it does not exist. */
  async inviteCode(householdId: string): Promise<string | null> {
    const [row] = await this.sql.query<{ invite_code: string }>(
      'SELECT invite_code FROM households WHERE id = $1',
      [householdId],
    )
    return row?.invite_code ?? null
  }

  /**
   * «Cambiar el enlace»: a new code, and the one before stops working at once.
   * It is not in the snapshot, so the revision stays. Null if the household
   * does not exist.
   */
  async changeInviteCode(householdId: string): Promise<string | null> {
    // Two equal codes (one in 2^96) would be refused by the index: another one.
    for (let attempt = 1; ; attempt++) {
      try {
        const [row] = await this.sql.query<{ invite_code: string }>(
          'UPDATE households SET invite_code = $2 WHERE id = $1 RETURNING invite_code',
          [householdId, newInviteCode()],
        )
        return row?.invite_code ?? null
      } catch (error) {
        if (attempt >= 3 || !isUniqueViolation(error, 'households_invite_code_key')) throw error
      }
    }
  }

  /**
   * The household, its members and its tasks, read at one moment: the row of
   * the household is shared-locked, so no change is seen half done.
   */
  async snapshot(householdId: string): Promise<HouseholdSnapshot | null> {
    return this.sql.transaction(async (tx) => {
      const [row] = await tx.query<HouseholdRow>(
        `SELECT id, name, move_date::text AS move_date, context, timezone, revision
           FROM households WHERE id = $1 FOR SHARE`,
        [householdId],
      )
      if (!row) return null
      const members = await tx.query<Member>(
        'SELECT id, name FROM users WHERE household_id = $1 ORDER BY joined_at, id',
        [householdId],
      )
      return {
        revision: Number(row.revision),
        household: {
          id: row.id,
          name: row.name,
          moveDate: row.move_date,
          context: row.context,
          timezone: row.timezone,
        },
        members,
        tasks: await tasksOf(tx, householdId),
      }
    })
  }
}
