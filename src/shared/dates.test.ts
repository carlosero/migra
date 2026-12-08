import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addDays,
  calendarDay,
  countdown,
  dateGroup,
  dayOfWeek,
  daysBetween,
  dueLabel,
  longDay,
  shortDay,
  todayIn,
} from './dates'

// Monday.
const TODAY = '2026-12-07'

describe('shortDay', () => {
  it.each([
    ['2026-12-03T15:00:00.000Z', 'UTC', '3 dic'],
    ['2026-12-04T02:00:00.000Z', 'America/Bogota', '3 dic'],
    ['2026-12-31T23:30:00.000Z', 'Europe/Madrid', '1 ene'],
    ['2027-01-01T03:00:00.000Z', 'America/Lima', '31 dic'],
    ['2026-12-03T15:00:00.000Z', 'Marte/Olimpo', '3 dic'],
    ['2026-12-07T10:30:00.000Z', 'Pacific/Kiritimati', '8 dic'],
    ['2026-12-07T10:30:00.000Z', 'Pacific/Pago_Pago', '6 dic'],
    ['2026-07-15T22:30:00.000Z', 'Europe/Madrid', '16 jul'],
  ])('%s in %s is «%s»', (iso, zone, expected) => {
    expect(shortDay(iso, zone)).toBe(expected)
  })
})

describe('todayIn', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['2026-12-06T23:30:00.000Z', 'UTC', '2026-12-06'],
    ['2026-12-06T23:30:00.000Z', 'Asia/Tokyo', '2026-12-07'],
    ['2026-12-06T23:30:00.000Z', 'Europe/Madrid', '2026-12-07'],
    ['2026-12-06T23:30:00.000Z', 'America/Lima', '2026-12-06'],
    ['2026-12-06T23:30:00.000Z', 'Pacific/Kiritimati', '2026-12-07'],
    ['2026-12-06T23:30:00.000Z', 'Pacific/Pago_Pago', '2026-12-06'],
    // Three days at once.
    ['2026-12-07T10:30:00.000Z', 'Pacific/Kiritimati', '2026-12-08'],
    ['2026-12-07T10:30:00.000Z', 'UTC', '2026-12-07'],
    ['2026-12-07T10:30:00.000Z', 'Pacific/Pago_Pago', '2026-12-06'],
    // Around midnight.
    ['2026-12-06T22:59:59.000Z', 'Europe/Madrid', '2026-12-06'],
    ['2026-12-06T23:00:00.000Z', 'Europe/Madrid', '2026-12-07'],
    ['2026-12-07T04:59:59.000Z', 'America/Lima', '2026-12-06'],
    ['2026-12-07T05:00:00.000Z', 'America/Lima', '2026-12-07'],
    ['2026-12-06T14:59:59.000Z', 'Asia/Tokyo', '2026-12-06'],
    ['2026-12-06T15:00:00.000Z', 'Asia/Tokyo', '2026-12-07'],
    // Summer time (+2) and the change of year.
    ['2026-07-15T22:30:00.000Z', 'Europe/Madrid', '2026-07-16'],
    ['2026-12-31T15:00:00.000Z', 'Asia/Tokyo', '2027-01-01'],
    ['2027-01-01T03:00:00.000Z', 'America/Lima', '2026-12-31'],
    // A zone that does not exist is UTC.
    ['2026-12-06T23:30:00.000Z', 'Marte/Olimpo', '2026-12-06'],
    ['2026-12-06T23:30:00.000Z', '', '2026-12-06'],
  ])('at %s in «%s» it is %s', (iso, zone, expected) => {
    expect(todayIn(zone, Date.parse(iso))).toBe(expected)
  })

  it('uses the current moment when not given one', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-07T10:30:00.000Z'))
    expect(todayIn('UTC')).toBe('2026-12-07')
    expect(todayIn('Pacific/Kiritimati')).toBe('2026-12-08')
    expect(todayIn('Pacific/Pago_Pago')).toBe('2026-12-06')
  })
})

