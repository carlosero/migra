// A task of the household, as the API, the MCP and the device see it.
import type { TopicId } from './topics'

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
