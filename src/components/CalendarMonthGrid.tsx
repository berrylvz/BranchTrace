import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react'
import { api } from '../api'
import { STATUS_TEXT } from '../constants'
import {
  computeCellItemVisibility,
  computeMonthCellMetrics,
  getMonthCellItems,
  getMonthWeekCount,
} from '../monthly-layout'
import type { MonthCellMetrics, PlanState } from '../monthly-layout'
import type { CalendarDisplayMode, MonthPresentation } from '../preferences'
import { REMINDER_KEYS } from '../query-keys'
import { countProjectsWithProgress } from '../range-summary'
import { useAppSettingsContext } from '../SettingsContext'
import type { DateFormat, ISODate, MonthCalendarDto, MonthDayDto, ProjectDailyItem, ReminderDailyItem } from '../types'
import {
  describeReminderCompletionTiming,
  formatFullDate,
  formatMonthDay,
  formatMonthLabel,
  formatShortDate,
  getWeekdays,
  isWeekendDate,
} from '../ui-format'
import {
  CheckIcon,
  ListChecksIcon,
  MinusIcon,
  ReminderIcon,
  TrendingUpIcon,
} from './icons'
import { Tooltip } from './ui'
import type { ActionRunner } from './ui'

const ACTIVITY_LEVELS = [
  { max: 0, label: '0' },
  { max: 1, label: '1' },
  { max: 3, label: '2–3' },
  { max: 6, label: '4–6' },
  { max: Infinity, label: '7+' },
]

export function CalendarMonthGrid({
  calendar,
  activeDayDate,
  presentation,
  displayMode,
  showPlans,
  pendingKey,
  onSelectDay,
  onOpenProjectDetail,
  onAction,
}: {
  calendar: MonthCalendarDto | undefined
  activeDayDate: ISODate | null
  presentation: MonthPresentation
  displayMode: CalendarDisplayMode
  showPlans: boolean
  pendingKey: string | null
  onSelectDay: (date: ISODate, options?: { shiftKey?: boolean }) => void
  onOpenProjectDetail: (projectId: string) => void
  onAction: ActionRunner
}) {
  const { settings } = useAppSettingsContext()
  const weekdays = getWeekdays(settings.weekStartDay)
  const [gridSize, setGridSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 })
  const monthGridRef = useRef<HTMLDivElement>(null)
  const hasCalendar = Boolean(calendar)

  useLayoutEffect(() => {
    const element = monthGridRef.current
    if (!element) return
    const update = (width: number, height: number) => {
      const nextWidth = Math.round(width)
      const nextHeight = Math.round(height)
      setGridSize((prev) => (prev.width === nextWidth && prev.height === nextHeight ? prev : { width: nextWidth, height: nextHeight }))
    }
    const rect = element.getBoundingClientRect()
    update(rect.width, rect.height)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      update(entry.contentRect.width, entry.contentRect.height)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [hasCalendar, Boolean(activeDayDate)])

  const weekCount = getMonthWeekCount(calendar?.days.length ?? 0)
  const cellWidth = gridSize.width > 0 ? gridSize.width / 7 : 0
  const cellHeight = gridSize.height > 0 ? gridSize.height / weekCount : 0
  const cellMetrics = useMemo(() => computeMonthCellMetrics(cellWidth, cellHeight), [cellWidth, cellHeight])

  const gridStyle = useMemo(() => ({
    '--month-rows': weekCount,
    '--cell-pad-y': `${cellMetrics.padY}px`,
    '--cell-pad-x': `${cellMetrics.padX}px`,
    '--cell-gap': `${cellMetrics.cellGap}px`,
    '--cell-header-h': `${cellMetrics.headerHeight}px`,
    '--cell-item-h': `${cellMetrics.itemHeight}px`,
    '--cell-item-gap': `${cellMetrics.itemGap}px`,
    '--cell-more-h': `${cellMetrics.moreHeight}px`,
  }) as CSSProperties, [weekCount, cellMetrics])

  return <div className="month-calendar-card card">
    {!calendar ? <div className="loading-state">Loading monthly calendar…</div> : <div className="month-calendar-body">
      <div className="month-weekdays" aria-hidden="true">
        {weekdays.map((day) => <span key={day} className={day === 'Sat' || day === 'Sun' ? 'weekend' : ''}>{day}</span>)}
      </div>
      <div
        ref={monthGridRef}
        className={`month-grid density-${cellMetrics.density}`}
        style={gridStyle}
        role="grid"
        aria-label={formatMonthLabel(calendar.month)}
      >
        {calendar.days.map((day, index) => <MonthDayCell
          key={day.date}
          day={day}
          today={calendar.today}
          isSelected={activeDayDate === day.date}
          isLastRow={index >= (weekCount - 1) * 7}
          presentation={presentation}
          displayMode={displayMode}
          showPlans={showPlans}
          dateFormat={settings.dateFormat}
          cellHeight={cellHeight}
          metrics={cellMetrics}
          pendingKey={pendingKey}
          onSelectDay={onSelectDay}
          onOpenProjectDetail={onOpenProjectDetail}
          onAction={onAction}
        />)}
      </div>
    </div>}
  </div>
}

