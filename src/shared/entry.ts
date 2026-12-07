// How «Añadir…» is read: one task per line, with its #labels and a date at the end.
import { addDays, calendarDay, dayOfWeek } from './dates'
import { cleanLabels } from './labels'
import { cleanTitle } from './task'
import { collapse, titleKey } from './text'

/** What one line of «Añadir…» says. */
export interface ParsedEntry {
  /** As cleanTitle leaves it: single spaces, the first letter in capitals, at most 120. */
  title: string
  /** The #labels found, through cleanLabels with the household's. */
  labels: string[]
  /** 'YYYY-MM-DD', when the line ends with a date. */
  dueDate: string | null
}

/** A bullet or a box at the start of a line: «-», «*», «•», «–», «1.», «1)», «[ ]», «[x]». */
const BULLET = /^\s*(?:[-*•–]\s+|\d{1,3}[.)]\s+|\[[ xX]?\]\s*)/

function withoutBullets(line: string): string {
  let text = line
  // «- [ ] Algo»: a bullet and a box.
  for (let i = 0; i < 2; i++) text = text.replace(BULLET, '')
  return text
}

function lines(text: string): string[] {
  return text.split(/\r\n?|\n/).map(withoutBullets)
}

/** The titles written, one per line, clean; lines without a letter or digit are left out. */
export function splitEntries(text: string): string[] {
  return lines(text)
    .map((line) => cleanTitle(line))
    .filter((title) => titleKey(title).length > 0)
}

/**
 * A #label: «#» at the start or after a space (a link's #fragment is not one),
 * then letters, digits, «_», «-» and «.». It needs a letter: #12 is a task's number.
 */
const LABEL = /(^|\s)#([\p{L}\p{M}\p{N}_.-]+)/gu

/** What a cut can leave hanging: «Llamar al banco, [mañana]», «[#urgente]: llamar». */
const DANGLING_START = /^[\s,;:]+/
const DANGLING_END = /[\s,;:–—-]+$/

// Dates are read in lowercase and without accents (see fold).
const RELATIVE_DAYS = new Map([
  ['hoy', 0],
  ['manana', 1],
  ['pasado manana', 2],
])
/** In the order of dayOfWeek: 0 is Sunday. */
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']
/** By month: its name and abbreviations. */
const MONTHS = [
  ['enero', 'ene'],
  ['febrero', 'feb'],
  ['marzo', 'mar'],
  ['abril', 'abr'],
  ['mayo', 'may'],
  ['junio', 'jun'],
  ['julio', 'jul'],
  ['agosto', 'ago'],
  ['septiembre', 'setiembre', 'sept', 'sep'],
  ['octubre', 'oct'],
  ['noviembre', 'nov'],
  ['diciembre', 'dic'],
]

/**
 * A date at the end, with what may come before it: «para el», «para», «antes
 * del», «hasta el» or «el». Being anchored at the end, the match that starts
 * first is the longest one («pasado mañana», not «mañana»).
 */
const DATE_AT_END = new RegExp(
  [
    '(?:^| )(?:(?:para el|para|antes del|hasta el|el) )?(?:',
    // hoy, mañana, pasado mañana
    `(?<relative>${[...RELATIVE_DAYS.keys()].join('|')})`,
    // lunes, este lunes, próximo lunes
    `|(?:(?:este|proximo) )?(?<weekday>${WEEKDAYS.join('|')})`,
    // 15/1, 15/1/28, 15/1/2028
    '|(?<day>\\d{1,2})/(?<month>\\d{1,2})(?:/(?<year>\\d{2}|[1-9]\\d{3}))?',
    // 15 de enero, 15 ene, 15 de enero de 2028, 15 ene. 2028
    `|(?<nameDay>\\d{1,2}) (?:de )?(?<monthName>${MONTHS.flat().join('|')})\\.?`,
    '(?: (?:del? )?(?<nameYear>[1-9]\\d{3}))?',
    // A period after it ends the sentence.
    ')(?<dots>\\.*)$',
  ].join(''),
  'u',
)

/**
 * A date right after one of these words belongs to the title, which would be
 * left hanging without it: «la cuota del 20 de febrero», «hoy o mañana».
 */
