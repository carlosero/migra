import { randomBytes } from 'node:crypto'
import {
  CONTEXT_MAX_LENGTH,
  DEFAULT_HOUSEHOLD_NAME,
  type Household,
  type HouseholdPatch,
  type HouseholdSnapshot,
  type Member,
} from '../../shared/household'
import { appendParagraph, charLength } from '../../shared/text'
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

/** A change, and a paragraph to add at the end of «Sobre la mudanza» (Claude). */
export interface HouseholdChange extends HouseholdPatch {
  appendContext?: string
}

const HOUSEHOLD_COLUMNS = 'id, name, move_date::text AS move_date, context, timezone, revision'

function toHousehold(row: HouseholdRow): Household {
  return {
    id: row.id,
    name: row.name,
    moveDate: row.move_date,
    context: row.context,
    timezone: row.timezone,
  }
}

/** What each household has, always read for the household of whoever calls. */
export class Households {
  constructor(private readonly sql: Sql) {}

  /** The household's name, or null if it is gone. */
  async name(householdId: string): Promise<string | null> {
    const [row] = await this.sql.query<{ name: string }>(
      'SELECT name FROM households WHERE id = $1',
      [householdId],
    )
    return row?.name ?? null
  }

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
        `SELECT ${HOUSEHOLD_COLUMNS} FROM households WHERE id = $1 FOR SHARE`,
        [householdId],
      )
      if (!row) return null
      const members = await tx.query<Member>(
        'SELECT id, name FROM users WHERE household_id = $1 ORDER BY joined_at, id',
        [householdId],
      )
      return {
        revision: Number(row.revision),
        household: toHousehold(row),
        members,
        tasks: await tasksOf(tx, householdId),
      }
    })
  }

  /**
   * Name, time zone, date of the move or «Sobre la mudanza»: what the patch
   * brings; `appendContext` adds a paragraph at the end of the context (after
   * `context`, if both come). Every member sees it, so the revision goes up,
   * unless nothing changes. Null if the household does not exist;
   * `context_too_long` if the context would pass 4000 characters.
   */
  async update(
    householdId: string,
    patch: HouseholdChange,
  ): Promise<{ revision: number; household: Household } | 'context_too_long' | null> {
    return this.sql.transaction(async (tx) => {
      const [row] = await tx.query<HouseholdRow>(
        `SELECT ${HOUSEHOLD_COLUMNS} FROM households WHERE id = $1 FOR UPDATE`,
        [householdId],
      )
      if (!row) return null
      const current = toHousehold(row)
      const next: Household = {
        ...current,
        name: patch.name ?? current.name,
        timezone: patch.timezone ?? current.timezone,
        moveDate: patch.moveDate === undefined ? current.moveDate : patch.moveDate,
        context: patch.context ?? current.context,
      }
      if (patch.appendContext !== undefined) {
        next.context = appendParagraph(next.context, patch.appendContext)
        if (charLength(next.context) > CONTEXT_MAX_LENGTH) return 'context_too_long'
      }
      if (JSON.stringify(next) === JSON.stringify(current)) {
        return { revision: Number(row.revision), household: current }
      }
      const [updated] = await tx.query<HouseholdRow>(
        `UPDATE households
            SET name = $2, timezone = $3, move_date = $4, context = $5, revision = revision + 1
          WHERE id = $1
         RETURNING ${HOUSEHOLD_COLUMNS}`,
        [householdId, next.name, next.timezone, next.moveDate, next.context],
      )
      if (!updated) return null
      return { revision: Number(updated.revision), household: toHousehold(updated) }
    })
  }
}
