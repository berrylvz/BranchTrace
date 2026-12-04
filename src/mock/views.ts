import {
  formatTimeZoneDisplayLabel,
  getTimeZoneOffsetLabel,
  resolveEffectiveTimeZone,
} from '../timezones.ts'
import type { DailyDayDto, DailyRangeDto, DailyWeekDto, MonthCalendarDto, ProjectDailyItem, ReminderDailyItem } from '../types'
import { addDays, daysBetween, getWeekStart, parseIsoDate, toIsoDate } from '../ui-format.ts'
import {
  buildParentPath,
  mockFail,
  mockToday,
  projectIsTrashed,
  reminderIsTrashed,
  resolveMockSettings,
  sortedDates,
  treeOrder,
  validateIsoDate,
  validateMonth,
} from './store.ts'
import type { MockCommandHandler, MockState } from './store.ts'

export function applyShortIdsToList(all: ProjectDailyItem[]) {
  const groups = new Map<string, string[]>()
  for (const item of all) {
    const key = JSON.stringify([item.parentPath, item.title])
    const list = groups.get(key)
    if (list) {
      if (!list.includes(item.projectId)) list.push(item.projectId)
    } else {
      groups.set(key, [item.projectId])
    }
  }
  for (const item of all) {
    const ids = groups.get(JSON.stringify([item.parentPath, item.title]))
    if (!ids || ids.length <= 1) continue
    const chars = [...item.projectId]
    let chosen = item.projectId
    for (let length = 1; length <= chars.length; length += 1) {
      const prefix = chars.slice(0, length).join('')
      const matches = ids.filter((other) => [...other].slice(0, length).join('') === prefix).length
      if (matches === 1) {
        chosen = prefix
        break
      }
    }
    item.shortId = chosen
  }
}

function applyShortIds(
  completed: ProjectDailyItem[],
  progressed: ProjectDailyItem[],
  planned: ProjectDailyItem[],
) {
  applyShortIdsToList([...completed, ...progressed, ...planned])
}

export function comparePlanned(a: ReminderDailyItem, b: ReminderDailyItem) {
  return a.reminder.sortOrder - b.reminder.sortOrder || a.reminder.id.localeCompare(b.reminder.id)
}

export function compareOverdue(a: ReminderDailyItem, b: ReminderDailyItem) {
  return a.reminder.scheduledDate.localeCompare(b.reminder.scheduledDate)
    || a.reminder.sortOrder - b.reminder.sortOrder
    || a.reminder.id.localeCompare(b.reminder.id)
}

export function compareCrossDayCompleted(a: ReminderDailyItem, b: ReminderDailyItem) {
  return (a.reminder.completedActionAt ?? '').localeCompare(b.reminder.completedActionAt ?? '')
    || a.reminder.id.localeCompare(b.reminder.id)
}

export function bucketReminders(
  state: MockState,
  today: string,
  dayIndexes: Map<string, number>,
  onPlanned: (dayIndex: number, item: ReminderDailyItem) => void,
  onCrossDayCompleted: (dayIndex: number, item: ReminderDailyItem) => void,
  onOverdue: (item: ReminderDailyItem) => void,
) {
  for (const reminder of state.reminders) {
    if (reminderIsTrashed(reminder.id, state)) continue
    const plannedIndex = dayIndexes.get(reminder.scheduledDate)
    if (plannedIndex !== undefined) {
      onPlanned(plannedIndex, {
        reminder: { ...reminder },
        displayType: 'planned',
        isPlannedAndCompletedSameDay: reminder.status === 'completed' && reminder.completedDate === reminder.scheduledDate,
      })
    }
    if (reminder.status === 'completed' && reminder.completedDate && reminder.completedDate !== reminder.scheduledDate) {
      const completedIndex = dayIndexes.get(reminder.completedDate)
      if (completedIndex !== undefined) {
        onCrossDayCompleted(completedIndex, {
          reminder: { ...reminder },
          displayType: 'completed',
          isPlannedAndCompletedSameDay: false,
        })
      }
    }
    if (reminder.status === 'active' && reminder.scheduledDate < today) {
      onOverdue({
        reminder: { ...reminder },
        displayType: 'overdue',
        isPlannedAndCompletedSameDay: false,
      })
    }
  }
}