const MonthDayCell = memo(function MonthDayCell({
  day,
  today,
  isSelected,
  isLastRow,
  presentation,
  displayMode,
  showPlans,
  dateFormat,
  cellHeight,
  metrics,
  pendingKey,
  onSelectDay,
  onOpenProjectDetail,
  onAction,
}: {
  day: MonthDayDto
  today: ISODate
  isSelected: boolean
  isLastRow: boolean
  presentation: MonthPresentation
  displayMode: CalendarDisplayMode
  showPlans: boolean
  dateFormat: DateFormat
  cellHeight: number
  metrics: MonthCellMetrics
  pendingKey: string | null
  onSelectDay: (date: ISODate, options?: { shiftKey?: boolean }) => void
  onOpenProjectDetail: (projectId: string) => void
  onAction: ActionRunner
}) {
  const isToday = day.date === today
  const isPast = day.date < today
  const isWeekend = isWeekendDate(day.date)
  const dayNumber = Number(day.date.slice(-2))
  const dayLabel = dayNumber === 1 && !day.inCurrentMonth ? formatMonthDay(day.date, dateFormat) : String(dayNumber)
  const fullLabel = formatFullDate(day.date, dateFormat)
  const isActivity = presentation === 'activity'
  const activityCount = isActivity ? countProjectsWithProgress(day) : null
  const activityLabel = activityCount === null ? '' : `${activityCount} ${activityCount === 1 ? 'project' : 'projects'} progressed`
  const activityLevel = activityCount === null ? undefined : ACTIVITY_LEVELS.findIndex(({ max }) => activityCount <= max)
  const hasProjectStats = day.completedProjectCount > 0 || day.progressedProjectCount > 0

  const allItems = useMemo(
    () => isActivity ? [] : getMonthCellItems(day, displayMode, { today, showPlans }),
    [day, displayMode, isActivity, today, showPlans],
  )

  const visibility = useMemo(
    () => computeCellItemVisibility(allItems.length, cellHeight, metrics),
    [allItems.length, cellHeight, metrics],
  )

  const visibleItems = allItems.slice(0, visibility.visibleCount)
  const reminderCount = useMemo(
    () => allItems.reduce((count, entry) => (entry.kind === 'reminder' ? count + 1 : count), 0),
    [allItems],
  )
  const planCount = useMemo(
    () => allItems.reduce((count, entry) => (entry.kind === 'plan' ? count + 1 : count), 0),
    [allItems],
  )
  const moreTooltip = useMemo(() => {
    if (!visibility.showMoreRow || visibility.hiddenCount <= 0) return undefined
    let hiddenReminders = 0
    let hiddenPlans = 0
    let hiddenCompleted = 0
    let hiddenProgressed = 0
    for (let index = visibility.visibleCount; index < allItems.length; index += 1) {
      const entry = allItems[index]
      if (entry.kind === 'reminder') hiddenReminders += 1
      else if (entry.kind === 'plan') hiddenPlans += 1
      else if (entry.kind === 'completed') hiddenCompleted += 1
      else hiddenProgressed += 1
    }
    const parts = [
      hiddenReminders > 0 ? `${hiddenReminders} ${hiddenReminders === 1 ? 'reminder' : 'reminders'}` : null,
      hiddenPlans > 0 ? `${hiddenPlans} ${hiddenPlans === 1 ? 'plan' : 'plans'}` : null,
      hiddenCompleted > 0 ? `${hiddenCompleted} completed` : null,
      hiddenProgressed > 0 ? `${hiddenProgressed} progress` : null,
    ].filter(Boolean)
    return parts.length > 0
      ? `+${visibility.hiddenCount} more (${parts.join(', ')})`
      : `+${visibility.hiddenCount} more`
  }, [allItems, visibility.hiddenCount, visibility.showMoreRow, visibility.visibleCount])

  const handleCellClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (!event.currentTarget.contains(target)) return
    if (target.closest('[data-month-stop]')) return
    onSelectDay(day.date, { shiftKey: event.shiftKey })
  }

  const handleCellKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onSelectDay(day.date, { shiftKey: event.shiftKey })
    }
  }

  return <div
    role="gridcell"
    aria-selected={isSelected}
    data-activity-level={activityLevel}
    className={`month-cell ${day.inCurrentMonth ? 'in-month' : 'outside-month'} ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''} ${isPast ? 'past' : ''} ${isWeekend ? 'weekend' : ''} ${isLastRow ? 'last-row' : ''}`}
    onClick={handleCellClick}
  >
    <div className="month-cell-header">
      <div className="month-cell-header-main">
        <button
          type="button"
          className="month-day-open"
          onClick={(event) => {
            event.stopPropagation()
            onSelectDay(day.date, { shiftKey: event.shiftKey })
          }}
          onKeyDown={handleCellKeyDown}
          title={`Open details for ${fullLabel} (Shift+click to summarize range)`}
          aria-label={`Open details for ${fullLabel}${isToday ? ', today' : ''}${activityLabel ? `, ${activityLabel}` : ''}`}
        >
          <time className="month-day-number" dateTime={day.date}>{dayLabel}</time>
        </button>
        {visibility.showHeaderOverflow && reminderCount > 0 && <span
          className="month-stat reminders"
          title={`${reminderCount} ${reminderCount === 1 ? 'reminder' : 'reminders'}`}
        ><ReminderIcon size={9} strokeWidth={2.2} />{reminderCount}</span>}
        {visibility.showHeaderOverflow && planCount > 0 && <span
          className="month-stat plans"
          title={`${planCount} planned ${planCount === 1 ? 'project' : 'projects'}`}
        ><ListChecksIcon size={9} strokeWidth={2.2} />{planCount}</span>}
      </div>
      {activityCount !== null ? <span className="month-activity-count" title={activityLabel} aria-hidden="true">{activityCount}</span> : hasProjectStats && <div className="month-project-stats">
        {day.completedProjectCount > 0 && <span
          className="month-stat completed"
          title={`${day.completedProjectCount} ${day.completedProjectCount === 1 ? 'project' : 'projects'} completed`}
        ><CheckIcon size={9} strokeWidth={2.5} />{day.completedProjectCount}</span>}
        {day.progressedProjectCount > 0 && <span
          className="month-stat progressed"
          title={`${day.progressedProjectCount} progress ${day.progressedProjectCount === 1 ? 'record' : 'records'}`}
        ><TrendingUpIcon size={9} strokeWidth={2.2} />{day.progressedProjectCount}</span>}
      </div>}
    </div>

    {(visibleItems.length > 0 || visibility.showMoreRow) && <div className="month-cell-items">
      {visibleItems.map((entry) => {
        if (entry.kind === 'reminder') {
          return <MonthCellReminderPreview
            key={entry.key}
            item={entry.item}
            today={today}
            dateFormat={dateFormat}
            showDateHint={metrics.showDateHint}
            pendingKey={pendingKey}
            onAction={onAction}
          />
        }
        if (entry.kind === 'plan') {
          return <MonthCellPlanPreview
            key={entry.key}
            item={entry.item}
            date={day.date}
            state={entry.state}
            onSelectDay={onSelectDay}
            onOpenProjectDetail={onOpenProjectDetail}
          />
        }
        return <MonthCellProjectPreview
          key={entry.key}
          item={entry.item}
          date={day.date}
          completed={entry.kind === 'completed'}
          planned={entry.planned}
          onSelectDay={onSelectDay}
          onOpenProjectDetail={onOpenProjectDetail}
        />
      })}
      {visibility.showMoreRow && <Tooltip content={moreTooltip}>
        <button
          type="button"
          className="month-more-btn"
          onClick={(event) => {
            event.stopPropagation()
            onSelectDay(day.date, { shiftKey: event.shiftKey })
          }}
          aria-label={`Show ${visibility.hiddenCount} more ${visibility.hiddenCount === 1 ? 'item' : 'items'} for ${fullLabel}`}
        >
          +{visibility.hiddenCount}
        </button>
      </Tooltip>}
    </div>}
  </div>
})

