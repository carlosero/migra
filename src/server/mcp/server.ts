// The MCP tools: the household of one account, for Claude. They work through
// the domain layer, like the API (no SQL of their own), and answer in
// Spanish: a text for the model and the same as data (structuredContent).

import { type CallToolResult, McpServer } from '@modelcontextprotocol/server'
import { addDays, daysBetween, dueLabel, longDay, shortDay, todayIn } from '../../shared/dates'
import { householdPatchSchema } from '../../shared/household'
import { labelKey } from '../../shared/labels'
import { findTask, findTopic, queryMatcher, type Unresolved } from '../../shared/match'
import { compareByDate, sortTasks } from '../../shared/order'
import {
  addTasksBodySchema,
  MAX_TASKS_PER_HOUSEHOLD,
  MAX_TASKS_PER_REQUEST,
  type NewTaskInput,
  type Task,
  taskPatchSchema,
} from '../../shared/task'
import { titleKey, truncate } from '../../shared/text'
import { TOPICS, type TopicId, topicLabel } from '../../shared/topics'
import { APP_VERSION } from '../../shared/version'
import { z } from '../../shared/zod'
import type { SessionUser } from '../domain/accounts'
import type { Households } from '../domain/households'
import type { Tasks } from '../domain/tasks'
import { describeError } from '../errors'

/** What the model reads when it connects. */
export const MCP_INSTRUCTIONS = [
  'Es migra: la lista compartida de pendientes de un hogar que se muda a otro país. Lo que cambies aparece en la app de todos sus miembros en unos segundos.',
  '',
  'Antes de responder sobre la mudanza, llama a get_overview: trae el contexto que escribió el hogar (de dónde a dónde, cuándo, quiénes, mascotas…), la fecha de la mudanza, lo atrasado, lo próximo y lo importante.',
  '',
  'Cada pendiente va en un tema: Legal, Dinero, Salud, Mascotas, Ventas, Envíos, Viaje, Casa, Compras u Otros. Indica siempre el tema al añadir. Las etiquetas son opcionales y sirven para lo que cruza temas (de qué lado de la mudanza es, «urgente», quién se encarga): usa las que ya existen antes de crear otras.',
  '',
  'Escribe títulos cortos que empiecen con un verbo («Sacar el certificado de salud de los perros»); los detalles, enlaces y hallazgos van en las notas. Pon fecha solo si la persona la dice o se deduce sin duda. Marca como importante solo lo que la persona diga o lo que bloquea la mudanza.',
  '',
  'Cuando la persona piense en voz alta contigo, ayúdale a convertirlo en pendientes concretos, enséñale la lista propuesta y añádela cuando la apruebe; si te pidió apuntar algo concreto, apúntalo sin más. Al responder, nombra los pendientes con su número y su título (#12 Vender el carro).',
  '',
  'Lo hecho se marca con complete_tasks y se queda como registro; remove_tasks es solo para lo que la persona pide quitar.',
].join('\n')

export interface ToolDeps {
  households: Households
  tasks: Tasks
  now: () => number
}

/** The most tasks a list of get_overview carries, and list_tasks in total. */
const OVERVIEW_LIST_MAX = 50
const LIST_MAX = 100
/** How much of the notes list_tasks shows. */
const NOTES_PREVIEW = 160
/** «Próximos 14 días». */
const NEXT_DAYS = 14
/** The labels get_overview names: the most used ones. */
const OVERVIEW_LABELS_MAX = 30

const TOPIC_NAMES = TOPICS.map((topic) => topic.label).join(', ')
const DATE_FORMAT = 'AAAA-MM-DD'
const DATE_ERROR = 'La fecha tiene que ser AAAA-MM-DD y existir.'

// ---- Inputs -------------------------------------------------------------------

const topicInput = z
  .string()
  .max(40)
  .describe(`${TOPIC_NAMES} (también su id: ${TOPICS.map((topic) => topic.id).join(', ')}).`)

const refInput = z
  .string()
  .max(200)
  .describe('El número (12 o #12) o el título, entero o en parte («los pasajes»).')

const refsInput = z
  .array(refInput)
  .min(1)
  .max(MAX_TASKS_PER_REQUEST)
  .describe(
    'Los pendientes, por su número (12 o #12) o por su título, entero o en parte. Si uno no aparece o coincide con varios, no cambia ninguno.',
  )

