// The household as this device keeps it, per account (see ../storage.ts): the
// last copy known from the server, to open and paint at once, also without a
// network; and the outbox, the changes made here that the server has not
// confirmed yet, in order. What is read back is checked: anything that does
// not look right is left aside, as if it had not been kept.

import type { HouseholdSnapshot } from '../../shared/household'
import { TOPIC_IDS } from '../../shared/topics'
import { z } from '../../shared/zod'
import { accountKey, type KeyValueStorage, readJson, writeJson } from '../storage'
import type { TaskOp } from './ops'

/** A change waiting to be sent; `seq` keeps their order. */
export interface Queued {
  seq: number
  op: TaskOp
}

export interface SavedHousehold {
  /** Null if only changes were kept (the household never came). */
  base: HouseholdSnapshot | null
  queue: Queued[]
}

const time = z.string()
const day = z.string()
const topic = z.enum(TOPIC_IDS)
const labels = z.array(z.string())

const taskSchema = z.object({
  id: z.string(),
  number: z.number().int().positive().nullable(),
  title: z.string(),
  topic,
  notes: z.string(),
  dueDate: day.nullable(),
  important: z.boolean(),
  labels,
  doneAt: time.nullable(),
  doneBy: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: time,
  updatedAt: time,
})

const snapshotSchema = z.object({
  revision: z.number().int().nonnegative(),
  household: z.object({
    id: z.string(),
    name: z.string(),
    moveDate: day.nullable(),
    context: z.string(),
    timezone: z.string(),
  }),
  members: z.array(z.object({ id: z.string(), name: z.string() })),
  tasks: z.array(taskSchema),
})

const entrySchema = z.object({
  id: z.string(),
  title: z.string(),
  topic: topic.optional(),
  notes: z.string().optional(),
  dueDate: day.nullable().optional(),
  important: z.boolean().optional(),
  labels: labels.optional(),
  guess: topic.optional(),
})

const by = z.string().nullable()

const opSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('add'), at: time, by, entries: z.array(entrySchema) }),
  z.object({
    kind: z.literal('patch'),
    at: time,
    by,
    id: z.string(),
    patch: z.object({
      title: z.string().optional(),
      topic: topic.optional(),
      notes: z.string().optional(),
      dueDate: day.nullable().optional(),
      important: z.boolean().optional(),
      labels: labels.optional(),
      done: z.boolean().optional(),
    }),
  }),
  z.object({ kind: z.literal('delete'), id: z.string() }),
  z.object({ kind: z.literal('restore'), task: taskSchema }),
])

const queueSchema = z.array(z.object({ seq: z.number().int(), op: opSchema }))

const HOUSEHOLD = 'household'
const OUTBOX = 'outbox'

/** What this device kept of the account's household; null if nothing. */
export function readSaved(storage: KeyValueStorage | null, account: string): SavedHousehold | null {
  const base: HouseholdSnapshot | undefined = snapshotSchema.safeParse(
    readJson(storage, accountKey(account, HOUSEHOLD)),
  ).data
  const queue: Queued[] | undefined = queueSchema.safeParse(
    readJson(storage, accountKey(account, OUTBOX)),
  ).data
  if (!base && !queue?.length) return null
  return { base: base ?? null, queue: queue ?? [] }
}

/** Keeps the last copy of the household from the server. */
export function saveBase(
  storage: KeyValueStorage | null,
  account: string,
  base: HouseholdSnapshot,
): void {
  writeJson(storage, accountKey(account, HOUSEHOLD), base)
}

/** Keeps the changes waiting to be sent. */
export function saveQueue(storage: KeyValueStorage | null, account: string, queue: Queued[]): void {
  writeJson(storage, accountKey(account, OUTBOX), queue)
}

/** How many changes wait: each task added counts, as each change of a task does. */
export function waitingChanges(queue: readonly Queued[]): number {
  return queue.reduce((count, { op }) => count + (op.kind === 'add' ? op.entries.length : 1), 0)
}