function MonthCellReminderPreview({
  item,
  today,
  dateFormat,
  showDateHint,
  pendingKey,
  onAction,
}: {
  item: ReminderDailyItem
  today: ISODate
  dateFormat: DateFormat
  showDateHint: boolean
  pendingKey: string | null
  onAction: ActionRunner
}) {
  const { reminder } = item
  const rowPrefix = `reminder:${reminder.id}:`
  const rowBusy = pendingKey?.startsWith(rowPrefix) ?? false
  const isOverdueItem = item.displayType === 'planned' && reminder.status === 'active' && reminder.scheduledDate < today

  const timing = describeReminderCompletionTiming(reminder)
  const dateHint = item.displayType === 'completed'
    ? (timing && timing.deltaDays !== 0 ? timing.shortLabel : `From ${formatShortDate(reminder.scheduledDate, dateFormat)}`)
    : item.displayType === 'planned' && reminder.status === 'completed' && !item.isPlannedAndCompletedSameDay && reminder.completedDate
      ? `Done ${formatShortDate(reminder.completedDate, dateFormat)}`
      : null

  const tooltip = timing
    ? `${reminder.title} — ${timing.label}`
    : reminder.title

  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    void onAction(
      () => reminder.status === 'completed'
        ? api.restoreReminder(reminder.id, reminder.version)
        : api.completeReminder(reminder.id, reminder.version),
      reminder.status === 'completed' ? 'Reminder restored' : 'Reminder completed',
      { key: `${rowPrefix}toggle`, invalidate: REMINDER_KEYS },
    )
  }

  return <div
    className={`month-reminder-row preview ${reminder.status} ${isOverdueItem ? 'overdue' : ''} ${rowBusy ? 'is-pending' : ''}`}
    title={tooltip}
  >
    <button
      type="button"
      data-month-stop
      role="checkbox"
      aria-checked={reminder.status === 'completed'}
      aria-label={`${reminder.title}, ${STATUS_TEXT[reminder.status]}`}
      className="reminder-check month-reminder-check"
      disabled={rowBusy || reminder.status === 'canceled'}
      onClick={toggle}
    >
      {reminder.status === 'completed' && <CheckIcon size={9} strokeWidth={2.6} />}
      {reminder.status === 'canceled' && <MinusIcon size={9} strokeWidth={2.4} />}
    </button>
    <span className="month-reminder-title">{reminder.title}</span>
    {showDateHint && dateHint && <span className={`month-reminder-hint ${timing?.tone === 'early' ? 'tone-early' : ''}`}>{dateHint}</span>}
  </div>
}

