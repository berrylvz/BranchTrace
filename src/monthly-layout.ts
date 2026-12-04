import type { MonthlyDisplayMode } from './preferences.ts'
import type { ISODate, MonthDayDto, ProjectDailyItem, ReminderDailyItem } from './types'

export type MonthDensity = 'comfortable' | 'cozy' | 'compact'

export interface MonthCellMetrics {
  density: MonthDensity
  padY: number
  padX: number
  cellGap: number
  headerHeight: number
  itemHeight: number
  itemGap: number
  moreHeight: number
  showDateHint: boolean
}

export interface CellItemVisibility {
  visibleCount: number
  hiddenCount: number
  showMoreRow: boolean
  showHeaderOverflow: boolean
}

export interface OverdueStripLayout {
  visibleCount: number
  hiddenCount: number
}

const DEFAULT_OVERDUE_MIN_ITEM_WIDTH = 220
const DEFAULT_OVERDUE_ITEM_GAP = 6
const DEFAULT_OVERDUE_MORE_BTN_WIDTH = 84

export function getMonthWeekCount(dayCount: number): number {
  if (dayCount <= 0) return 5
  return Math.max(1, Math.ceil(dayCount / 7))
}

export function computeMonthCellMetrics(cellWidth: number, cellHeight: number): MonthCellMetrics {
  const effectiveHeight = cellHeight > 0 ? cellHeight : 120
  const effectiveWidth = cellWidth > 0 ? cellWidth : 190
  const density: MonthDensity = effectiveHeight >= 112
    ? 'comfortable'
    : effectiveHeight >= 84
      ? 'cozy'
      : 'compact'

  const base = density === 'comfortable'
    ? { padY: 6, padX: 6, cellGap: 4, headerHeight: 22, itemHeight: 22, itemGap: 3, moreHeight: 20 }
    : density === 'cozy'
      ? { padY: 5, padX: 6, cellGap: 3, headerHeight: 21, itemHeight: 21, itemGap: 2, moreHeight: 20 }
      : { padY: 4, padX: 5, cellGap: 2, headerHeight: 20, itemHeight: 20, itemGap: 2, moreHeight: 20 }

  return {
    density,
    ...base,
    showDateHint: effectiveWidth >= 164,
  }
}

export function computeCellItemVisibility(
  totalItems: number,
  cellHeight: number,
  metrics: MonthCellMetrics,
): CellItemVisibility {
  if (totalItems <= 0) {
    return { visibleCount: 0, hiddenCount: 0, showMoreRow: false, showHeaderOverflow: false }
  }
  if (cellHeight <= 0) {
    const fallback = Math.min(totalItems, 2)
    return {
      visibleCount: fallback,
      hiddenCount: totalItems - fallback,
      showMoreRow: totalItems > fallback,
      showHeaderOverflow: false,
    }
  }

  // Reserve 2px for the cell border and fractional-pixel rounding safety.
  const innerHeight = Math.floor(cellHeight) - 2 - metrics.padY * 2
  const availableHeight = innerHeight - metrics.headerHeight - metrics.cellGap

  if (availableHeight < metrics.moreHeight) {
    return {
      visibleCount: 0,
      hiddenCount: totalItems,
      showMoreRow: false,
      showHeaderOverflow: true,
    }
  }

  const maxFitAll = Math.max(
    0,
    Math.floor((availableHeight + metrics.itemGap) / (metrics.itemHeight + metrics.itemGap)),
  )
  if (totalItems <= maxFitAll) {
    return {
      visibleCount: totalItems,
      hiddenCount: 0,
      showMoreRow: false,
      showHeaderOverflow: false,
    }
  }

  const availableWithMore = availableHeight - metrics.moreHeight - metrics.itemGap
  const fitWithMore = availableWithMore >= metrics.itemHeight
    ? Math.floor((availableWithMore + metrics.itemGap) / (metrics.itemHeight + metrics.itemGap))
    : 0
  const visibleCount = Math.min(fitWithMore, Math.max(0, totalItems - 1))

  return {
    visibleCount,
    hiddenCount: totalItems - visibleCount,
    showMoreRow: true,
    showHeaderOverflow: false,
  }
}

export function computeOverdueStripLayout(
  totalCount: number,
  stripWidth: number,
  minItemWidth = DEFAULT_OVERDUE_MIN_ITEM_WIDTH,
  gap = DEFAULT_OVERDUE_ITEM_GAP,
  moreBtnWidth = DEFAULT_OVERDUE_MORE_BTN_WIDTH,
): OverdueStripLayout {
  if (totalCount <= 0) return { visibleCount: 0, hiddenCount: 0 }
  if (stripWidth <= 0) {
    const fallback = Math.min(totalCount, 3)
    return { visibleCount: fallback, hiddenCount: totalCount - fallback }
  }

  const maxFitAll = Math.max(0, Math.floor((stripWidth + gap) / (minItemWidth + gap)))
  if (totalCount <= maxFitAll) {
    return { visibleCount: totalCount, hiddenCount: 0 }
  }

  const availableWithMore = stripWidth - moreBtnWidth - gap
  const fitWithMore = availableWithMore >= minItemWidth
    ? Math.floor((availableWithMore + gap) / (minItemWidth + gap))
    : 0
  const visibleCount = Math.min(fitWithMore, Math.max(0, totalCount - 1))
  return { visibleCount, hiddenCount: totalCount - visibleCount }
}

