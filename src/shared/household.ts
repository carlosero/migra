// The household: everything in migra belongs to one, and all its members see
// and change the same.
import type { Task } from './task'

export const DEFAULT_HOUSEHOLD_NAME = 'Nuestra mudanza'
export const HOUSEHOLD_NAME_MAX_LENGTH = 60
/** «Sobre la mudanza». */
export const CONTEXT_MAX_LENGTH = 4000
export const MAX_MEMBERS = 8
/** 12 random bytes in base64url. */
export const INVITE_CODE = /^[A-Za-z0-9_-]{16}$/

export interface Household {
  id: string
  name: string
  /** 'YYYY-MM-DD' */
  moveDate: string | null
  /** «Sobre la mudanza»: the context for Claude. */
  context: string
  /** IANA, e.g. 'America/Bogota': «today» is the same for every member. */
  timezone: string
}

export interface Member {
  id: string
  name: string
}

export interface HouseholdSnapshot {
  /** Goes up with every change of the household. */
  revision: number
  household: Household
  /** In order of arrival. */
  members: Member[]
  /** Without the deleted ones. */
  tasks: Task[]
}

const ZONE_NAME = /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/

/** The canonical name of an IANA time zone («europe/madrid» → «Europe/Madrid»), or null. */
export function canonicalTimeZone(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.trim()
  if (!ZONE_NAME.test(name)) return null
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone
  } catch {
    return null
  }
}

/**
 * The ETag of a household's snapshot. It names the household too: an account
 * that moves to another household never takes its copy for the new one.
 */
export function householdTag(householdId: string, revision: number): string {
  return `"${householdId}.${revision}"`
}
