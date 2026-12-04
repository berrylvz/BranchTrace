import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { CalendarMonthGrid } from '../components/CalendarMonthGrid'
import { CalendarRangeSummary } from '../components/CalendarRangeSummary'
import { DateField } from '../components/DateField'
import { DayDetailPanel } from '../components/DayDetailPanel'
import {
  CalendarDaysIcon,
  CalendarRangeIcon,
  CheckIcon,
  ClockAlertIcon,
  ListChecksIcon,
  PlusIcon,
  ReminderIcon,
  SlidersIcon,
  TrendingUpIcon,
} from '../components/icons'
import { OverdueRemindersBanner } from '../components/OverdueRemindersBanner'
import { DateNavigator, SegmentedControl, Tooltip } from '../components/ui'
import type { ActionRunner } from '../components/ui'
import { useGlobalShortcut, usePeriodNavigationShortcuts } from '../hooks/useGlobalShortcut'
import { formatShortcut } from '../platform'
import type { DesktopOs } from '../platform'
import {
  loadMonthPresentation,
  loadShowMonthPlans,
  saveMonthPresentation,
  saveShowMonthPlans,
} from '../preferences'
import type { MonthPresentation } from '../preferences'
import { REMINDER_KEYS } from '../query-keys'
import {
  buildRangePreset,
  normalizeDateRange,
  shiftDateRange,
  shiftRangeToLatest,
} from '../range-summary'
import type { DateRangeBounds, RangePresetId } from '../range-summary'
import { useAppSettingsContext } from '../SettingsContext'
import type { CalendarDisplayMode, DailyRangeDto, ISODate, MonthCalendarDto } from '../types'
import {
  addDays,
  formatDateRangeLabel,
  formatMonthLabel,
  getWeekStart,
  shiftMonth,
} from '../ui-format'

export type CalendarMode = 'month' | 'range'

const CALENDAR_MODE_OPTIONS: readonly { value: CalendarMode; label: string; icon: ReactNode; title: string }[] = [
  { value: 'month', label: 'Month', icon: <CalendarDaysIcon size={13} />, title: 'Monthly calendar & reminders (M)' },
  { value: 'range', label: 'Summary', icon: <CalendarRangeIcon size={13} />, title: 'Custom date range summary, up to 30 days (S)' },
]

const MONTH_PRESENTATION_OPTIONS: readonly { value: MonthPresentation; label: string; title: string }[] = [
  { value: 'event', label: 'Event', title: 'Show project and reminder names' },
  { value: 'activity', label: 'Activity', title: 'Show how many projects logged progress each day' },
]

const DISPLAY_MODE_OPTIONS: readonly { value: CalendarDisplayMode; label: string; title: string }[] = [
  { value: 'both', label: 'Both', title: 'Show planned dates and actual completion dates' },
  { value: 'planned', label: 'Planned', title: 'Show reminders on their scheduled date only' },
  { value: 'actual', label: 'Actual', title: 'Show completed reminders on their actual completion date' },
]

const SHOW_PLANS_OPTIONS: readonly { value: 'show' | 'hide'; label: string; title: string }[] = [
  { value: 'show', label: 'Show', title: 'Show daily planned projects in month cells' },
  { value: 'hide', label: 'Hide', title: 'Hide daily planned projects in month cells' },
]

const ACTIVITY_LEGEND = [
  { level: 0, label: '0' },
  { level: 1, label: '1' },
  { level: 2, label: '2–3' },
  { level: 3, label: '4–6' },
  { level: 4, label: '7+' },
] as const