const MAX_DAILY_RANGE_DAYS = 30

function populateProjectsForDays(
  state: MockState,
  days: {
    date: string
    completedProjects: ProjectDailyItem[]
    progressedProjects: ProjectDailyItem[]
    plannedProjects: ProjectDailyItem[]
  }[],
  index: Map<string, number>,
) {
  const activeProjects = treeOrder(state.projects.filter((project) => !projectIsTrashed(project, state)))
  const byId = new Map(activeProjects.map((item) => [item.id, item]))
  const baseById = new Map<string, ProjectDailyItem>()
  for (const project of activeProjects) {
    const progressDates = sortedDates(state.progress[project.id])
    const base: ProjectDailyItem = {
      projectId: project.id,
      title: project.title,
      parentPath: buildParentPath(project, byId),
      shortId: null,
      status: project.status,
    }
    baseById.set(project.id, base)
    if (project.status === 'completed' && project.completedDate && index.has(project.completedDate)) {
      const day = days[index.get(project.completedDate)!]
      day.completedProjects.push({ ...base, progressedSameDay: progressDates.includes(project.completedDate) })
    }
    for (const progressDate of progressDates) {
      const dayIndex = index.get(progressDate)
      if (dayIndex === undefined) continue
      if (!(project.status === 'completed' && project.completedDate === progressDate)) {
        days[dayIndex].progressedProjects.push({ ...base })
      }
    }
  }
  const dailyPlans = state.dailyPlans ?? {}
  for (const day of days) {
    const entries = [...(dailyPlans[day.date] ?? [])].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.projectId.localeCompare(b.projectId),
    )
    for (const entry of entries) {
      const base = baseById.get(entry.projectId)
      if (!base) continue
      day.plannedProjects.push({ ...base })
    }
    day.completedProjects.sort((a, b) => a.title.localeCompare(b.title) || a.projectId.localeCompare(b.projectId))
    day.progressedProjects.sort((a, b) => a.title.localeCompare(b.title) || a.projectId.localeCompare(b.projectId))
    applyShortIds(day.completedProjects, day.progressedProjects, day.plannedProjects)
  }
}

function buildDailyDays(
  state: MockState,
  dates: string[],
): { today: string; overdueReminders: ReminderDailyItem[]; days: DailyDayDto[] } {
  const days: DailyDayDto[] = dates.map((date) => ({
    date,
    completedProjects: [],
    progressedProjects: [],
    plannedProjects: [],
    plannedReminders: [],
    overdueReminders: [],
    crossDayCompletedReminders: [],
  }))
  const index = new Map(days.map((day, position) => [day.date, position]))
  populateProjectsForDays(state, days, index)

  const today = mockToday(state)
  const todayIndex = index.get(today)
  const overdueReminders: ReminderDailyItem[] = []
  bucketReminders(
    state,
    today,
    index,
    (dayIndex, item) => days[dayIndex].plannedReminders.push(item),
    (dayIndex, item) => days[dayIndex].crossDayCompletedReminders.push(item),
    (item) => {
      overdueReminders.push(item)
    },
  )
  overdueReminders.sort(compareOverdue)
  if (todayIndex !== undefined) {
    days[todayIndex].overdueReminders = [...overdueReminders]
  }

  for (const day of days) {
    day.plannedReminders.sort(comparePlanned)
    day.overdueReminders.sort(compareOverdue)
    day.crossDayCompletedReminders.sort(compareCrossDayCompleted)
  }

  return { today, overdueReminders, days }
}

function buildDailyWeek(state: MockState, weekStart: string): DailyWeekDto {
  const validatedStart = validateIsoDate(weekStart)
  if (parseIsoDate(validatedStart).getUTCDay() !== 1) {
    mockFail('INVALID_DATE', 'Week start date must be a Monday')
  }
  const dates = Array.from({ length: 7 }, (_, offset) => addDays(validatedStart, offset))
  const { today, days } = buildDailyDays(state, dates)
  return { weekStart: validatedStart, today, days }
}