function MonthCellPlanPreview({
  item,
  date,
  state,
  onSelectDay,
  onOpenProjectDetail,
}: {
  item: ProjectDailyItem
  date: ISODate
  state: PlanState
  onSelectDay: (date: ISODate, options?: { shiftKey?: boolean }) => void
  onOpenProjectDetail: (projectId: string) => void
}) {
  const fullPath = [...item.parentPath, item.title].join(' / ')
  const statusLabel = state === 'missed' ? 'Plan missed' : 'Plan'
  const tooltip = `${statusLabel} · ${fullPath}`

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (event.shiftKey) {
      onSelectDay(date, { shiftKey: true })
      return
    }
    onOpenProjectDetail(item.projectId)
  }

  return <button
    type="button"
    data-month-stop
    className={`month-project-row month-plan-row preview ${state}`}
    title={tooltip}
    aria-label={`${statusLabel}: ${item.title}${item.shortId ? ` (${item.shortId})` : ''}`}
    onClick={handleClick}
  >
    <span className="month-project-icon" aria-hidden="true">
      <ListChecksIcon size={11} strokeWidth={2.1} />
    </span>
    <span className="month-project-title">{item.title}</span>
    {item.shortId && <span className="month-project-shortid">{item.shortId}</span>}
  </button>
}

function MonthCellProjectPreview({
  item,
  date,
  completed,
  planned = false,
  onSelectDay,
  onOpenProjectDetail,
}: {
  item: ProjectDailyItem
  date: ISODate
  completed: boolean
  planned?: boolean
  onSelectDay: (date: ISODate, options?: { shiftKey?: boolean }) => void
  onOpenProjectDetail: (projectId: string) => void
}) {
  const fullPath = [...item.parentPath, item.title].join(' / ')
  const statusLabel = completed ? 'Completed' : 'Progress'
  const tooltipParts = [
    statusLabel,
    fullPath,
    completed && item.progressedSameDay ? 'Progressed same day' : null,
    planned ? 'Planned (achieved)' : null,
  ].filter(Boolean)
  const tooltip = tooltipParts.join(' · ')

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    if (event.shiftKey) {
      onSelectDay(date, { shiftKey: true })
      return
    }
    onOpenProjectDetail(item.projectId)
  }

  return <button
    type="button"
    data-month-stop
    className={`month-project-row preview ${completed ? 'completed' : 'progressed'}`}
    title={tooltip}
    aria-label={`${statusLabel}: ${item.title}${item.shortId ? ` (${item.shortId})` : ''}${planned ? ', planned' : ''}`}
    onClick={handleClick}
  >
    <span className="month-project-icon" aria-hidden="true">
      {completed ? <CheckIcon size={11} strokeWidth={2.5} /> : <TrendingUpIcon size={11} strokeWidth={2.2} />}
    </span>
    <span className="month-project-title">{item.title}</span>
    {planned && <span className="month-project-plan-mark" aria-hidden="true">
      <ListChecksIcon size={10} strokeWidth={2.2} />
    </span>}
    {item.shortId && <span className="month-project-shortid">{item.shortId}</span>}
  </button>
}