const labelsInput = z
  .array(z.string().max(60))
  .max(10)
  .describe('Hasta 5, sin #. Usa las que ya existen en el hogar (get_overview las lista).')

// ---- Outputs ------------------------------------------------------------------

const taskOutput = z.object({
  number: z.number().int().nullable(),
  title: z.string(),
  topic: z.string(),
  dueDate: z.string().nullable(),
  important: z.boolean(),
  labels: z.array(z.string()),
  done: z.boolean(),
})

const fullTaskOutput = taskOutput.extend({
  notes: z.string(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  doneBy: z.string().nullable(),
  doneAt: z.string().nullable(),
})

const moveOutput = z.object({
  date: z.string().nullable(),
  daysLeft: z.number().int().nullable(),
  context: z.string(),
})

type TaskOutput = z.infer<typeof taskOutput>

function shortTask(task: Task): TaskOutput {
  return {
    number: task.number,
    title: task.title,
    topic: topicLabel(task.topic),
    dueDate: task.dueDate,
    important: task.important,
    labels: task.labels,
    done: task.doneAt !== null,
  }
}

function fullTask(task: Task): z.infer<typeof fullTaskOutput> {
  return {
    ...shortTask(task),
    notes: task.notes,
    createdBy: task.createdBy,
    createdAt: task.createdAt,
    doneBy: task.doneBy,
    doneAt: task.doneAt,
  }
}

/**
 * The household's labels, each in the form first written, with how many
 * pending tasks carry it: the most used first (the oldest first among equals).
 * One pass over the tasks, whatever the number of labels.
 */
function labelsInUse(tasks: readonly Task[]): { label: string; pending: number }[] {
  const oldestFirst = [...tasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const counts = new Map<string, { label: string; pending: number }>()
  for (const task of oldestFirst) {
    const seen = new Set<string>()
    for (const label of task.labels) {
      const key = labelKey(label)
      if (key === '' || seen.has(key)) continue
      seen.add(key)
      const count = counts.get(key) ?? { label, pending: 0 }
      if (task.doneAt === null) count.pending += 1
      counts.set(key, count)
    }
  }
  // sort is stable: among equals, the order of first use stays.
  return [...counts.values()].sort((a, b) => b.pending - a.pending)
}

// ---- Texts --------------------------------------------------------------------

/** Where the household is in time: today, in its time zone. */
interface Now {
  today: string
  timeZone: string
}

/** «#12 Vender el carro»: how Claude names a task to the person. */
function named(task: Task): string {
  return `#${task.number ?? '?'} ${task.title}`
}

/** «2026-12-05 (Atrasado · 5 dic)»: the date, and what it means today. */
function dateText(day: string, today: string): string {
  return `${day} (${dueLabel(day, today)})`
}

/** «#12 Vender el carro · Ventas · fecha … · importante · etiquetas: acá». */
function taskFacts(task: Task, now: Now, withTopic = true): string {
  const parts = [named(task)]
  if (withTopic) parts.push(topicLabel(task.topic))
  if (task.doneAt !== null) {
    const by = task.doneBy ? ` por ${task.doneBy}` : ''
    parts.push(`hecho el ${shortDay(task.doneAt, now.timeZone)}${by}`)
  } else {
    if (task.dueDate) parts.push(`fecha ${dateText(task.dueDate, now.today)}`)
    if (task.important) parts.push('importante')
  }
  if (task.labels.length > 0) parts.push(`etiquetas: ${task.labels.join(', ')}`)
  return parts.join(' · ')
}

/** One task in a list: «- #12 Vender el carro · Ventas · …». */
function taskLine(task: Task, now: Now, withTopic = true): string {
  return `- ${taskFacts(task, now, withTopic)}`
}

/** The start of the notes, on one line. */
function notesPreview(notes: string): string {
  const flat = notes.replace(/\s+/g, ' ').trim()
  const cut = truncate(flat, NOTES_PREVIEW)
  return cut.length < flat.length ? `${cut}…` : cut
}

function listOf(names: string[]): string {
  return new Intl.ListFormat('es', { type: 'conjunction' }).format(names)
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/** The move as get_overview and update_move tell it. */
function moveText(date: string | null, context: string, today: string): string {
  const lines: string[] = []
  if (date === null) {
    lines.push('Mudanza: sin fecha (se pone con update_move cuando la sepan).')
  } else {
    const days = daysBetween(today, date)
    const when =
      days > 1
        ? `faltan ${days} días`
        : days === 1
          ? 'falta 1 día'
          : days === 0
            ? 'es hoy'
            : `fue hace ${count(-days, 'día', 'días')}`
    lines.push(`Mudanza: ${longDay(date)} (${date}); ${when}.`)
  }
  if (context) {
    lines.push('Sobre la mudanza:', context)
  } else {
    lines.push(
      'Sobre la mudanza: vacío. Pregunta de dónde a dónde, cuándo, quiénes van y con qué mascotas, y guárdalo con update_move.',
    )
  }
  return lines.join('\n')
}

function moveData(date: string | null, context: string, today: string) {
  return { date, daysLeft: date === null ? null : daysBetween(today, date), context }
}

// ---- Results ------------------------------------------------------------------

function result(text: string, structuredContent: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text }], structuredContent }
}

