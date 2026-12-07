import type { InviteInfo, InviteStatus } from '../../shared/api'
import { INVITE_CODE, MAX_MEMBERS } from '../../shared/household'
import type { Sql } from '../sql'
import { bumpRevision, isEmptyBut, memberCount } from './households'

export type JoinOutcome =
  | { householdId: string; changed: boolean }
  | 'invalid_invite'
  | 'household_full'
  | 'not_empty'

/** How many times a join starts again if the account moves to another household meanwhile. */
const JOIN_ATTEMPTS = 3

/** Invitation links: what they show, and joining a household with one. */
export class Invites {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * What the link of `code` shows, and what it would do with the account of
   * the session (null without one). Null if the code belongs to no household.
   */
  async view(code: string, userId: string | null): Promise<InviteInfo | null> {
    if (!INVITE_CODE.test(code)) return null
    // One statement: the name and the people at one moment.
    const [household] = await this.sql.query<{
      id: string
      name: string
      members: number
      first_member: string | null
    }>(
      `SELECT h.id, h.name,
              (SELECT count(*)::int FROM users u WHERE u.household_id = h.id) AS members,
              (SELECT u.name FROM users u WHERE u.household_id = h.id
                ORDER BY u.joined_at, u.id LIMIT 1) AS first_member
         FROM households h
        WHERE h.invite_code = $1`,
      [code],
    )
    if (!household) return null
    return {
      householdName: household.name,
      firstMember: household.first_member ?? '',
      memberCount: household.members,
      status: await this.statusFor(household.id, household.members, userId),
    }
  }

  private async statusFor(
    householdId: string,
    members: number,
    userId: string | null,
  ): Promise<InviteStatus> {
    const [me] = userId
      ? await this.sql.query<{ household_id: string }>(
          'SELECT household_id FROM users WHERE id = $1',
          [userId],
        )
      : []
    if (me?.household_id === householdId) return 'member'
    if (members >= MAX_MEMBERS) return 'full'
    if (!me || !userId) return 'anonymous'
    return (await isEmptyBut(this.sql, me.household_id, userId)) ? 'can_join' : 'not_empty'
  }

  /**
   * The account moves to the household of `code`. Its own has to be empty
   * (nobody else, no task): the trigger deletes it once nobody is left. Being
   * in it already changes nothing.
   */
  async join(code: string, userId: string): Promise<JoinOutcome> {
    if (!INVITE_CODE.test(code)) return 'invalid_invite'
    for (let attempt = 1; ; attempt++) {
      const outcome = await this.sql.transaction(async (tx) => {
        const [me] = await tx.query<{ household_id: string }>(
          'SELECT household_id FROM users WHERE id = $1',
          [userId],
        )
        if (!me) throw new Error('No account to join with')
        const [target] = await tx.query<{ id: string }>(
          'SELECT id FROM households WHERE invite_code = $1',
          [code],
        )
        if (!target) return 'invalid_invite'
        if (target.id === me.household_id) return { householdId: target.id, changed: false }

        // Both households, always in the order of their ids: two joins at once
        // never wait for each other in a circle.
        const locked = await tx.query<{ id: string; invite_code: string }>(
          'SELECT id, invite_code FROM households WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
          [[me.household_id, target.id]],
        )
        // «Cambiar el enlace» came first: this code no longer opens it.
        if (locked.find((row) => row.id === target.id)?.invite_code !== code) {
          return 'invalid_invite'
        }
        // The account moved meanwhile (another join): start again.
        const [still] = await tx.query<{ household_id: string }>(
          'SELECT household_id FROM users WHERE id = $1',
          [userId],
        )
        if (still?.household_id !== me.household_id) return 'again'

        if ((await memberCount(tx, target.id)) >= MAX_MEMBERS) return 'household_full'
        if (!(await isEmptyBut(tx, me.household_id, userId))) return 'not_empty'

        // The trigger deletes the household left behind, now empty.
        await tx.query('UPDATE users SET household_id = $2, joined_at = $3 WHERE id = $1', [
          userId,
          target.id,
          new Date(this.now()).toISOString(),
        ])
        await bumpRevision(tx, target.id)
        return { householdId: target.id, changed: true }
      })
      if (outcome !== 'again') return outcome
      if (attempt >= JOIN_ATTEMPTS) throw new Error('The account kept moving while joining')
    }
  }
}
