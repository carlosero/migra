// The household: everything in migra belongs to one, and all its members see
// and change the same.
import type { Task } from './task'
import { charLength, collapse, hasControlCharacters } from './text'
import { z } from './zod'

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

const NUL_MESSAGE = 'El texto lleva un carácter que no se puede guardar.'

const householdNameSchema = z
  .string()
  .refine((text) => !hasControlCharacters(text), NUL_MESSAGE)
  .transform(collapse)
  .pipe(
    z
      .string()
      .min(1, 'Escribe un nombre para el hogar.')
      .refine(
        (name) => charLength(name) <= HOUSEHOLD_NAME_MAX_LENGTH,
        `El nombre puede tener como mucho ${HOUSEHOLD_NAME_MAX_LENGTH} caracteres.`,
      ),
  )

const contextSchema = z
  .string()
  .refine((text) => !text.includes('\u0000'), NUL_MESSAGE)
  .transform((text) => text.replace(/\r\n?/g, '\n').trim())
  .pipe(
    z
      .string()
      .refine(
        (context) => charLength(context) <= CONTEXT_MAX_LENGTH,
        `«Sobre la mudanza» puede tener como mucho ${CONTEXT_MAX_LENGTH} caracteres.`,
      ),
  )

const timezoneSchema = z.string().transform((value, ctx) => {
  const zone = canonicalTimeZone(value)
  if (zone === null) {
    ctx.addIssue({ code: 'custom', message: 'Esa zona horaria no existe.' })
    return z.NEVER
  }
  return zone
})

/** PATCH /api/household: only what changes. */
export const householdPatchSchema = z.object({
  name: householdNameSchema.optional(),
  timezone: timezoneSchema.optional(),
  /** 'YYYY-MM-DD'; null takes it away. */
  moveDate: z.iso.date('La fecha tiene que ser AAAA-MM-DD y existir.').nullable().optional(),
  context: contextSchema.optional(),
})

export type HouseholdPatchInput = z.input<typeof householdPatchSchema>
export type HouseholdPatch = z.output<typeof householdPatchSchema>