function failure(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true }
}

/** The household of the account is gone (it left it, or the account was deleted meanwhile). */
function gone(): CallToolResult {
  return failure('Tu cuenta ya no está en ese hogar. Vuelve a conectar migra.')
}

function unknownTopic(text: string): CallToolResult {
  return failure(`«${text.trim()}» no es un tema. Usa uno de estos: ${TOPIC_NAMES}.`)
}

/** What did not point to exactly one task, and how to name it better. */
function unresolvedText(unresolved: Unresolved[]): string {
  const lines = unresolved.map(({ ref, match }) =>
    match.kind === 'ambiguous'
      ? `«${ref}» coincide con varios: ${match.candidates.map(named).join(', ')}.`
      : `«${ref}» no aparece.`,
  )
  lines.push('Usa el número (#12) o un título más completo; list_tasks los muestra.')
  return lines.join('\n')
}

/** The messages of a schema that refused something, each once. */
function issues(error: z.ZodError): string {
  return [...new Set(error.issues.map((issue) => issue.message))].join(' ')
}

/** A tool never shows what failed inside: it says so in plain words and the log keeps the rest. */
async function guard(tool: string, run: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await run()
  } catch (error) {
    console.error(`Error en la herramienta ${tool} del MCP:`, describeError(error))
    return failure('Algo salió mal en el servidor. Vuelve a intentarlo en un momento.')
  }
}

/** The topic a text names, or undefined when it names none (empty). */
function topicOf(text: string | undefined): TopicId | undefined | 'unknown' {
  if (text === undefined || text.trim() === '') return undefined
  return findTopic(text) ?? 'unknown'
}

/** A day written by Claude: 'YYYY-MM-DD' that exists; empty is none. */
function dayOf(text: string | undefined): string | undefined | 'invalid' {
  if (text === undefined || text.trim() === '') return undefined
  const parsed = z.iso.date().safeParse(text.trim())
  return parsed.success ? parsed.data : 'invalid'
}

// ---- The server ---------------------------------------------------------------