function buildDailyRange(state: MockState, startDate: string, endDate: string): DailyRangeDto {
  const validatedStart = validateIsoDate(startDate)
  const validatedEnd = validateIsoDate(endDate)
  if (validatedStart > validatedEnd) {
    mockFail('INVALID_DATE', 'Start date must be on or before end date')
  }
  const totalDays = daysBetween(validatedStart, validatedEnd) + 1
  if (totalDays > MAX_DAILY_RANGE_DAYS) {
    mockFail('INVALID_DATE', 'Date range cannot exceed 30 days')
  }
  const dates = Array.from({ length: totalDays }, (_, offset) => addDays(validatedStart, offset))
  const { today, overdueReminders, days } = buildDailyDays(state, dates)
  return { startDate: validatedStart, endDate: validatedEnd, today, overdueReminders, days }
}

function buildMonthCalendar(state: MockState, month: string): MonthCalendarDto {
  const validatedMonth = validateMonth(month)
  const { weekStartDay } = resolveMockSettings(state)
  const [year, monthNumber] = validatedMonth.split('-').map(Number)
  const firstDay = `${validatedMonth}-01`
  const lastDate = new Date(Date.UTC(year, monthNumber, 0))
  const lastDay = toIsoDate(lastDate)
  const gridStart = getWeekStart(firstDay, weekStartDay)
  const trailingDays = weekStartDay === 'sunday'
    ? 6 - lastDate.getUTCDay()
    : 7 - (lastDate.getUTCDay() || 7)
  const gridEnd = addDays(lastDay, trailingDays)

  const days: MonthCalendarDto['days'] = []
  let cursor = gridStart
  while (cursor <= gridEnd) {
    days.push({
      date: cursor,
      inCurrentMonth: cursor.startsWith(validatedMonth),
      completedProjectCount: 0,
      progressedProjectCount: 0,
      completedProjects: [],
      progressedProjects: [],
      plannedProjects: [],
      plannedReminders: [],
      crossDayCompletedReminders: [],
    })
    cursor = addDays(cursor, 1)
  }

  const index = new Map(days.map((day, position) => [day.date, position]))
  populateProjectsForDays(state, days, index)

  const today = mockToday(state)
  const overdueReminders: ReminderDailyItem[] = []
  bucketReminders(
    state,
    today,
    index,
    (dayIndex, item) => days[dayIndex].plannedReminders.push(item),
    (dayIndex, item) => days[dayIndex].crossDayCompletedReminders.push(item),
    (item) => overdueReminders.push(item),
  )

  for (const day of days) {
    day.completedProjectCount = day.completedProjects.length
    day.progressedProjectCount = day.progressedProjects.length
    day.plannedReminders.sort(comparePlanned)
    day.crossDayCompletedReminders.sort(compareCrossDayCompleted)
  }
  overdueReminders.sort(compareOverdue)

  return { month: validatedMonth, gridStart, gridEnd, today, overdueReminders, days }
}

export const viewHandlers: Record<string, MockCommandHandler> = {
  get_clock_context: (_store, state) => {
    const settings = resolveMockSettings(state)
    const today = mockToday(state)
    const timeZoneId = resolveEffectiveTimeZone(settings.timeZone)
    const timeZoneOffset = getTimeZoneOffsetLabel(timeZoneId)
    return {
      today,
      weekStart: getWeekStart(today, settings.weekStartDay),
      timeZoneLabel: formatTimeZoneDisplayLabel(timeZoneId, timeZoneOffset),
      timeZoneId,
      timeZoneOffset,
      configuredTimeZone: settings.timeZone,
    }
  },
  get_daily_week: (_store, state, args) => buildDailyWeek(state, String(args.weekStart)),
  get_daily_range: (_store, state, args) => buildDailyRange(state, String(args.startDate), String(args.endDate)),
  get_month_calendar: (_store, state, args) => buildMonthCalendar(state, String(args.month)),
}
