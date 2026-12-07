// A task of the household, as the API, the MCP and the device see it, and
// the rules of what can be written in one.
import { capitalize, charLength, collapse, hasControlCharacters, titleKey, truncate } from './text'
import { TOPIC_IDS, type TopicId } from './topics'
import { z } from './zod'

export const TITLE_MAX_LENGTH = 120
export const NOTES_MAX_LENGTH = 4000
export const LABELS_MAX = 5
export const LABEL_MAX_LENGTH = 24
/** Done ones count too: deleting makes room. */
export const MAX_TASKS_PER_HOUSEHOLD = 2000
export const MAX_TASKS_PER_REQUEST = 50

export interface Task {
  /** uuid; the client makes it when adding (so a retry is harmless), or the server. */
  id: string
  /** #12: per household and never reused; null only on the device until it reaches the server. */
  number: number | null
  title: string
  topic: TopicId
  notes: string
  /** 'YYYY-MM-DD', a day without time. */
  dueDate: string | null
  important: boolean
  labels: string[]
  /** ISO 8601; null while pending. */
  doneAt: string | null
  /** The name of who did it (null if that account no longer exists). */
  doneBy: string | null
  /** The name of who wrote it down. */
  createdBy: string | null
  createdAt: string
  updatedAt: string
}

/** A title as kept: single spaces, the first letter in capitals and at most 120 characters. */
export function cleanTitle(title: string): string {
  return capitalize(truncate(collapse(title), TITLE_MAX_LENGTH))
}

/** What adding did: a new task, or the one that was already there (a duplicate, or a retry). */
export type AddOutcome = 'added' | 'unchanged'

export interface AddResult {
  task: Task
  outcome: AddOutcome
}

export interface AddTasksResponse {
  revision: number
  results: AddResult[]
}

export interface TaskResponse {
  revision: number
  task: Task
}

export interface RevisionResponse {
  revision: number
}

const NUL_MESSAGE = 'El texto lleva un carácter que no se puede guardar.'

const titleSchema = z
  .string()
  .refine((text) => !hasControlCharacters(text), NUL_MESSAGE)
  .transform((text) => capitalize(collapse(text)))
  .pipe(
    z
      .string()
      .min(1, 'Escribe qué hay que hacer.')
      .refine(
        (title) => charLength(title) <= TITLE_MAX_LENGTH,
        `El título puede tener como mucho ${TITLE_MAX_LENGTH} caracteres.`,
      )
      .refine((title) => titleKey(title).length > 0, 'El título necesita alguna letra o número.'),
  )

const notesSchema = z
  .string()
  .refine((text) => !text.includes('\u0000'), NUL_MESSAGE)
  .transform((text) => text.replace(/\r\n?/g, '\n').trim())
  .pipe(
    z
      .string()
      .refine(
        (notes) => charLength(notes) <= NOTES_MAX_LENGTH,
        `Las notas pueden tener como mucho ${NOTES_MAX_LENGTH} caracteres.`,
      ),
  )

const topicSchema = z.enum(TOPIC_IDS, 'Ese tema no existe.')

/** A day without time, 'YYYY-MM-DD', that exists in the calendar. */
const dueDateSchema = z.iso.date('La fecha tiene que ser AAAA-MM-DD y existir.')

const labelSchema = z
  .string()
  .refine((text) => !hasControlCharacters(text), NUL_MESSAGE)
  .transform((text) => collapse(text).replace(/^#+/, '').trim())
  .pipe(
    z
      .string()
      .min(1, 'Una etiqueta no puede quedar vacía.')
      .refine(
        (label) => charLength(label) <= LABEL_MAX_LENGTH,
        `Cada etiqueta puede tener como mucho ${LABEL_MAX_LENGTH} caracteres.`,
      ),
  )

const labelsSchema = z
  .array(labelSchema)
  .max(LABELS_MAX, `Como mucho ${LABELS_MAX} etiquetas por pendiente.`)

export const newTaskSchema = z.object({
  /** Made by the client, so a retry does not add twice. */
  id: z.uuid('El id del pendiente no es válido.').optional(),
  title: titleSchema,
  /** Missing: the household's list chooses. */
  topic: topicSchema.optional(),
  notes: notesSchema.optional(),
  dueDate: dueDateSchema.nullable().optional(),
  important: z.boolean().optional(),
  labels: labelsSchema.optional(),
})

export const addTasksBodySchema = z.object({
  tasks: z
    .array(newTaskSchema)
    .min(1, 'Añade al menos un pendiente.')
    .max(MAX_TASKS_PER_REQUEST, `Como mucho ${MAX_TASKS_PER_REQUEST} pendientes a la vez.`),
})

/** Only the fields that changed: the last change of each field wins. */
export const taskPatchSchema = z.object({
  title: titleSchema.optional(),
  topic: topicSchema.optional(),
  notes: notesSchema.optional(),
  /** null takes the date away. */
  dueDate: dueDateSchema.nullable().optional(),
  important: z.boolean().optional(),
  labels: labelsSchema.optional(),
  /** true: done (by whoever calls); false: pending again. */
  done: z.boolean().optional(),
})

/** What the client sends to add (before cleaning). */
export type NewTaskInput = z.input<typeof newTaskSchema>
/** A task to add, clean and valid. */
export type NewTask = z.output<typeof newTaskSchema>
export type AddTasksBody = z.input<typeof addTasksBodySchema>
export type TaskPatchInput = z.input<typeof taskPatchSchema>
export type TaskPatch = z.output<typeof taskPatchSchema>