export function CalendarView({
  mode,
  calendar,
  rangeData,
  month,
  currentMonth,
  rangeBounds,
  today,
  weekStart,
  pendingKey,
  focusCreateTick,
  os,
  sidebarToggle,
  onModeChange,
  onMonthChange,
  onRangeChange,
  onOpenProjectDetail,
  onAction,
}: {
  mode: CalendarMode
  calendar: MonthCalendarDto | undefined
  rangeData: DailyRangeDto | undefined
  month: string
  currentMonth: string
  rangeBounds: DateRangeBounds
  today: ISODate
  weekStart: ISODate
  pendingKey: string | null
  focusCreateTick: number
  os: DesktopOs
  sidebarToggle?: ReactNode
  onModeChange: (next: CalendarMode) => void
  onMonthChange: (month: string) => void
  onRangeChange: (next: DateRangeBounds) => void
  onOpenProjectDetail: (projectId: string) => void
  onAction: ActionRunner
}) {
  const { settings, updateSettings } = useAppSettingsContext()
  const [quickDate, setQuickDate] = useState(today)
  const [monthPresentation, setMonthPresentation] = useState(loadMonthPresentation)
  const [showPlans, setShowPlans] = useState(loadShowMonthPlans)
  const displayMode = settings.defaultMonthDisplayMode
  const [activeDayDate, setActiveDayDate] = useState<ISODate | null>(null)
  const [clampedNotice, setClampedNotice] = useState(false)

  const effectiveToday = (mode === 'month' ? calendar?.today : rangeData?.today) ?? today
  const overdueReminders = mode === 'month'
    ? (calendar?.overdueReminders ?? [])
    : (rangeData?.overdueReminders ?? [])

  useEffect(() => {
    setQuickDate((current) => (!current || current < effectiveToday ? effectiveToday : current))
  }, [effectiveToday])

  useEffect(() => {
    if (!clampedNotice) return
    const timer = window.setTimeout(() => setClampedNotice(false), 4000)
    return () => window.clearTimeout(timer)
  }, [clampedNotice])

  const activeMonthDay = useMemo(
    () => (activeDayDate && calendar ? calendar.days.find((day) => day.date === activeDayDate) ?? null : null),
    [activeDayDate, calendar],
  )
  const activeDailyDay = useMemo(
    () => (activeDayDate && rangeData ? rangeData.days.find((day) => day.date === activeDayDate) ?? null : null),
    [activeDayDate, rangeData],
  )

  const applyNormalizedRange = useCallback((nextStart: ISODate, nextEnd: ISODate, anchor: 'start' | 'end') => {
    const normalized = normalizeDateRange(nextStart, nextEnd, anchor)
    setClampedNotice(normalized.clamped)
    onRangeChange({ startDate: normalized.startDate, endDate: normalized.endDate })
  }, [onRangeChange])

  const handleApplyPreset = useCallback((preset: RangePresetId) => {
    setClampedNotice(false)
    onRangeChange(buildRangePreset(preset, effectiveToday, weekStart))
  }, [effectiveToday, weekStart, onRangeChange])

  const selectDay = useCallback((date: ISODate, options?: { shiftKey?: boolean }) => {
    if (options?.shiftKey && mode === 'month' && activeDayDate) {
      const start = activeDayDate <= date ? activeDayDate : date
      const end = activeDayDate <= date ? date : activeDayDate
      applyNormalizedRange(start, end, 'start')
      setActiveDayDate(null)
      onModeChange('range')
      return
    }
    setActiveDayDate(date)
    if (mode === 'month') {
      const targetMonth = date.slice(0, 7)
      if (targetMonth && targetMonth !== month) {
        onMonthChange(targetMonth)
      }
    }
    if (date >= effectiveToday) {
      setQuickDate(date)
    }
  }, [mode, activeDayDate, month, effectiveToday, applyNormalizedRange, onModeChange, onMonthChange])

  const stepActiveDay = useCallback((delta: number) => {
    if (!activeDayDate) return
    const nextDate = addDays(activeDayDate, delta)
    selectDay(nextDate)
  }, [activeDayDate, selectDay])

  const summarizeWeekForDate = useCallback((date: ISODate) => {
    const start = getWeekStart(date, settings.weekStartDay)
    setClampedNotice(false)
    onRangeChange({ startDate: start, endDate: addDays(start, 6) })
    onModeChange('range')
  }, [onRangeChange, onModeChange, settings.weekStartDay])

  const showDateInMonth = useCallback((date: ISODate) => {
    const targetMonth = date.slice(0, 7)
    if (targetMonth) onMonthChange(targetMonth)
    setActiveDayDate(date)
    onModeChange('month')
  }, [onMonthChange, onModeChange])

  const stepPeriod = useCallback((delta: number) => {
    if (mode === 'month') {
      if (!month) return
      onMonthChange(shiftMonth(month, delta))
      return
    }
    setClampedNotice(false)
    onRangeChange(shiftDateRange(rangeBounds.startDate, rangeBounds.endDate, delta < 0 ? -1 : 1))
  }, [mode, month, rangeBounds, onMonthChange, onRangeChange])

  const jumpToCurrentPeriod = useCallback(() => {
    if (mode === 'month') {
      if (!currentMonth) return
      onMonthChange(currentMonth)
      return
    }
    setClampedNotice(false)
    onRangeChange(shiftRangeToLatest(rangeBounds.startDate, rangeBounds.endDate, effectiveToday))
  }, [mode, currentMonth, rangeBounds, effectiveToday, onMonthChange, onRangeChange])

  usePeriodNavigationShortcuts(stepPeriod, jumpToCurrentPeriod, { enabled: settings.singleKeyShortcuts })

  useGlobalShortcut((event) => {
    const lower = event.key.toLowerCase()
    if (lower === 'm') {
      event.preventDefault()
      onModeChange('month')
    } else if (lower === 's') {
      event.preventDefault()
      onModeChange('range')
    }
  }, { enabled: settings.singleKeyShortcuts })

  const handleDisplayModeChange = (next: CalendarDisplayMode) => {
    void updateSettings({ defaultMonthDisplayMode: next }, { key: 'settings:month-display', keepNotice: true })
  }

  const handleMonthPresentationChange = (next: MonthPresentation) => {
    setMonthPresentation(next)
    saveMonthPresentation(next)
  }

  const handleShowPlansChange = (next: boolean) => {
    setShowPlans(next)
    saveShowMonthPlans(next)
  }

  const creatingQuick = pendingKey === 'calendar:quick-create'
  const isCurrentPeriod = mode === 'month'
    ? Boolean(month && currentMonth && month === currentMonth)
    : rangeBounds.endDate === effectiveToday

  const handleQuickReminderCreated = useCallback((targetDate: ISODate) => {
    if (mode === 'month') {
      const targetMonth = targetDate.slice(0, 7)
      if (targetMonth && targetMonth !== month) {
        onMonthChange(targetMonth)
      }
    }
  }, [mode, month, onMonthChange])

  const periodLabel = mode === 'month'
    ? (month ? formatMonthLabel(month) : '')
    : formatDateRangeLabel(rangeBounds.startDate, rangeBounds.endDate, settings.dateFormat)

  return <section className="view-stack calendar-view" aria-label="Calendar">
    <div className="page-toolbar calendar-toolbar" data-tauri-drag-region>
      <div className="page-title">
        {sidebarToggle}
        <h1>Calendar</h1>
        <SegmentedControl
          label="Calendar view mode"
          value={mode}
          options={CALENDAR_MODE_OPTIONS}
          onChange={onModeChange}
        />
      </div>

      <div className="page-toolbar-center">
        {periodLabel && <span className="period-label">{periodLabel}</span>}
        <DateNavigator
          onPrev={() => stepPeriod(-1)}
          onToday={jumpToCurrentPeriod}
          onNext={() => stepPeriod(1)}
          todayLabel={mode === 'month' ? 'This Month' : 'Latest'}
          isCurrent={isCurrentPeriod}
          prevLabel={mode === 'month' ? 'Previous month' : 'Previous period'}
          nextLabel={mode === 'month' ? 'Next month' : 'Next period'}
          disabled={mode === 'month' ? !month : !rangeBounds.startDate}
        />
      </div>

      <div className="calendar-toolbar-right">
        {mode === 'month' && <CalendarDisplayOptionsPopover
          presentation={monthPresentation}
          displayMode={displayMode}
          showPlans={showPlans}
          onPresentationChange={handleMonthPresentationChange}
          onDisplayModeChange={handleDisplayModeChange}
          onShowPlansChange={handleShowPlansChange}
        />}

        <QuickReminderPopover
          defaultDate={quickDate}
          today={effectiveToday}
          creating={creatingQuick}
          focusOpenTick={focusCreateTick}
          shortcutHint={settings.singleKeyShortcuts ? 'N' : formatShortcut('Mod+N', os)}
          onDateChange={setQuickDate}
          onCreated={handleQuickReminderCreated}
          onAction={onAction}
        />
      </div>
    </div>

    <div className="calendar-workspace">
      <div className="calendar-main">
        <OverdueRemindersBanner
          overdueReminders={overdueReminders}
          today={effectiveToday}
          pendingKey={pendingKey}
          onSelectDate={(date) => selectDay(date)}
          onAction={onAction}
        />

        {mode === 'month' ? <CalendarMonthGrid
          calendar={calendar}
          activeDayDate={activeDayDate}
          presentation={monthPresentation}
          displayMode={displayMode}
          showPlans={showPlans}
          pendingKey={pendingKey}
          onSelectDay={selectDay}
          onOpenProjectDetail={onOpenProjectDetail}
          onAction={onAction}
        /> : <CalendarRangeSummary
          range={rangeData}
          startDate={rangeBounds.startDate}
          endDate={rangeBounds.endDate}
          today={effectiveToday}
          weekStart={weekStart}
          activeDayDate={activeDayDate}
          clampedNotice={clampedNotice}
          pendingKey={pendingKey}
          onRangeChange={applyNormalizedRange}
          onApplyPreset={handleApplyPreset}
          onSelectDay={(date) => selectDay(date)}
          onOpenProjectDetail={onOpenProjectDetail}
          onAction={onAction}
        />}
      </div>

      {activeDayDate && <DayDetailPanel
        date={activeDayDate}
        monthDay={activeMonthDay}
        dailyDay={activeDailyDay}
        today={effectiveToday}
        pendingKey={pendingKey}
        contextMode={mode}
        onStepDay={stepActiveDay}
        onSummarizeWeek={summarizeWeekForDate}
        onShowInMonth={showDateInMonth}
        onOpenProjectDetail={onOpenProjectDetail}
        onAction={onAction}
        onClose={() => setActiveDayDate(null)}
      />}
    </div>
  </section>
}

