import { formatTimestampInTimeZone, todayInTimeZone } from './timezones.ts'
import type { DateFormat, ISODate, ReminderDto, WeekStartDay } from './types'

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const

const WEEKDAY_SHORT_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export const WEEKDAYS_SUNDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

export function getWeekdays(weekStartDay: WeekStartDay = 'monday'): readonly string[] {
  return weekStartDay === 'sunday' ? WEEKDAYS_SUNDAY : WEEKDAYS
}

export interface ProgressMonthGroup {
  monthKey: string
  label: string
  dates: ISODate[]
}

export interface MonthCalendarLayout {
  leading: number
  dates: ISODate[]
}

export function parseIsoDate(value: ISODate): Date {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day))
}

export function toIsoDate(date: Date): ISODate {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function todayIsoDate(timeZone?: string): ISODate {
  return todayInTimeZone(timeZone)
}

export function addDays(date: ISODate, days: number): ISODate {
  const parsed = parseIsoDate(date)
  parsed.setUTCDate(parsed.getUTCDate() + days)
  return toIsoDate(parsed)
}

export function shiftMonth(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split('-').map(Number)
  const next = new Date(Date.UTC(year, month - 1 + delta, 1))
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`
}

export function getMonthCalendarLayout(
  monthKey: string,
  weekStartDay: WeekStartDay = 'monday',
): MonthCalendarLayout {
  const [year, monthNumber] = monthKey.split('-').map(Number)
  const monthIndex = monthNumber - 1
  const firstDow = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay()
  const leading = weekStartDay === 'sunday' ? firstDow : (firstDow || 7) - 1
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
  const dates = Array.from({ length: daysInMonth }, (_, index) => `${monthKey}-${String(index + 1).padStart(2, '0')}`)
  return { leading, dates }
}

export function formatMonthLabel(monthKey: string) {
  const [year, month] = monthKey.split('-')
  const monthIndex = Number(month) - 1
  const monthName = MONTH_NAMES[monthIndex]
  return monthName ? `${monthName} ${year}` : monthKey
}

export function formatMonthDay(date: ISODate, format: DateFormat = 'en-short') {
  const [, month, day] = date.split('-')
  if (!month || !day) return date
  if (format === 'iso') return `${month}-${day}`
  if (format === 'slash') return `${month}/${day}`
  const monthName = MONTH_SHORT_NAMES[Number(month) - 1]
  return monthName ? `${monthName} ${Number(day)}` : date
}

export function formatFullDate(date: ISODate, format: DateFormat = 'en-short') {
  const [year, month, day] = date.split('-')
  if (!year || !month || !day) return date
  if (format === 'iso') return `${year}-${month}-${day}`
  if (format === 'slash') return `${year}/${month}/${day}`
  const monthName = MONTH_SHORT_NAMES[Number(month) - 1]
  return monthName ? `${monthName} ${Number(day)}, ${year}` : date
}

export function formatWeekdayShort(date: ISODate) {
  return WEEKDAY_SHORT_NAMES[parseIsoDate(date).getUTCDay()]
}

export function getWeekStart(date: ISODate, weekStartDay: WeekStartDay = 'monday'): ISODate {
  const parsed = parseIsoDate(date)
  if (weekStartDay === 'sunday') {
    parsed.setUTCDate(parsed.getUTCDate() - parsed.getUTCDay())
    return toIsoDate(parsed)
  }
  const day = parsed.getUTCDay() || 7
  parsed.setUTCDate(parsed.getUTCDate() - day + 1)
  return toIsoDate(parsed)
}

export function groupProgressDatesByMonth(dates: ISODate[]): ProgressMonthGroup[] {
  const unique = Array.from(new Set(dates)).sort()
  const grouped = new Map<string, ISODate[]>()
  for (const date of unique) {
    const monthKey = date.slice(0, 7)
    const bucket = grouped.get(monthKey)
    if (bucket) bucket.push(date)
    else grouped.set(monthKey, [date])
  }
  return Array.from(grouped.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([monthKey, monthDates]) => ({
      monthKey,
      label: formatMonthLabel(monthKey),
      dates: monthDates,
    }))
}

export function formatShortDate(date: ISODate, format: DateFormat = 'en-short') {
  if (format === 'iso') return date.slice(5)
  return date.slice(5).replace('-', '/')
}

export function formatWeekRange(weekStart: ISODate, weekEnd: ISODate, format: DateFormat = 'en-short') {
  const startYear = weekStart.slice(0, 4)
  const endYear = weekEnd.slice(0, 4)
  if (format === 'iso' || format === 'slash') {
    return `${formatFullDate(weekStart, format)} – ${formatFullDate(weekEnd, format)}`
  }
  if (startYear !== endYear) {
    return `${formatFullDate(weekStart, format)} – ${formatFullDate(weekEnd, format)}`
  }
  return `${formatMonthDay(weekStart, format)} – ${formatMonthDay(weekEnd, format)}, ${startYear}`
}

export function formatDateRangeLabel(startDate: ISODate, endDate: ISODate, format: DateFormat = 'en-short') {
  if (startDate === endDate) return formatFullDate(startDate, format)
  return formatWeekRange(startDate, endDate, format)
}

export function formatTrashTimestamp(isoString: string, format: DateFormat = 'en-short', timeZone?: string) {
  return formatTimestampInTimeZone(isoString, format, timeZone)
}

export function isWeekendDate(value: ISODate) {
  const day = parseIsoDate(value).getUTCDay()
  return day === 0 || day === 6
}

export function daysBetween(fromIso: ISODate, toIso: ISODate): number {
  const from = parseIsoDate(fromIso)
  const to = parseIsoDate(toIso)
  return Math.round((to.getTime() - from.getTime()) / 86_400_000)
}

export function getRecentWeekStarts(today: ISODate, windowDays: number): ISODate[] {
  const count = Math.max(1, Math.floor(windowDays))
  const startDate = addDays(today, -(count - 1))
  const firstWeekStart = getWeekStart(startDate, 'monday')
  const lastWeekStart = getWeekStart(today, 'monday')
  const starts: ISODate[] = []
  let cursor = firstWeekStart
  while (cursor <= lastWeekStart) {
    starts.push(cursor)
    cursor = addDays(cursor, 7)
  }
  return starts
}

export interface ReminderCompletionTiming {
  label: string
  shortLabel: string
  tone: 'on-time' | 'early' | 'late'
  deltaDays: number
}

export function describeReminderCompletionTiming(
  reminder: Pick<ReminderDto, 'status' | 'scheduledDate' | 'completedDate'>,
): ReminderCompletionTiming | null {
  if (reminder.status !== 'completed' || !reminder.completedDate) return null
  const deltaDays = daysBetween(reminder.scheduledDate, reminder.completedDate)
  if (deltaDays === 0) {
    return {
      label: 'Completed on time',
      shortLabel: 'On time',
      tone: 'on-time',
      deltaDays: 0,
    }
  }
  if (deltaDays < 0) {
    const days = Math.abs(deltaDays)
    return {
      label: `Completed ${days} ${days === 1 ? 'day' : 'days'} early`,
      shortLabel: `${days}d early`,
      tone: 'early',
      deltaDays,
    }
  }
  return {
    label: `Completed ${deltaDays} ${deltaDays === 1 ? 'day' : 'days'} late`,
    shortLabel: `${deltaDays}d late`,
    tone: 'late',
    deltaDays,
  }
}

export function formatOverdueDuration(scheduledDate: ISODate, today: ISODate): string {
  const days = daysBetween(scheduledDate, today)
  if (days <= 0) return 'Due today'
  return `${days} ${days === 1 ? 'day' : 'days'} overdue`
}
