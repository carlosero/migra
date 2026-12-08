// Days without time, as the household lives them (in its time zone). A day is
// 'YYYY-MM-DD'; days are counted in UTC, where every day has 24 hours.

export type DateGroup = 'overdue' | 'today' | 'week' | 'later' | 'none'

const MS_PER_DAY = 86_400_000
/** Further away than this (about six months), a date says its year. */
const DAYS_WITHOUT_YEAR = 183
/** By `dayOfWeek`: 0 is Sunday. */
const WEEKDAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

const formats = new Map<string, Intl.DateTimeFormat>()

/** The calendar of a time zone; a zone that does not exist is UTC. */
function formatIn(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone)
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
      })
    } catch {
      return formatIn('UTC')
    }
    formats.set(timeZone, format)
  }
  return format
}

/** The day a moment falls on in a time zone. */
function partsIn(
  moment: number | string,
  timeZone: string,
): { year: number; month: number; day: number } {
  const parts = formatIn(timeZone).formatToParts(new Date(moment))
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((candidate) => candidate.type === type)?.value)
  return { year: part('year'), month: part('month'), day: part('day') }
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0')
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31
}

/** 'YYYY-MM-DD' of that day, or null when the calendar does not have it (31/2, 29/2/2027). */
export function calendarDay(year: number, month: number, day: number): string | null {
  if (![year, month, day].every(Number.isInteger)) return null
  if (year < 1 || year > 9999 || month < 1 || month > 12) return null
  if (day < 1 || day > daysInMonth(year, month)) return null
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`
}

/** Days since 1970-01-01 (setUTCFullYear, unlike Date.UTC, also takes years below 100). */
function dayNumber(day: string): number {
  const date = new Date(0)
  date.setUTCFullYear(
    Number(day.slice(0, 4)),
    Number(day.slice(5, 7)) - 1,
    Number(day.slice(8, 10)),
  )
  return Math.round(date.getTime() / MS_PER_DAY)
}

function fromDayNumber(days: number): string {
  const date = new Date(days * MS_PER_DAY)
  const year = date.getUTCFullYear()
  return `${pad(year, 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`
}

/** The day it is in a time zone: '2026-12-07'. A zone that does not exist is UTC. */
export function todayIn(timeZone: string, now: number = Date.now()): string {
  const { year, month, day } = partsIn(now, timeZone)
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`
}

/** The day `days` after (or before, if negative). */
export function addDays(day: string, days: number): string {
  return fromDayNumber(dayNumber(day) + days)
}

/** How many days from `from` to `to`: negative when `to` comes first. */
export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from)
}

/** 0 is Sunday, 1 Monday… 6 Saturday (as Date#getDay). */
export function dayOfWeek(day: string): number {
  return new Date(dayNumber(day) * MS_PER_DAY).getUTCDay()
}

/** «11 dic», and the year if asked: «14 ene 2028». */
function dayAndMonth(day: string, withYear: boolean): string {
  const text = `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1] ?? ''}`
  return withYear ? `${text} ${Number(day.slice(0, 4))}` : text
}

/**
 * A date as a row says it: «Hoy», «Mañana», «vie 11 dic», «vie 14 ene 2028»
 * (the year when it is more than 183 days away) or «Atrasado · 5 dic».
 */
export function dueLabel(due: string, today: string): string {
  const days = daysBetween(today, due)
  if (days === 0) return 'Hoy'
  if (days === 1) return 'Mañana'
  const date = dayAndMonth(due, Math.abs(days) > DAYS_WITHOUT_YEAR)
  if (days < 0) return `Atrasado · ${date}`
  return `${WEEKDAYS[dayOfWeek(due)] ?? ''} ${date}`
}

/**
 * Its group in «Por fecha». The week starts on Monday: «Esta semana» goes from
 * tomorrow to Sunday, so on a Sunday it is empty and tomorrow is «Más adelante».
 */
export function dateGroup(due: string | null, today: string): DateGroup {
  if (due === null) return 'none'
  const days = daysBetween(today, due)
  if (days < 0) return 'overdue'
  if (days === 0) return 'today'
  const untilSunday = (7 - dayOfWeek(today)) % 7
  return days <= untilSunday ? 'week' : 'later'
}

/** «lun 1 mar 2027»: a day with its weekday and year. */
export function longDay(day: string): string {
  return `${WEEKDAYS[dayOfWeek(day)] ?? ''} ${dayAndMonth(day, true)}`
}

/** «Faltan 84 días», «Falta 1 día», «Es hoy»; null without a date or once it has passed. */
export function countdown(moveDate: string | null, today: string): string | null {
  if (moveDate === null) return null
  const days = daysBetween(today, moveDate)
  if (days < 0) return null
  if (days === 0) return 'Es hoy'
  if (days === 1) return 'Falta 1 día'
  return `Faltan ${days} días`
}

/** «3 dic»: the day a moment falls on, in the household's time zone. */
export function shortDay(iso: string, timeZone: string): string {
  const { month, day } = partsIn(iso, timeZone)
  return `${day} ${MONTHS[month - 1] ?? ''}`
}
