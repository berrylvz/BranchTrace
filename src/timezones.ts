import type { DateFormat, ISODate } from './types'

export const SYSTEM_TIME_ZONE = 'system'

export const POPULAR_TIME_ZONES = [
  'UTC',
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Asia/Seoul',
  'Asia/Hong_Kong',
  'Asia/Taipei',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Zurich',
  'Europe/Moscow',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Sao_Paulo',
  'Australia/Sydney',
  'Pacific/Auckland',
] as const

const FALLBACK_TIME_ZONES = [
  ...POPULAR_TIME_ZONES,
  'Africa/Cairo',
  'Africa/Johannesburg',
  'Africa/Lagos',
  'America/Anchorage',
  'America/Argentina/Buenos_Aires',
  'America/Bogota',
  'America/Halifax',
  'America/Lima',
  'America/Mexico_City',
  'America/Phoenix',
  'America/Vancouver',
  'Asia/Bangkok',
  'Asia/Ho_Chi_Minh',
  'Asia/Jakarta',
  'Asia/Jerusalem',
  'Asia/Karachi',
  'Asia/Kuala_Lumpur',
  'Asia/Manila',
  'Asia/Riyadh',
  'Australia/Melbourne',
  'Australia/Perth',
  'Europe/Amsterdam',
  'Europe/Athens',
  'Europe/Dublin',
  'Europe/Istanbul',
  'Europe/Madrid',
  'Europe/Rome',
  'Europe/Stockholm',
  'Europe/Warsaw',
  'Pacific/Honolulu',
] as const

const POPULAR_SET = new Set<string>(POPULAR_TIME_ZONES)

export interface TimeZoneOption {
  id: string
  region: string
  city: string
  offsetLabel: string
  offsetMinutes: number
  searchText: string
  isPopular: boolean
}

export function isValidTimeZoneSetting(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!trimmed) return false
  if (trimmed === SYSTEM_TIME_ZONE) return true
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed })
    return true
  } catch {
    return false
  }
}

export function getSystemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

export function resolveEffectiveTimeZone(setting: string | undefined): string {
  if (!setting || setting === SYSTEM_TIME_ZONE) {
    return getSystemTimeZone()
  }
  const trimmed = setting.trim()
  return isValidTimeZoneSetting(trimmed) && trimmed !== SYSTEM_TIME_ZONE
    ? trimmed
    : getSystemTimeZone()
}

export function getTimeZoneOffsetLabel(timeZone: string, date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    }).formatToParts(date)
    const raw = parts.find((part) => part.type === 'timeZoneName')?.value ?? 'GMT'
    if (raw === 'GMT' || raw === 'UTC') return 'UTC'
    const match = /^(?:GMT|UTC)([+-])(\d{1,2})(?::(\d{2}))?$/.exec(raw)
    if (!match) return raw.replace(/^GMT/, 'UTC')
    const [, sign, rawHours, rawMins] = match
    const hours = Number(rawHours)
    const mins = rawMins ? Number(rawMins) : 0
    if (hours === 0 && mins === 0) return 'UTC'
    return mins === 0
      ? `UTC${sign}${hours}`
      : `UTC${sign}${hours}:${String(mins).padStart(2, '0')}`
  } catch {
    return 'UTC'
  }
}

export function getTimeZoneOffsetMinutes(timeZone: string, date: Date = new Date()): number {
  const label = getTimeZoneOffsetLabel(timeZone, date)
  if (label === 'UTC') return 0
  const match = /^UTC([+-])(\d{1,2})(?::(\d{2}))?$/.exec(label)
  if (!match) return 0
  const sign = match[1] === '-' ? -1 : 1
  const hours = Number(match[2])
  const mins = match[3] ? Number(match[3]) : 0
  return sign * (hours * 60 + mins)
}

export function formatTimeZoneDisplayLabel(timeZoneId: string, offsetLabel: string): string {
  if (timeZoneId === 'UTC' || timeZoneId === offsetLabel) return offsetLabel
  return `${timeZoneId} (${offsetLabel})`
}

export function todayInTimeZone(timeZoneSetting?: string, now: Date = new Date()): ISODate {
  const timeZone = resolveEffectiveTimeZone(timeZoneSetting)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value
  if (year && month && day) {
    return `${year}-${month}-${day}`
  }
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function formatTimestampInTimeZone(
  isoString: string,
  format: DateFormat = 'en-short',
  timeZoneSetting?: string,
): string {
  const parsed = new Date(isoString)
  if (Number.isNaN(parsed.getTime())) return isoString
  const timeZone = resolveEffectiveTimeZone(timeZoneSetting)
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(parsed)
    const year = parts.find((part) => part.type === 'year')?.value
    const month = parts.find((part) => part.type === 'month')?.value
    const day = parts.find((part) => part.type === 'day')?.value
    const hour = parts.find((part) => part.type === 'hour')?.value
    const minute = parts.find((part) => part.type === 'minute')?.value
    if (year && month && day && hour && minute) {
      const sep = format === 'iso' ? '-' : '/'
      return `${year}${sep}${month}${sep}${day} ${hour}:${minute}`
    }
  } catch {
    // Fall through to local formatting if Intl fails on an unsupported runtime.
  }
  const year = parsed.getFullYear()
  const month = String(parsed.getMonth() + 1).padStart(2, '0')
  const day = String(parsed.getDate()).padStart(2, '0')
  const hours = String(parsed.getHours()).padStart(2, '0')
  const minutes = String(parsed.getMinutes()).padStart(2, '0')
  const sep = format === 'iso' ? '-' : '/'
  return `${year}${sep}${month}${sep}${day} ${hours}:${minutes}`
}

export function formatTimeInTimeZone(timeZoneSetting?: string, now: Date = new Date()): string {
  const timeZone = resolveEffectiveTimeZone(timeZoneSetting)
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now)
    const hour = parts.find((part) => part.type === 'hour')?.value
    const minute = parts.find((part) => part.type === 'minute')?.value
    if (hour && minute) return `${hour}:${minute}`
  } catch {
    // Fallback below.
  }
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

export function listAvailableTimeZones(now: Date = new Date()): TimeZoneOption[] {
  let rawIds: string[]
  try {
    const supported = (Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] })
      .supportedValuesOf?.('timeZone')
    rawIds = supported && supported.length > 0 ? [...supported] : [...FALLBACK_TIME_ZONES]
  } catch {
    rawIds = [...FALLBACK_TIME_ZONES]
  }
  if (!rawIds.includes('UTC')) rawIds.unshift('UTC')

  const seen = new Set<string>()
  const options: TimeZoneOption[] = []
  for (const id of rawIds) {
    if (seen.has(id)) continue
    seen.add(id)
    const slashIndex = id.indexOf('/')
    const region = slashIndex > 0 ? id.slice(0, slashIndex) : 'UTC'
    const city = slashIndex > 0 ? id.slice(slashIndex + 1).replace(/_/g, ' ').replace(/\//g, ' / ') : id
    const offsetLabel = getTimeZoneOffsetLabel(id, now)
    const offsetMinutes = getTimeZoneOffsetMinutes(id, now)
    options.push({
      id,
      region,
      city,
      offsetLabel,
      offsetMinutes,
      searchText: `${id} ${city} ${region} ${offsetLabel}`.toLowerCase(),
      isPopular: POPULAR_SET.has(id),
    })
  }
  return options
}