export interface CellReminderEntry {
  key: string
  item: ReminderDailyItem
}

export type PlanState = 'planned' | 'missed'
export type DayPlanStatus = 'planned' | 'achieved' | 'missed'

export interface DescribedDayPlanItem {
  projectId: string
  item: ProjectDailyItem
  state: DayPlanStatus
}

export type MonthCellItem =
  | { kind: 'reminder'; key: string; item: ReminderDailyItem }
  | { kind: 'plan'; key: string; item: ProjectDailyItem; state: PlanState }
  | { kind: 'completed'; key: string; item: ProjectDailyItem; planned: boolean }
  | { kind: 'progressed'; key: string; item: ProjectDailyItem; planned: boolean }

export function describeDayPlans(
  day: Pick<MonthDayDto, 'completedProjects' | 'progressedProjects'> & {
    date?: ISODate
    plannedProjects?: ProjectDailyItem[]
  },
  today: ISODate,
): DescribedDayPlanItem[] {
  const planned = day.plannedProjects ?? []
  if (planned.length === 0) return []
  const achievedIds = new Set<string>()
  for (const item of day.completedProjects) achievedIds.add(item.projectId)
  for (const item of day.progressedProjects) achievedIds.add(item.projectId)
  const isPast = Boolean(today && day.date && day.date < today)
  return planned.map((item) => ({
    projectId: item.projectId,
    item,
    state: achievedIds.has(item.projectId)
      ? 'achieved'
      : isPast
        ? 'missed'
        : 'planned',
  }))
}

export function getCellRemindersForDisplayMode(
  day: Pick<MonthDayDto, 'plannedReminders' | 'crossDayCompletedReminders'>,
  mode: MonthlyDisplayMode,
): CellReminderEntry[] {
  if (mode === 'planned') {
    return day.plannedReminders.map((item) => ({
      key: `planned-${item.reminder.id}`,
      item,
    }))
  }

  if (mode === 'actual') {
    const seen = new Set<string>()
    const entries: CellReminderEntry[] = []
    for (const item of day.plannedReminders) {
      if (item.isPlannedAndCompletedSameDay && !seen.has(item.reminder.id)) {
        seen.add(item.reminder.id)
        entries.push({ key: `actual-same-${item.reminder.id}`, item })
      }
    }
    for (const item of day.crossDayCompletedReminders) {
      if (!seen.has(item.reminder.id)) {
        seen.add(item.reminder.id)
        entries.push({ key: `actual-cross-${item.reminder.id}`, item })
      }
    }
    return entries
  }

  return [
    ...day.plannedReminders.map((item) => ({ key: `planned-${item.reminder.id}`, item })),
    ...day.crossDayCompletedReminders.map((item) => ({ key: `completed-${item.reminder.id}`, item })),
  ]
}

export function getMonthCellItems(
  day: Pick<
    MonthDayDto,
    'plannedReminders' | 'crossDayCompletedReminders' | 'completedProjects' | 'progressedProjects'
  > & {
    date?: ISODate
    plannedProjects?: ProjectDailyItem[]
  },
  mode: MonthlyDisplayMode,
  options: { today: ISODate; showPlans: boolean } = { today: '', showPlans: false },
): MonthCellItem[] {
  const reminders = getCellRemindersForDisplayMode(day, mode).map<MonthCellItem>(({ key, item }) => ({
    kind: 'reminder',
    key: `reminder-${key}`,
    item,
  }))

  const plannedIds = new Set<string>()
  const achievedIds = new Set<string>()
  if (options.showPlans) {
    for (const item of day.completedProjects) achievedIds.add(item.projectId)
    for (const item of day.progressedProjects) achievedIds.add(item.projectId)
    for (const item of day.plannedProjects ?? []) plannedIds.add(item.projectId)
  }

  const isPast = Boolean(options.today && day.date && day.date < options.today)
  const plans: MonthCellItem[] = options.showPlans
    ? (day.plannedProjects ?? [])
      .filter((item) => !achievedIds.has(item.projectId))
      .map<MonthCellItem>((item) => ({
        kind: 'plan',
        key: `plan-project-${item.projectId}`,
        item,
        state: isPast ? 'missed' : 'planned',
      }))
    : []

  const completed = day.completedProjects.map<MonthCellItem>((item) => ({
    kind: 'completed',
    key: `completed-project-${item.projectId}`,
    item,
    planned: plannedIds.has(item.projectId),
  }))
  const progressed = day.progressedProjects.map<MonthCellItem>((item) => ({
    kind: 'progressed',
    key: `progressed-project-${item.projectId}`,
    item,
    planned: plannedIds.has(item.projectId),
  }))
  return [...reminders, ...plans, ...completed, ...progressed]
}