/** A server with the tools of one account: built for each request, it sees nothing else. */
export function createMcpServer(user: SessionUser, deps: ToolDeps): McpServer {
  const { households, tasks } = deps
  const server = new McpServer(
    { name: 'migra', title: 'Migra', version: APP_VERSION },
    // The tools are always the same: there is no list change to listen for.
    { instructions: MCP_INSTRUCTIONS, capabilities: { tools: { listChanged: false } } },
  )

  /** The household as it is now, and its today. */
  async function household() {
    const snapshot = await households.snapshot(user.householdId)
    if (!snapshot) return null
    const now: Now = {
      today: todayIn(snapshot.household.timezone, deps.now()),
      timeZone: snapshot.household.timezone,
    }
    return { ...snapshot, now }
  }

  server.registerTool(
    'get_overview',
    {
      title: 'Cómo va la mudanza',
      description:
        'El punto de partida: hoy (en la zona del hogar), el hogar y quiénes están, la fecha de la mudanza y los días que faltan, «Sobre la mudanza» (el contexto que escribió el hogar), pendientes y hechos por tema, lo atrasado, los próximos 14 días, lo importante y las etiquetas en uso. Llámala antes de responder sobre la mudanza.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        today: z.string(),
        household: z.object({
          name: z.string(),
          timezone: z.string(),
          members: z.array(z.string()),
          you: z.string(),
        }),
        move: moveOutput,
        progress: z.object({ pending: z.number().int(), done: z.number().int() }),
        topics: z.array(
          z.object({ topic: z.string(), pending: z.number().int(), done: z.number().int() }),
        ),
        overdue: z.array(taskOutput),
        next14Days: z.array(taskOutput),
        important: z.array(taskOutput),
        labels: z.array(z.object({ label: z.string(), pending: z.number().int() })),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () =>
      guard('get_overview', async () => {
        const current = await household()
        if (!current) return gone()
        const { now } = current
        const { name, timezone, moveDate, context } = current.household
        const pending = current.tasks.filter((task) => task.doneAt === null)
        const done = current.tasks.length - pending.length
        const members = current.members.map((member) => member.name)
        const byDate = [...pending].filter((task) => task.dueDate !== null).sort(compareByDate)
        const until = addDays(now.today, NEXT_DAYS)
        const overdue = byDate.filter((task) => (task.dueDate ?? '') < now.today)
        const next = byDate.filter((task) => {
          const due = task.dueDate ?? ''
          return due >= now.today && due <= until
        })
        const important = sortTasks(pending.filter((task) => task.important))
        const topics = TOPICS.map(({ id, label }) => ({
          topic: label,
          pending: pending.filter((task) => task.topic === id).length,
          done: current.tasks.filter((task) => task.topic === id && task.doneAt !== null).length,
        }))
        const labels = labelsInUse(current.tasks)
        const shownLabels = labels.slice(0, OVERVIEW_LABELS_MAX)
        const moreLabels =
          labels.length > shownLabels.length
            ? ` (y ${labels.length - shownLabels.length} más: list_tasks con label)`
            : ''

        const block = (title: string, list: Task[]) => {
          if (list.length === 0) return `${title}: nada.`
          const shown = list.slice(0, OVERVIEW_LIST_MAX)
          const more =
            list.length > shown.length ? [`(y ${list.length - shown.length} más: list_tasks)`] : []
          return [`${title} (${list.length})`, ...shown.map((t) => taskLine(t, now)), ...more].join(
            '\n',
          )
        }
        const you = members.map((member) => (member === user.name ? `${member} (tú)` : member))
        const text = [
          `Hoy es ${longDay(now.today)} (${now.today}), en ${timezone}.`,
          `Hogar «${name}»: ${listOf(you)}.`,
          moveText(moveDate, context, now.today),
          `Pendientes: ${pending.length} · Hechos: ${done}`,
          [
            'Por tema:',
            ...topics
              .filter((topic) => topic.pending + topic.done > 0)
              .map(
                (topic) =>
                  `- ${topic.topic}: ${count(topic.pending, 'pendiente', 'pendientes')}, ${count(topic.done, 'hecho', 'hechos')}`,
              ),
          ].join('\n'),
          block('Atrasados', overdue),
          block(`Próximos ${NEXT_DAYS} días`, next),
          block('Importantes', important),
          labels.length > 0
            ? `Etiquetas en uso (pendientes con cada una): ${shownLabels.map((l) => `${l.label} ${l.pending}`).join(', ')}${moreLabels}`
            : 'Etiquetas en uso: ninguna.',
        ].join('\n\n')

        return result(text, {
          today: now.today,
          household: { name, timezone, members, you: user.name },
          move: moveData(moveDate, context, now.today),
          progress: { pending: pending.length, done },
          topics,
          overdue: overdue.slice(0, OVERVIEW_LIST_MAX).map(shortTask),
          next14Days: next.slice(0, OVERVIEW_LIST_MAX).map(shortTask),
          important: important.slice(0, OVERVIEW_LIST_MAX).map(shortTask),
          labels: shownLabels,
        })
      }),
  )

  server.registerTool(
    'list_tasks',
    {
      title: 'Ver los pendientes',
      description: `Los pendientes (por defecto), los hechos o todos, en el orden de la app: por tema y, dentro de cada uno, lo importante primero y luego por fecha. Se pueden filtrar por tema, etiqueta, texto (título, notas y etiquetas), importantes o con fecha hasta un día (los atrasados también). Cada uno con el principio de sus notas; como mucho ${LIST_MAX}.`,
      inputSchema: z.object({
        status: z
          .enum(['pending', 'done', 'all'])
          .optional()
          .describe('pending (por defecto): lo que falta; done: lo hecho; all: todo.'),
        topic: topicInput.optional(),
        label: z.string().max(60).optional().describe('Solo los que llevan esta etiqueta (sin #).'),
        text: z
          .string()
          .max(200)
          .optional()
          .describe('Palabras que tienen que estar en el título, las notas o las etiquetas.'),
        important: z
          .boolean()
          .optional()
          .describe('true: solo los importantes; false: solo los que no lo son.'),
        dueBy: z
          .string()
          .max(20)
          .optional()
          .describe(
            `${DATE_FORMAT}: solo los que tienen fecha hasta ese día, atrasados incluidos.`,
          ),
      }),
      outputSchema: z.object({
        tasks: z.array(taskOutput.extend({ notesPreview: z.string() })),
        total: z.number().int(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ status = 'pending', topic, label, text, important, dueBy }) =>
      guard('list_tasks', async () => {
        const only = topicOf(topic)
        if (only === 'unknown') return unknownTopic(topic ?? '')
        const until = dayOf(dueBy)
        if (until === 'invalid') return failure(DATE_ERROR)
        const current = await household()
        if (!current) return gone()
        const { now } = current
        const key = label === undefined ? '' : labelKey(label.replace(/^#+/, ''))
        const matches = text === undefined ? undefined : queryMatcher(text)

        const chosen = current.tasks.filter(
          (task) =>
            (status === 'all' || (status === 'done') === (task.doneAt !== null)) &&
            (only === undefined || task.topic === only) &&
            (key === '' || task.labels.some((own) => labelKey(own) === key)) &&
            (matches === undefined || matches(task)) &&
            (important === undefined || task.important === important) &&
            (until === undefined || (task.dueDate !== null && task.dueDate <= until)),
        )
        const sorted = sortTasks(chosen)
        const pending = TOPICS.flatMap(({ id }) =>
          sorted.filter((task) => task.doneAt === null && task.topic === id),
        )
        const done = sorted.filter((task) => task.doneAt !== null)
        const all = [...pending, ...done]
        const shown = all.slice(0, LIST_MAX)

        const filters = [
          only ? `tema ${topicLabel(only)}` : '',
          key ? `etiqueta «${label?.trim()}»` : '',
          text?.trim() ? `texto «${text.trim()}»` : '',
          important === true ? 'importantes' : important === false ? 'no importantes' : '',
          until ? `con fecha hasta el ${until}` : '',
        ].filter(Boolean)
        const blocks: string[] = filters.length > 0 ? [`Filtro: ${filters.join(' · ')}`] : []
        const lines = (list: Task[], withTopic: boolean) =>
          list.flatMap((task) => {
            const line = taskLine(task, now, withTopic)
            return task.notes ? [line, `  notas: ${notesPreview(task.notes)}`] : [line]
          })
        const visible = new Set(shown.map((task) => task.id))
        const shownPending = pending.filter((task) => visible.has(task.id))
        const shownDone = done.filter((task) => visible.has(task.id))

        if (status !== 'done') {
          if (pending.length === 0) {
            blocks.push(filters.length > 0 ? 'Nada pendiente con ese filtro.' : 'Nada pendiente.')
          } else if (only) {
            blocks.push(
              [`Pendientes (${pending.length})`, ...lines(shownPending, false)].join('\n'),
            )
          } else {
            blocks.push(`Pendientes (${pending.length})`)
            for (const { id, label: name } of TOPICS) {
              const mine = shownPending.filter((task) => task.topic === id)
              if (mine.length > 0) blocks.push([name, ...lines(mine, false)].join('\n'))
            }
          }
        }
        if (status !== 'pending') {
          if (done.length === 0) {
            blocks.push(filters.length > 0 ? 'Nada hecho con ese filtro.' : 'Nada hecho todavía.')
          } else if (shownDone.length > 0) {
            blocks.push([`Hechos (${done.length})`, ...lines(shownDone, true)].join('\n'))
          }
        }
        if (all.length > shown.length) {
          blocks.push(
            `Se muestran ${shown.length} de ${all.length}: filtra por tema, etiqueta o texto para ver el resto.`,
          )
        }

        return result(blocks.join('\n\n'), {
          tasks: shown.map((task) => ({
            ...shortTask(task),
            notesPreview: notesPreview(task.notes),
          })),
          total: all.length,
        })
      }),
  )

  server.registerTool(
    'get_task',
    {
      title: 'Ver un pendiente',
      description:
        'Un pendiente entero: tema, fecha, importante, etiquetas, sus notas y quién lo apuntó y lo hizo, y cuándo. Se nombra por su número o por su título, entero o en parte.',
      inputSchema: z.object({ task: refInput }),
      outputSchema: fullTaskOutput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ task: ref }) =>
      guard('get_task', async () => {
        const current = await household()
        if (!current) return gone()
        const match = findTask(current.tasks, ref, (task) => task.doneAt === null)
        if (match.kind !== 'found') return failure(unresolvedText([{ ref: ref.trim(), match }]))
        const { task } = match
        const { now } = current
        const facts = [`Tema: ${topicLabel(task.topic)}`]
        facts.push(task.dueDate ? `Fecha: ${dateText(task.dueDate, now.today)}` : 'Sin fecha')
        if (task.important) facts.push('Importante')
        if (task.labels.length > 0) facts.push(`Etiquetas: ${task.labels.join(', ')}`)
        const created = `Apuntado${task.createdBy ? ` por ${task.createdBy}` : ''} el ${shortDay(task.createdAt, now.timeZone)}.`
        const state =
          task.doneAt === null
            ? 'Pendiente.'
            : `Hecho el ${shortDay(task.doneAt, now.timeZone)}${task.doneBy ? ` por ${task.doneBy}` : ''}.`
        const text = [
          named(task),
          facts.join(' · '),
          `${state} ${created}`,
          task.notes ? `Notas:\n${task.notes}` : 'Sin notas.',
        ].join('\n')
        return result(text, fullTask(task))
      }),
  )

  server.registerTool(
    'add_tasks',
    {
      title: 'Apuntar pendientes',
      description: `Apunta uno o varios pendientes (hasta ${MAX_TASKS_PER_REQUEST}). Título corto que empiece con un verbo; los detalles van en las notas. Indica siempre el tema (${TOPIC_NAMES}). Un título que ya está pendiente no se repite: responde con el que ya estaba.`,
      inputSchema: z.object({
        tasks: z
          .array(
            z.object({
              title: z
                .string()
                .max(400)
                .describe(
                  'Corto y empezando con un verbo: «Vender el carro». Hasta 120 caracteres.',
                ),
              topic: topicInput.optional(),
              notes: z
                .string()
                .max(8000)
                .optional()
                .describe('Detalles, enlaces y lo averiguado. Hasta 4000 caracteres.'),
              dueDate: z
                .string()
                .max(20)
                .optional()
                .describe(`${DATE_FORMAT}, solo si la persona la dice o se deduce sin duda.`),
              labels: labelsInput.optional(),
              important: z
                .boolean()
                .optional()
                .describe('Solo si la persona lo dice o si bloquea la mudanza.'),
            }),
          )
          .min(1)
          .max(MAX_TASKS_PER_REQUEST),
      }),
      outputSchema: z.object({
        results: z.array(taskOutput.extend({ outcome: z.enum(['added', 'unchanged']) })),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ tasks: inputs }) =>
      guard('add_tasks', async () => {
        const entries: NewTaskInput[] = []
        for (const input of inputs) {
          const topic = topicOf(input.topic)
          if (topic === 'unknown') return unknownTopic(input.topic ?? '')
          const dueDate = dayOf(input.dueDate)
          if (dueDate === 'invalid') return failure(`No se apuntó nada: ${DATE_ERROR}`)
          entries.push({
            title: input.title,
            topic,
            notes: input.notes,
            dueDate,
            labels: input.labels,
            important: input.important,
          })
        }
        const body = addTasksBodySchema.safeParse({ tasks: entries })
        if (!body.success) return failure(`No se apuntó nada: ${issues(body.error)}`)
        // Its clock, to say what each date means («Mañana», «vie 11 dic»).
        const current = await household()
        if (!current) return gone()
        const added = await tasks.add(user.householdId, user.id, body.data.tasks)
        if (added === null) return gone()
        if (added === 'too_many_tasks') {
          return failure(
            `El hogar ya tiene ${MAX_TASKS_PER_HOUSEHOLD} pendientes contando los hechos: no se apuntó nada. Hay que borrar lo que ya no sirva.`,
          )
        }
        const text = added.results
          .map(
            ({ task, outcome }) =>
              `${outcome === 'added' ? 'Apuntado' : 'Ya estaba pendiente'}: ${taskFacts(task, current.now)}`,
          )
          .join('\n')
        return result(text, {
          results: added.results.map(({ task, outcome }) => ({ ...shortTask(task), outcome })),
        })
      }),
  )

  server.registerTool(
    'update_task',
    {
      title: 'Cambiar un pendiente',
      description:
        'Cambia el título, el tema, la fecha (null la quita), las etiquetas (las que quedan; [] las quita) o si es importante; reemplaza las notas (notes) o les añade un párrafo al final (appendNotes). Solo cambia lo que se indica. Para marcarlo como hecho, complete_tasks.',
      inputSchema: z.object({
        task: refInput,
        title: z.string().max(400).optional(),
        topic: topicInput.optional(),
        dueDate: z
          .string()
          .max(20)
          .nullable()
          .optional()
          .describe(`${DATE_FORMAT}, o null para quitarla.`),
        labels: labelsInput.optional(),
        important: z.boolean().optional(),
        notes: z.string().max(8000).optional().describe('Reemplaza las notas enteras.'),
        appendNotes: z
          .string()
          .max(8000)
          .optional()
          .describe('Un párrafo que se añade al final de las notas.'),
      }),
      outputSchema: fullTaskOutput,
      // It can replace the title, the notes or the labels: that is not undone.
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async ({ task: ref, title, topic, dueDate, labels, important, notes, appendNotes }) =>
      guard('update_task', async () => {
        if (
          [title, topic, dueDate, labels, important, notes, appendNotes].every(
            (value) => value === undefined,
          )
        ) {
          return failure(
            'Di qué cambiar: title, topic, dueDate, labels, important, notes o appendNotes.',
          )
        }
        const newTopic = topicOf(topic)
        if (newTopic === 'unknown') return unknownTopic(topic ?? '')
        const due = dueDate === null ? null : dayOf(dueDate)
        if (due === 'invalid') return failure(DATE_ERROR)
        const patch = taskPatchSchema.safeParse({
          title,
          topic: newTopic,
          dueDate: dueDate === undefined || dueDate?.trim() === '' ? undefined : due,
          labels,
          important,
          notes,
        })
        if (!patch.success) return failure(`No se cambió nada: ${issues(patch.error)}`)
        const extra =
          appendNotes === undefined ? undefined : taskPatchSchema.safeParse({ notes: appendNotes })
        if (extra && !extra.success) return failure(`No se cambió nada: ${issues(extra.error)}`)

        const current = await household()
        if (!current) return gone()
        const match = findTask(current.tasks, ref, (task) => task.doneAt === null)
        if (match.kind !== 'found') return failure(unresolvedText([{ ref: ref.trim(), match }]))

        const changed = await tasks.update(user.householdId, user.id, match.task.id, {
          ...patch.data,
          appendNotes: extra?.data.notes,
        })
        if (changed === null) return failure(`${named(match.task)} ya no está: alguien lo borró.`)
        if (changed === 'notes_too_long') {
          return failure(
            'No se cambió nada: las notas pasarían de 4000 caracteres. Resume lo que añades, o reescríbelas enteras con notes.',
          )
        }
        if (changed === 'title_taken') {
          const key = titleKey(patch.data.title ?? match.task.title)
          const other = current.tasks.find(
            (task) =>
              task.doneAt === null && task.id !== match.task.id && titleKey(task.title) === key,
          )
          return failure(
            `No se cambió nada: ya hay un pendiente con ese título${other ? ` (${named(other)})` : ''}.`,
          )
        }
        const { task } = changed
        return result(`Listo:\n${taskLine(task, current.now)}`, fullTask(task))
      }),
  )

  server.registerTool(
    'complete_tasks',
    {
      title: 'Marcar como hechos',
      description:
        'Marca pendientes como hechos (se quedan como registro), o los devuelve a pendientes con done: false. Se nombran por su número o su título; si uno no aparece o coincide con varios, no cambia ninguno y la respuesta dice cuáles, con los candidatos.',
      inputSchema: z.object({
        tasks: refsInput,
        done: z
          .boolean()
          .optional()
          .describe('true (por defecto): hecho; false: vuelve a pendientes.'),
      }),
      outputSchema: z.object({ changed: z.array(taskOutput), unchanged: z.array(taskOutput) }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ tasks: refs, done = true }) =>
      guard('complete_tasks', async () => {
        const outcome = await tasks.completeByRef(user.householdId, user.id, refs, done)
        if (outcome === null) return gone()
        if (outcome.kind === 'unresolved') {
          return failure(`No se cambió nada.\n${unresolvedText(outcome.unresolved)}`)
        }
        if (outcome.kind === 'title_taken') {
          return failure(
            `No se cambió nada: ${named(outcome.task)} no puede volver a pendientes porque ya está pendiente ${named(outcome.pending)}.`,
          )
        }
        const lines = [
          ...outcome.changed.map(
            (task) => `${done ? 'Hecho' : 'De vuelta a pendientes'}: ${named(task)}`,
          ),
          ...outcome.unchanged.map(
            (task) => `${done ? 'Ya estaba hecho' : 'Ya estaba pendiente'}: ${named(task)}`,
          ),
        ]
        return result(lines.join('\n'), {
          changed: outcome.changed.map(shortTask),
          unchanged: outcome.unchanged.map(shortTask),
        })
      }),
  )

  server.registerTool(
    'remove_tasks',
    {
      title: 'Borrar pendientes',
      description:
        'Borra pendientes de la lista. Solo para lo que la persona pide quitar: lo hecho se marca con complete_tasks. Si uno no aparece o coincide con varios, no se borra ninguno y la respuesta dice cuáles, con los candidatos.',
      inputSchema: z.object({ tasks: refsInput }),
      outputSchema: z.object({ removed: z.array(taskOutput) }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ tasks: refs }) =>
      guard('remove_tasks', async () => {
        const outcome = await tasks.removeByRef(user.householdId, refs)
        if (outcome === null) return gone()
        if (outcome.kind === 'unresolved') {
          return failure(`No se borró nada.\n${unresolvedText(outcome.unresolved)}`)
        }
        return result(outcome.removed.map((task) => `Borrado: ${named(task)}`).join('\n'), {
          removed: outcome.removed.map(shortTask),
        })
      }),
  )

  server.registerTool(
    'update_move',
    {
      title: 'Cambiar la mudanza',
      description:
        'La fecha de la mudanza (null la quita) y «Sobre la mudanza», el contexto del hogar que lees en get_overview: context lo reemplaza entero, appendContext le añade un párrafo al final. Hasta 4000 caracteres.',
      inputSchema: z.object({
        moveDate: z
          .string()
          .max(20)
          .nullable()
          .optional()
          .describe(`${DATE_FORMAT}, o null para quitarla.`),
        context: z.string().max(8000).optional().describe('Reemplaza «Sobre la mudanza» entero.'),
        appendContext: z
          .string()
          .max(8000)
          .optional()
          .describe('Un párrafo que se añade al final de «Sobre la mudanza».'),
      }),
      outputSchema: z.object({ move: moveOutput }),
      // context replaces «Sobre la mudanza» whole, and null takes the date away.
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async ({ moveDate, context, appendContext }) =>
      guard('update_move', async () => {
        if ([moveDate, context, appendContext].every((value) => value === undefined)) {
          return failure('Di qué cambiar: moveDate, context o appendContext.')
        }
        const date = moveDate === null ? null : dayOf(moveDate)
        if (date === 'invalid') return failure(DATE_ERROR)
        const patch = householdPatchSchema.safeParse({ moveDate: date, context })
        if (!patch.success) return failure(`No se cambió nada: ${issues(patch.error)}`)
        const extra =
          appendContext === undefined
            ? undefined
            : householdPatchSchema.safeParse({ context: appendContext })
        if (extra && !extra.success) return failure(`No se cambió nada: ${issues(extra.error)}`)

        const changed = await households.update(user.householdId, {
          ...patch.data,
          appendContext: extra?.data.context,
        })
        if (changed === null) return gone()
        if (changed === 'context_too_long') {
          return failure(
            'No se cambió nada: «Sobre la mudanza» pasaría de 4000 caracteres. Resume lo que añades, o reescríbelo entero con context.',
          )
        }
        const today = todayIn(changed.household.timezone, deps.now())
        const { moveDate: day, context: text } = changed.household
        return result(moveText(day, text, today), { move: moveData(day, text, today) })
      }),
  )

  return server
}