describe('calendarDay', () => {
  it.each([
    [2026, 12, 7, '2026-12-07'],
    [2027, 1, 15, '2027-01-15'],
    [2026, 4, 30, '2026-04-30'],
    [2028, 2, 29, '2028-02-29'],
    [2000, 2, 29, '2000-02-29'],
    [999, 1, 1, '0999-01-01'],
    [2027, 2, 29, null],
    [2100, 2, 29, null],
    [2026, 2, 30, null],
    [2026, 2, 31, null],
    [2026, 4, 31, null],
    [2026, 1, 32, null],
    [2026, 1, 0, null],
    [2026, 0, 1, null],
    [2026, 13, 1, null],
    [2026, 1, 1.5, null],
    [0, 1, 1, null],
    [10000, 1, 1, null],
  ])('%i-%i-%s is %s', (year, month, day, expected) => {
    expect(calendarDay(year, month, day)).toBe(expected)
  })
})

describe('addDays', () => {
  it.each([
    ['2026-12-07', 0, '2026-12-07'],
    ['2026-12-07', 1, '2026-12-08'],
    ['2026-12-07', -1, '2026-12-06'],
    ['2026-12-31', 1, '2027-01-01'],
    ['2027-01-01', -1, '2026-12-31'],
    ['2028-02-28', 1, '2028-02-29'],
    ['2027-02-28', 1, '2027-03-01'],
    ['2100-02-28', 1, '2100-03-01'],
    ['2000-02-28', 1, '2000-02-29'],
    ['2026-12-07', 84, '2027-03-01'],
    ['2026-12-07', 365, '2027-12-07'],
    ['2026-12-07', -365, '2025-12-07'],
    // Days have no hours: a change of time changes nothing.
    ['2026-03-28', 2, '2026-03-30'],
    ['2026-10-24', 2, '2026-10-26'],
  ])('%s + %i is %s', (day, days, expected) => {
    expect(addDays(day, days)).toBe(expected)
  })
})

describe('daysBetween', () => {
  it.each([
    ['2026-12-07', '2026-12-07', 0],
    ['2026-12-07', '2026-12-08', 1],
    ['2026-12-08', '2026-12-07', -1],
    ['2026-12-07', '2027-03-01', 84],
    ['2026-12-07', '2027-06-08', 183],
    ['2026-12-07', '2028-01-14', 403],
    ['2026-06-07', '2026-12-07', 183],
    ['2027-01-01', '2028-01-01', 365],
    ['2028-01-01', '2029-01-01', 366],
    ['2026-03-28', '2026-03-30', 2],
    ['2026-10-24', '2026-10-26', 2],
  ])('from %s to %s there are %i', (from, to, expected) => {
    expect(daysBetween(from, to)).toBe(expected)
  })
})

describe('dayOfWeek', () => {
  it.each([
    ['2026-12-13', 0],
    ['2026-12-07', 1],
    ['2026-12-15', 2],
    ['2026-12-30', 3],
    ['2026-12-10', 4],
    ['2027-01-15', 5],
    ['2026-12-12', 6],
    ['2028-02-29', 2],
  ])('%s is day %i', (day, expected) => {
    expect(dayOfWeek(day)).toBe(expected)
  })
})