const LINKING_WORDS = new Set([
  'a',
  'al',
  'con',
  'de',
  'del',
  'desde',
  'e',
  'en',
  'entre',
  'hasta',
  'o',
  'por',
  'que',
  'sin',
  'u',
  'y',
])

/** Lowercase and without accents, to read dates: «MAÑANA» → «manana». */
function fold(word: string): string {
  const folded = word
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
  // A word that would be left empty stays, so the words still line up.
  return folded === '' ? word : folded
}

/** A day and a month: in its year or, without one, the next time it comes (today too). */
function dayOf(day: number, month: number, year: number | null, today: string): string | null {
  if (year !== null) return calendarDay(year, month, day)
  // 29/2 waits for the next leap year: at most 8 years (from 2096 to 2104).
  const thisYear = Number(today.slice(0, 4))
  for (let next = thisYear; next <= thisYear + 8; next++) {
    const date = calendarDay(next, month, day)
    if (date !== null && date >= today) return date
  }
  return null
}

/** The day a date written means; null if the calendar does not have it (31/2). */
function dateOf(groups: Record<string, string | undefined>, today: string): string | null {
  const { relative, weekday, day, month, year, nameDay, monthName, nameYear } = groups
  if (relative !== undefined) return addDays(today, RELATIVE_DAYS.get(relative) ?? 0)
  if (weekday !== undefined) {
    // Always the next one: «el lunes», said on a Monday, is next week's.
    const ahead = (WEEKDAYS.indexOf(weekday) - dayOfWeek(today) + 7) % 7
    return addDays(today, ahead === 0 ? 7 : ahead)
  }
  if (day !== undefined && month !== undefined) {
    let fullYear: number | null = null
    if (year !== undefined) fullYear = year.length === 2 ? 2000 + Number(year) : Number(year)
    return dayOf(Number(day), Number(month), fullYear, today)
  }
  if (nameDay !== undefined && monthName !== undefined) {
    const number = MONTHS.findIndex((names) => names.includes(monthName)) + 1
    return dayOf(Number(nameDay), number, nameYear === undefined ? null : Number(nameYear), today)
  }
  return null
}

/** The date at the end of a line (with single spaces), and the line without it. */
function takeDate(text: string, today: string): { title: string; dueDate: string | null } {
  const words = text.split(' ')
  const match = DATE_AT_END.exec(words.map(fold).join(' '))
  const dueDate = match?.groups ? dateOf(match.groups, today) : null
  // An impossible date (31/2) stays in the title.
  if (match === null || dueDate === null) return { title: text, dueDate: null }
  const title = words
    .slice(0, words.length - match[0].trim().split(' ').length)
    .join(' ')
    .replace(DANGLING_END, '')
  // With nothing else, the date is the title: «Mañana».
  if (titleKey(title) === '') return { title: text, dueDate: null }
  if (LINKING_WORDS.has(fold(title.split(' ').at(-1) ?? ''))) return { title: text, dueDate: null }
  return { title: title + (match.groups?.dots ?? ''), dueDate }
}

function parseLine(line: string, today: string, existingLabels: readonly string[]): ParsedEntry {
  const labels: string[] = []
  const rest = line.replace(LABEL, (found: string, space: string, body: string) => {
    if (!/\p{L}/u.test(body)) return found
    const label = body.replace(/\.+$/, '')
    labels.push(label)
    // It goes with the space before it; a period after it ends the sentence, and stays.
    return space === '' ? '' : body.slice(label.length)
  })
  const { title, dueDate } = takeDate(collapse(rest), today)
  return {
    title: cleanTitle(title.replace(DANGLING_START, '').replace(DANGLING_END, '')),
    labels: cleanLabels(labels, existingLabels),
    dueDate,
  }
}

/** One entry per non-empty line of «Añadir…», without bullets (as splitEntries). */
export function parseEntry(
  text: string,
  today: string,
  existingLabels: readonly string[] = [],
): ParsedEntry[] {
  // A label written in one line exists for the next ones: the first form wins.
  const known = [...existingLabels]
  const entries: ParsedEntry[] = []
  for (const line of lines(text)) {
    const entry = parseLine(line, today, known)
    if (titleKey(entry.title) === '') continue
    entries.push(entry)
    known.push(...entry.labels)
  }
  return entries
}
