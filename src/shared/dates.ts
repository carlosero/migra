// Days without time, as the household lives them (in its time zone).

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** The parts of a moment in a time zone; a zone that does not exist is UTC. */
function partsIn(iso: string, timeZone: string): { year: number; month: number; day: number } {
  const date = new Date(iso)
  let format: Intl.DateTimeFormat
  try {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    })
  } catch {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    })
  }
  const parts = Object.fromEntries(
    format.formatToParts(date).map((part) => [part.type, part.value]),
  )
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) }
}

/** «3 dic»: the day a moment falls on, in the household's time zone. */
export function shortDay(iso: string, timeZone: string): string {
  const { month, day } = partsIn(iso, timeZone)
  return `${day} ${MONTHS[month - 1]}`
}