describe('dueLabel', () => {
  it.each([
    ['2026-12-07', 'Hoy'],
    ['2026-12-08', 'Mañana'],
    ['2026-12-09', 'mié 9 dic'],
    ['2026-12-10', 'jue 10 dic'],
    ['2026-12-11', 'vie 11 dic'],
    ['2026-12-12', 'sáb 12 dic'],
    ['2026-12-13', 'dom 13 dic'],
    ['2026-12-14', 'lun 14 dic'],
    ['2026-12-15', 'mar 15 dic'],
    ['2027-01-15', 'vie 15 ene'],
    ['2027-03-01', 'lun 1 mar'],
    // With the year from 184 days away.
    ['2027-06-08', 'mar 8 jun'],
    ['2027-06-09', 'mié 9 jun 2027'],
    ['2028-01-14', 'vie 14 ene 2028'],
    // Overdue: no weekday, and the year from 184 days ago.
    ['2026-12-06', 'Atrasado · 6 dic'],
    ['2026-12-05', 'Atrasado · 5 dic'],
    ['2026-06-07', 'Atrasado · 7 jun'],
    ['2026-06-06', 'Atrasado · 6 jun 2026'],
    ['2025-12-07', 'Atrasado · 7 dic 2025'],
  ])('%s is «%s» on Monday 2026-12-07', (due, expected) => {
    expect(dueLabel(due, TODAY)).toBe(expected)
  })

  it.each([
    ['2027-01-04', 'lun 4 ene'],
    ['2027-02-01', 'lun 1 feb'],
    ['2027-03-01', 'lun 1 mar'],
    ['2027-04-01', 'jue 1 abr'],
    ['2027-05-01', 'sáb 1 may'],
    ['2027-06-01', 'mar 1 jun'],
    ['2027-07-01', 'jue 1 jul'],
    ['2027-08-01', 'dom 1 ago 2027'],
    ['2027-09-01', 'mié 1 sep 2027'],
    ['2027-10-01', 'vie 1 oct 2027'],
    ['2027-11-01', 'lun 1 nov 2027'],
    ['2027-12-01', 'mié 1 dic 2027'],
  ])('%s is «%s» on 2027-01-01', (due, expected) => {
    expect(dueLabel(due, '2027-01-01')).toBe(expected)
  })
})

describe('dateGroup', () => {
  it.each([
    [null, TODAY, 'none'],
    // Monday: the week goes from tomorrow to Sunday.
    ['2025-01-01', TODAY, 'overdue'],
    ['2026-12-06', TODAY, 'overdue'],
    ['2026-12-07', TODAY, 'today'],
    ['2026-12-08', TODAY, 'week'],
    ['2026-12-11', TODAY, 'week'],
    ['2026-12-13', TODAY, 'week'],
    ['2026-12-14', TODAY, 'later'],
    ['2027-03-01', TODAY, 'later'],
    // Saturday: only Sunday is left.
    ['2026-12-13', '2026-12-12', 'week'],
    ['2026-12-14', '2026-12-12', 'later'],
    // Sunday: the week is over, tomorrow is later.
    ['2026-12-12', '2026-12-13', 'overdue'],
    ['2026-12-13', '2026-12-13', 'today'],
    ['2026-12-14', '2026-12-13', 'later'],
    // Wednesday, with the change of year inside the week.
    ['2026-12-31', '2026-12-30', 'week'],
    ['2027-01-03', '2026-12-30', 'week'],
    ['2027-01-04', '2026-12-30', 'later'],
  ])('%s on %s is %s', (due, today, expected) => {
    expect(dateGroup(due, today)).toBe(expected)
  })
})

describe('longDay', () => {
  it.each([
    ['2027-03-01', 'lun 1 mar 2027'],
    ['2026-12-07', 'lun 7 dic 2026'],
    ['2026-12-13', 'dom 13 dic 2026'],
    ['2028-02-29', 'mar 29 feb 2028'],
  ])('%s is «%s»', (day, expected) => {
    expect(longDay(day)).toBe(expected)
  })
})

describe('countdown', () => {
  it.each([
    [null, null],
    ['2026-12-07', 'Es hoy'],
    ['2026-12-08', 'Falta 1 día'],
    ['2026-12-09', 'Faltan 2 días'],
    ['2027-03-01', 'Faltan 84 días'],
    ['2029-12-07', 'Faltan 1096 días'],
    ['2026-12-06', null],
    ['2025-01-01', null],
  ])('a move on %s says %s on 2026-12-07', (moveDate, expected) => {
    expect(countdown(moveDate, TODAY)).toBe(expected)
  })
})