function QuickReminderPopover({
  defaultDate,
  today,
  creating,
  focusOpenTick,
  shortcutHint,
  onDateChange,
  onCreated,
  onAction,
}: {
  defaultDate: ISODate
  today: ISODate
  creating: boolean
  focusOpenTick: number
  shortcutHint: string
  onDateChange: (next: ISODate) => void
  onCreated: (targetDate: ISODate) => void
  onAction: ActionRunner
}) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const handledOpenTick = useRef(focusOpenTick)
  const id = useId()

  const close = useCallback((restoreFocus = true) => {
    setOpen(false)
    setPosition(null)
    setTitle('')
    setError(null)
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }))
    }
  }, [])

  useEffect(() => {
    if (focusOpenTick === handledOpenTick.current) return
    handledOpenTick.current = focusOpenTick
    setOpen(true)
  }, [focusOpenTick])

  useLayoutEffect(() => {
    if (!open || !popoverRef.current) return
    const reposition = (event?: Event) => {
      if (event?.target instanceof Node && popoverRef.current?.contains(event.target)) return
      if (!triggerRef.current || !popoverRef.current) return
      const anchor = triggerRef.current.getBoundingClientRect()
      const bounds = popoverRef.current.getBoundingClientRect()
      const top = anchor.bottom + bounds.height + 6 <= window.innerHeight - 8
        ? anchor.bottom + 6
        : Math.max(8, anchor.top - bounds.height - 6)
      const left = Math.max(8, Math.min(anchor.right - bounds.width, window.innerWidth - bounds.width - 8))
      setPosition((prev) => (prev && prev.top === top && prev.left === left ? prev : { top, left }))
    }
    reposition()

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      if (target.closest('[data-date-field-popover]')) return
      close(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, close])

  useEffect(() => {
    if (!open || !position) return
    inputRef.current?.focus({ preventScroll: true })
  }, [open, position])

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (creating) return
    const trimmed = title.trim()
    if (!trimmed) {
      setError('Enter a reminder title')
      inputRef.current?.focus({ preventScroll: true })
      return
    }
    if (!defaultDate || defaultDate < today) {
      setError('Choose today or a future date')
      return
    }
    setError(null)
    const targetDate = defaultDate
    const result = await onAction(
      () => api.createReminder(trimmed, targetDate),
      'Reminder added',
      { key: 'calendar:quick-create', invalidate: REMINDER_KEYS },
    )
    if (result.ok) {
      setTitle('')
      onCreated(targetDate)
      inputRef.current?.focus({ preventScroll: true })
    } else {
      setError(result.message)
    }
  }

  return <>
    <Tooltip content="Add reminder" shortcut={shortcutHint} disabled={open || creating}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="primary-button"
        disabled={creating}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? `${id}-popover` : undefined}
        onClick={() => (open ? close(true) : setOpen(true))}
      >
        <PlusIcon size={14} /><span>{creating ? 'Adding…' : 'Reminder'}</span>
      </button>
    </Tooltip>

    {open && createPortal(<div
      ref={popoverRef}
      id={`${id}-popover`}
      role="dialog"
      aria-label="New reminder"
      data-floating-popover
      className="calendar-create-popover"
      style={{
        top: position?.top ?? 0,
        left: position?.left ?? 0,
        visibility: position ? 'visible' : 'hidden',
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          if (document.querySelector('[data-date-field-popover]')) return
          event.preventDefault()
          event.stopPropagation()
          close(true)
        }
      }}
    >
      <form className="calendar-create-popover-form" onSubmit={(event) => void handleSubmit(event)}>
        <div className="calendar-popover-field">
          <label className="field-label" htmlFor={`${id}-title`}>Reminder</label>
          <input
            ref={inputRef}
            id={`${id}-title`}
            className="form-input"
            value={title}
            readOnly={creating}
            aria-busy={creating}
            onChange={(event) => { setTitle(event.target.value); if (error) setError(null) }}
            placeholder="What do you need to remember?"
          />
        </div>
        <div className="calendar-popover-field">
          <label className="field-label" htmlFor={`${id}-date`}>Scheduled Date</label>
          <DateField
            id={`${id}-date`}
            className="form-input"
            value={defaultDate}
            min={today}
            today={today}
            disabled={creating}
            ariaLabel="Scheduled date"
            onChange={(next) => { onDateChange(next); if (error) setError(null) }}
          />
        </div>
        {error && <p className="inline-error" role="alert">{error}</p>}
        <div className="calendar-popover-actions">
          <button type="button" className="secondary-button btn-sm" disabled={creating} onClick={() => close(true)}>Cancel</button>
          <button type="submit" className="primary-button btn-sm" disabled={creating || !title.trim() || !defaultDate}>
            <PlusIcon size={13} /><span>{creating ? 'Adding…' : 'Add Reminder'}</span>
          </button>
        </div>
      </form>
    </div>, document.body)}
  </>
}

function CalendarDisplayOptionsPopover({
  presentation,
  displayMode,
  showPlans,
  onPresentationChange,
  onDisplayModeChange,
  onShowPlansChange,
}: {
  presentation: MonthPresentation
  displayMode: CalendarDisplayMode
  showPlans: boolean
  onPresentationChange: (next: MonthPresentation) => void
  onDisplayModeChange: (next: CalendarDisplayMode) => void
  onShowPlansChange: (next: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const id = useId()

  const close = useCallback((restoreFocus = true) => {
    setOpen(false)
    setPosition(null)
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }))
    }
  }, [])

  useLayoutEffect(() => {
    if (!open || !popoverRef.current) return
    const reposition = (event?: Event) => {
      if (event?.target instanceof Node && popoverRef.current?.contains(event.target)) return
      if (!triggerRef.current || !popoverRef.current) return
      const anchor = triggerRef.current.getBoundingClientRect()
      const bounds = popoverRef.current.getBoundingClientRect()
      const top = anchor.bottom + bounds.height + 6 <= window.innerHeight - 8
        ? anchor.bottom + 6
        : Math.max(8, anchor.top - bounds.height - 6)
      const left = Math.max(8, Math.min(anchor.right - bounds.width, window.innerWidth - bounds.width - 8))
      setPosition((prev) => (prev && prev.top === top && prev.left === left ? prev : { top, left }))
    }
    reposition()

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      close(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, close])

  const hasCustomOptions = presentation !== 'event' || displayMode !== 'both' || !showPlans

  return <>
    <Tooltip content="Display options & legend" disabled={open}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={`secondary-button ${open || hasCustomOptions ? 'active' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? `${id}-popover` : undefined}
        onClick={() => (open ? close(true) : setOpen(true))}
      >
        <SlidersIcon size={14} />
        <span>View</span>
      </button>
    </Tooltip>

    {open && createPortal(<div
      ref={popoverRef}
      id={`${id}-popover`}
      role="dialog"
      aria-label="Calendar display options"
      data-floating-popover
      className="calendar-create-popover calendar-display-popover"
      style={{
        top: position?.top ?? 0,
        left: position?.left ?? 0,
        visibility: position ? 'visible' : 'hidden',
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close(true)
        }
      }}
    >
      <div className="calendar-display-group">
        <span className="calendar-display-label">Month Presentation</span>
        <SegmentedControl
          label="Month presentation"
          value={presentation}
          options={MONTH_PRESENTATION_OPTIONS}
          onChange={onPresentationChange}
        />
      </div>

      {presentation === 'event' && <div className="calendar-display-group">
        <span className="calendar-display-label">Reminder Dates</span>
        <SegmentedControl
          label="Reminder dates"
          value={displayMode}
          options={DISPLAY_MODE_OPTIONS}
          onChange={onDisplayModeChange}
        />
      </div>}

      {presentation === 'event' && <div className="calendar-display-group">
        <span className="calendar-display-label">Project Plans</span>
        <SegmentedControl
          label="Project plans"
          value={showPlans ? 'show' : 'hide'}
          options={SHOW_PLANS_OPTIONS}
          onChange={(next) => onShowPlansChange(next === 'show')}
        />
      </div>}

      <div className="calendar-display-legend" aria-label="Calendar legend">
        {presentation === 'activity' ? <>
          <span className="calendar-display-label">Projects Progressed</span>
          <div className="calendar-legend-items calendar-activity-legend">
            {ACTIVITY_LEGEND.map(({ level, label }) => <span className="calendar-legend-item" key={label}>
              <span className="month-activity-swatch" data-activity-level={level} aria-hidden="true" />
              {label}
            </span>)}
          </div>
        </> : <>
          <span className="calendar-display-label">Legend</span>
          <div className="calendar-legend-items">
            <span className="calendar-legend-item reminder"><ReminderIcon size={11} strokeWidth={2} />Reminders</span>
            <span className="calendar-legend-item plan"><ListChecksIcon size={11} strokeWidth={2.1} />Plan</span>
            <span className="calendar-legend-item completed"><CheckIcon size={11} strokeWidth={2.4} />Completed</span>
            <span className="calendar-legend-item progress"><TrendingUpIcon size={11} strokeWidth={2.1} />Progress</span>
            <span className="calendar-legend-item overdue"><ClockAlertIcon size={11} strokeWidth={2} />Overdue</span>
          </div>
        </>}
        <p className="calendar-display-tip">Shift+click two days to summarize that date range.</p>
      </div>
    </div>, document.body)}
  </>
}
