import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api'
import { STATUS_TEXT } from '../constants'
import type { DropPosition } from '../constants'
import { describeDayPlans } from '../monthly-layout'
import type { DayPlanStatus, DescribedDayPlanItem } from '../monthly-layout'
import { computeReorderedIds } from '../project-tree'
import { PLAN_KEYS, REMINDER_KEYS, TRASH_KEYS } from '../query-keys'
import { formatProjectParentSummary } from '../range-summary'
import { useAppSettingsContext } from '../SettingsContext'
import type { DailyDayDto, ISODate, MonthDayDto, ReminderDailyItem } from '../types'
import {
  describeReminderCompletionTiming,
  formatFullDate,
  formatMonthDay,
  formatOverdueDuration,
  formatShortDate,
  formatWeekdayShort,
  getWeekStart,
} from '../ui-format'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CalendarDaysIcon,
  CalendarRangeIcon,
  CheckIcon,
  CloseIcon,
  GripIcon,
  ListChecksIcon,
  MinusIcon,
  TrashIcon,
  TrendingUpIcon,
} from './icons'
import { ProjectDailyRow } from './ProjectDailyRow'
import { ActionMenu, Badge, ConfirmDialog, FormDialog, isEditableElement, SidePanel, Tooltip } from './ui'
import type { ActionRunner } from './ui'

type ReminderDialog = 'schedule' | 'completedDate' | 'trash'

export function MonthReminderRow({
  item,
  today,
  overdue = false,
  inPanel = false,
  showDeleteButton = false,
  dateLink,
  pendingKey,
  dragId = null,
  dropPosition = null,
  onJumpToDate,
  onDragStart,
  onDragEnd,
  onDragHover,
  onDragLeave,
  onReorder,
  onAction,
}: {
  item: ReminderDailyItem
  today: ISODate
  overdue?: boolean
  inPanel?: boolean
  showDeleteButton?: boolean
  dateLink?: { date: ISODate; label: string; title?: string }
  pendingKey: string | null
  dragId?: string | null
  dropPosition?: DropPosition | null
  onJumpToDate?: (date: ISODate) => void
  onDragStart?: (id: string) => void
  onDragEnd?: () => void
  onDragHover?: (id: string, position: DropPosition) => void
  onDragLeave?: (id: string) => void
  onReorder?: (fromId: string, targetId: string, position: DropPosition) => Promise<void>
  onAction: ActionRunner
}) {
  const { settings } = useAppSettingsContext()
  const dateFormat = settings.dateFormat
  const { reminder } = item
  const [dialog, setDialog] = useState<ReminderDialog | null>(null)
  const [editingTitle, setEditingTitle] = useState(false)
  const [renameDraft, setRenameDraft] = useState(reminder.title)
  const [renameError, setRenameError] = useState<string | null>(null)
  const [contextAnchor, setContextAnchor] = useState<{ x: number; y: number } | null>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const checkButtonRef = useRef<HTMLButtonElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!editingTitle) return
    renameInputRef.current?.focus({ preventScroll: true })
    renameInputRef.current?.select()
  }, [editingTitle])

  const closeDialog = () => setDialog(null)
  const closeContext = useCallback(() => setContextAnchor(null), [])
  const restoreContextFocus = useCallback(() => {
    if (checkButtonRef.current && !checkButtonRef.current.disabled) {
      checkButtonRef.current.focus({ preventScroll: true })
      return
    }
    rowRef.current?.querySelector<HTMLElement>('.more-button:not(:disabled)')?.focus({ preventScroll: true })
  }, [])
  const rowPrefix = `reminder:${reminder.id}:`
  const rowBusy = pendingKey?.startsWith(rowPrefix) ?? false
  const renamePending = pendingKey === `${rowPrefix}rename`
  const isOverdueItem = overdue || (item.displayType === 'planned' && reminder.status === 'active' && reminder.scheduledDate < today)
  const isDragging = Boolean(onReorder && dragId === reminder.id)
  const canDropHere = Boolean(onReorder && dragId && dragId !== reminder.id && pendingKey === null)

  const startRename = () => {
    if (rowBusy) return
    setRenameDraft(reminder.title)
    setRenameError(null)
    setEditingTitle(true)
  }

  const cancelRename = () => {
    setEditingTitle(false)
    setRenameError(null)
  }

  const commitRename = async (event?: FormEvent) => {
    event?.preventDefault()
    if (renamePending) return
    const trimmed = renameDraft.trim()
    if (!trimmed) {
      setRenameError('Reminder title cannot be empty')
      renameInputRef.current?.focus({ preventScroll: true })
      return
    }
    if (trimmed === reminder.title) {
      cancelRename()
      return
    }
    setRenameError(null)
    const result = await onAction(
      () => api.renameReminder(reminder.id, trimmed, reminder.version),
      'Reminder renamed',
      { key: `${rowPrefix}rename`, invalidate: REMINDER_KEYS },
    )
    if (result.ok) setEditingTitle(false)
    else {
      setRenameError(result.message)
      renameInputRef.current?.focus({ preventScroll: true })
    }
  }

  const toggle = () => void onAction(
    () => reminder.status === 'completed'
      ? api.restoreReminder(reminder.id, reminder.version)
      : api.completeReminder(reminder.id, reminder.version),
    reminder.status === 'completed' ? 'Reminder restored' : 'Reminder completed',
    { key: `${rowPrefix}toggle`, invalidate: REMINDER_KEYS },
  )

  const menuItems = [
    { label: 'Rename', onSelect: startRename },
    { label: 'Reschedule', onSelect: () => setDialog('schedule') },
    ...(reminder.status === 'completed' ? [{ label: 'Edit Completed Date', onSelect: () => setDialog('completedDate') }] : []),
    ...(reminder.status === 'active'
      ? [{ label: 'Cancel Reminder', onSelect: () => void onAction(() => api.cancelReminder(reminder.id, reminder.version), 'Reminder canceled', { key: `${rowPrefix}status`, invalidate: REMINDER_KEYS }) }]
      : [{ label: 'Restore to Active', onSelect: () => void onAction(() => api.restoreReminder(reminder.id, reminder.version), 'Reminder restored', { key: `${rowPrefix}status`, invalidate: REMINDER_KEYS }) }]),
    { label: 'Move to Trash', separator: true, danger: true, onSelect: () => setDialog('trash') },
  ]

  const timing = describeReminderCompletionTiming(reminder)
  const timingHint = (() => {
    if (overdue) return null
    if (reminder.status === 'canceled') {
      return {
        text: reminder.canceledDate ? `Canceled ${formatMonthDay(reminder.canceledDate, dateFormat)}` : 'Canceled',
        title: reminder.canceledDate ? `Canceled on ${formatFullDate(reminder.canceledDate, dateFormat)}` : 'Canceled',
        tone: 'neutral' as const,
      }
    }
    if (!timing) return null
    if (item.displayType === 'completed') {
      return {
        text: `Planned ${formatMonthDay(reminder.scheduledDate, dateFormat)} · ${timing.label}`,
        title: `Planned for ${formatFullDate(reminder.scheduledDate, dateFormat)}, completed on ${formatFullDate(reminder.completedDate!, dateFormat)}`,
        tone: timing.tone,
      }
    }
    if (item.displayType === 'planned' && !item.isPlannedAndCompletedSameDay && reminder.completedDate) {
      return {
        text: `Done ${formatMonthDay(reminder.completedDate, dateFormat)} · ${timing.label}`,
        title: `Planned for ${formatFullDate(reminder.scheduledDate, dateFormat)}, completed on ${formatFullDate(reminder.completedDate, dateFormat)}`,
        tone: timing.tone,
      }
    }
    return {
      text: timing.label,
      title: `Completed on ${formatFullDate(reminder.completedDate!, dateFormat)}`,
      tone: timing.tone,
    }
  })()

  return <>
    <div
      ref={rowRef}
      data-month-stop
      className={`month-reminder-row ${inPanel ? 'in-panel' : 'in-overdue-bar'} ${reminder.status} ${isOverdueItem ? 'overdue' : ''} ${contextAnchor ? 'is-context-target' : ''} ${isDragging ? 'is-dragging' : ''} ${dropPosition ? `drop-${dropPosition}` : ''} ${rowBusy ? 'is-pending' : ''}`}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'F2' && !editingTitle && !isEditableElement(event.target)) {
          event.preventDefault()
          startRename()
        }
      }}
      onContextMenu={(event) => {
        if (editingTitle || rowBusy || isEditableElement(event.target)) return
        event.preventDefault()
        setContextAnchor({ x: event.clientX, y: event.clientY })
      }}
      onDragOver={(event) => {
        if (!canDropHere) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        const rect = event.currentTarget.getBoundingClientRect()
        onDragHover?.(reminder.id, event.clientY < rect.top + rect.height / 2 ? 'before' : 'after')
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onDragLeave?.(reminder.id)
      }}
      onDrop={(event) => {
        if (!canDropHere || !onReorder) return
        event.preventDefault()
        const fromId = event.dataTransfer.getData('text/branchtrace-reminder') || dragId
        const rect = event.currentTarget.getBoundingClientRect()
        const position: DropPosition = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
        onDragEnd?.()
        if (fromId) void onReorder(fromId, reminder.id, position)
      }}
    >
      {onReorder && <button
        type="button"
        className="drag-handle modal-drag-handle"
        aria-label={`Drag to reorder ${reminder.title}`}
        title="Drag to reorder"
        draggable={pendingKey === null && !editingTitle}
        disabled={rowBusy || editingTitle}
        onDragStart={(event) => {
          event.stopPropagation()
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/branchtrace-reminder', reminder.id)
          onDragStart?.(reminder.id)
        }}
        onDragEnd={onDragEnd}
      ><GripIcon size={12} /></button>}

      <button
        ref={checkButtonRef}
        type="button"
        role="checkbox"
        aria-checked={reminder.status === 'completed'}
        aria-label={`${reminder.title}, ${STATUS_TEXT[reminder.status]}`}
        className="reminder-check month-reminder-check"
        disabled={rowBusy || reminder.status === 'canceled'}
        onClick={toggle}
      >
        {reminder.status === 'completed' && <CheckIcon size={10} strokeWidth={2.5} />}
        {reminder.status === 'canceled' && <MinusIcon size={10} strokeWidth={2.3} />}
      </button>

      <div className="month-reminder-content">
        {editingTitle ? <form className="inline-rename-form compact" onSubmit={(event) => void commitRename(event)}>
          <div className="inline-rename-controls">
            <input
              ref={renameInputRef}
              className="inline-edit-input compact"
              value={renameDraft}
              readOnly={renamePending}
              aria-busy={renamePending}
              aria-label="Rename reminder"
              onChange={(event) => { setRenameDraft(event.target.value); if (renameError) setRenameError(null) }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  cancelRename()
                }
              }}
            />
            <button type="submit" className="icon-button inline-confirm-btn compact" disabled={renamePending} aria-label="Save reminder title" title="Save (Enter)" onMouseDown={(event) => event.preventDefault()}><CheckIcon size={12} strokeWidth={2.3} /></button>
            <button type="button" className="icon-button inline-cancel-btn compact" disabled={renamePending} aria-label="Cancel rename" title="Cancel (Esc)" onMouseDown={(event) => event.preventDefault()} onClick={cancelRename}><CloseIcon size={12} /></button>
          </div>
          {renameError && <p className="inline-error" role="alert">{renameError}</p>}
        </form> : <>
          <span className="month-reminder-title" title={`${reminder.title} (Double-click or F2 to rename)`} onDoubleClick={startRename}>{reminder.title}</span>
          <div className="month-reminder-meta">
            {overdue && onJumpToDate && <button
              type="button"
              className="overdue-date-link"
              title={`Planned for ${formatFullDate(reminder.scheduledDate, dateFormat)} · ${formatOverdueDuration(reminder.scheduledDate, today)} · Open day details`}
              onClick={() => onJumpToDate(reminder.scheduledDate)}
            >{inPanel ? `${formatMonthDay(reminder.scheduledDate, dateFormat)} · ${formatOverdueDuration(reminder.scheduledDate, today)}` : formatMonthDay(reminder.scheduledDate, dateFormat)}</button>}
            {overdue && !onJumpToDate && <Badge tone="overdue">{formatShortDate(reminder.scheduledDate, dateFormat)} · {formatOverdueDuration(reminder.scheduledDate, today)}</Badge>}
            {!overdue && dateLink && onJumpToDate && <button
              type="button"
              className="reminder-date-link"
              title={dateLink.title ?? `Open ${formatFullDate(dateLink.date, dateFormat)}`}
              onClick={() => onJumpToDate(dateLink.date)}
            >{dateLink.label}</button>}
            {!overdue && isOverdueItem && <Badge tone="overdue">{formatOverdueDuration(reminder.scheduledDate, today)}</Badge>}
            {timingHint && <span className={`month-reminder-hint ${timingHint.tone === 'early' ? 'tone-early' : ''}`} title={timingHint.title}>{timingHint.text}</span>}
          </div>
        </>}
      </div>

      {!editingTitle && <div className="month-reminder-actions">
        {showDeleteButton && <Tooltip content="Move to Trash" disabled={rowBusy}>
          <button
            type="button"
            className="icon-button reminder-delete-btn"
            disabled={rowBusy}
            aria-label={`Delete reminder ${reminder.title}`}
            onClick={() => setDialog('trash')}
          ><TrashIcon size={13} /></button>
        </Tooltip>}
        <ActionMenu label={`More actions for ${reminder.title}`} items={menuItems} disabled={rowBusy} contextAnchor={contextAnchor} onContextClose={closeContext} onContextRestoreFocus={restoreContextFocus} />
      </div>}
    </div>

    {dialog === 'schedule' && <FormDialog title="Reschedule Reminder" description={reminder.title} label="Scheduled Date" kind="date" initialValue={reminder.scheduledDate} min={today} onClose={closeDialog} onSubmit={(value) => onAction(() => api.updateReminderSchedule(reminder.id, value, reminder.version), 'Schedule updated', { key: `${rowPrefix}schedule`, invalidate: REMINDER_KEYS })} />}
    {dialog === 'completedDate' && <FormDialog title="Edit Completed Date" description={reminder.title} label="Completed Date" kind="date" initialValue={reminder.completedDate ?? today} max={today} onClose={closeDialog} onSubmit={(value) => onAction(() => api.updateReminderCompletedDate(reminder.id, value, reminder.version), 'Completed date updated', { key: `${rowPrefix}completedDate`, invalidate: REMINDER_KEYS })} />}
    {dialog === 'trash' && <ConfirmDialog title="Move to Trash" description={`Move reminder "${reminder.title}" to Trash? You can restore it later.`} confirmLabel="Move to Trash" onClose={closeDialog} onConfirm={() => onAction(() => api.trashReminder(reminder.id), 'Reminder moved to Trash', { key: `${rowPrefix}trash`, invalidate: TRASH_KEYS })} />}
  </>
}

export function DayDetailPanel({
  date,
  monthDay = null,
  dailyDay = null,
  today,
  pendingKey,
  contextMode,
  onStepDay,
  onSummarizeWeek,
  onShowInMonth,
  onOpenProjectDetail,
  onAction,
  onClose,
}: {
  date: ISODate
  monthDay?: MonthDayDto | null
  dailyDay?: DailyDayDto | null
  today: ISODate
  pendingKey: string | null
  contextMode: 'month' | 'range'
  onStepDay: (delta: number) => void
  onSummarizeWeek: (date: ISODate) => void
  onShowInMonth: (date: ISODate) => void
  onOpenProjectDetail: (projectId: string) => void
  onAction: ActionRunner
  onClose: () => void
}) {
  const { settings } = useAppSettingsContext()
  const dateFormat = settings.dateFormat
  const [newTitle, setNewTitle] = useState('')
  const [createError, setCreateError] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; position: DropPosition } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Daily week API strictly takes Monday-aligned weekStart.
  const weekStart = useMemo(() => getWeekStart(date, 'monday'), [date])
  const weekQuery = useQuery({
    queryKey: ['dailyWeek', weekStart],
    queryFn: () => api.getDailyWeek(weekStart),
    enabled: !dailyDay && !monthDay,
    staleTime: 15_000,
  })
  const resolvedDailyDay = useMemo(
    () => dailyDay ?? weekQuery.data?.days.find((entry) => entry.date === date) ?? null,
    [dailyDay, weekQuery.data, date],
  )

  useEffect(() => {
    setNewTitle('')
    setCreateError(null)
  }, [date])

  const canAdd = date >= today
  const isToday = date === today
  const creating = pendingKey === `calendar:${date}:create`

  const plannedSource = monthDay?.plannedReminders ?? resolvedDailyDay?.plannedReminders ?? []
  const crossDaySource = monthDay?.crossDayCompletedReminders ?? resolvedDailyDay?.crossDayCompletedReminders ?? []

  const plannedReminders = useMemo(
    () => [...plannedSource].sort((a, b) => a.reminder.sortOrder - b.reminder.sortOrder || a.reminder.id.localeCompare(b.reminder.id)),
    [plannedSource],
  )

  const addReminder = async (event: FormEvent) => {
    event.preventDefault()
    if (creating) return
    const trimmed = newTitle.trim()
    if (!trimmed) {
      setCreateError('Enter a reminder title first')
      inputRef.current?.focus({ preventScroll: true })
      return
    }
    setCreateError(null)
    const result = await onAction(
      () => api.createReminder(trimmed, date),
      'Reminder added',
      { key: `calendar:${date}:create`, invalidate: REMINDER_KEYS },
    )
    if (result.ok) {
      setNewTitle('')
      inputRef.current?.focus({ preventScroll: true })
    } else {
      setCreateError(result.message)
    }
  }

  const reorderReminders = async (fromId: string, targetId: string, position: DropPosition) => {
    if (pendingKey !== null) return
    const ordered = plannedReminders.map((item) => item.reminder.id)
    const nextIds = computeReorderedIds(ordered, fromId, targetId, position)
    if (!nextIds) return
    await onAction(
      () => api.reorderReminders(date, nextIds),
      'Reminder order saved',
      { key: `reminder:${fromId}:reorder`, invalidate: REMINDER_KEYS },
    )
  }

  const clearDrag = useCallback(() => {
    setDragId(null)
    setDropTarget(null)
  }, [])

  const handleDragHover = useCallback((id: string, position: DropPosition) => {
    setDropTarget((prev) => prev?.id === id && prev.position === position ? prev : { id, position })
  }, [])

  const handleDragLeave = useCallback((id: string) => {
    setDropTarget((prev) => prev?.id === id ? null : prev)
  }, [])

  const completedProjects = monthDay?.completedProjects ?? resolvedDailyDay?.completedProjects ?? []
  const progressedProjects = monthDay?.progressedProjects ?? resolvedDailyDay?.progressedProjects ?? []
  const plannedProjects = useMemo(() => {
    const source = monthDay ?? resolvedDailyDay
    return source ? describeDayPlans(source, today) : []
  }, [monthDay, resolvedDailyDay, today])
  const completedCount = monthDay?.completedProjectCount ?? completedProjects.length
  const progressedCount = monthDay?.progressedProjectCount ?? progressedProjects.length
  const loadingDayData = !monthDay && !resolvedDailyDay && weekQuery.isLoading

  return <SidePanel
    title={`${formatWeekdayShort(date)}, ${formatFullDate(date, dateFormat)}`}
    badge={isToday ? <Badge tone="primary">Today</Badge> : undefined}
    headerActions={<>
      <Tooltip content="Previous day" side="bottom">
        <button type="button" className="icon-button" onClick={() => onStepDay(-1)} aria-label="Previous day"><ArrowLeftIcon size={14} /></button>
      </Tooltip>
      <Tooltip content="Next day" side="bottom">
        <button type="button" className="icon-button" onClick={() => onStepDay(1)} aria-label="Next day"><ArrowRightIcon size={14} /></button>
      </Tooltip>
      {contextMode === 'month' ? <Tooltip content="Summarize this week" side="bottom">
        <button
          type="button"
          className="icon-button"
          onClick={() => onSummarizeWeek(date)}
          aria-label="Summarize the week containing this day"
        ><CalendarRangeIcon size={14} /></button>
      </Tooltip> : <Tooltip content="Show in Month calendar" side="bottom">
        <button
          type="button"
          className="icon-button"
          onClick={() => onShowInMonth(date)}
          aria-label="Show this day in Month calendar"
        ><CalendarDaysIcon size={14} /></button>
      </Tooltip>}
    </>}
    onClose={onClose}
  >
    <section className="day-panel-section">
      <div className="day-panel-section-title">
        <span>Reminders</span>
        <span className="count-label">{plannedReminders.length}</span>
      </div>

      {canAdd ? <form className="day-panel-create" onSubmit={(event) => void addReminder(event)}>
        <input
          ref={inputRef}
          className="form-input"
          value={newTitle}
          readOnly={creating}
          aria-busy={creating}
          onChange={(event) => { setNewTitle(event.target.value); if (createError) setCreateError(null) }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && newTitle) {
              event.preventDefault()
              event.stopPropagation()
              setNewTitle('')
            }
          }}
          placeholder="Add reminder for this day…"
          aria-label={`Add reminder for ${formatFullDate(date, dateFormat)}`}
        />
        <button type="submit" className="primary-button btn-sm" disabled={creating || !newTitle.trim()}>
          {creating ? 'Adding…' : 'Add'}
        </button>
      </form> : <p className="day-panel-past-note">Past date — new reminders can only be scheduled for today or future dates.</p>}
      {createError && <p className="inline-error" role="alert">{createError}</p>}

      {loadingDayData ? <p className="muted">Loading reminders…</p> : plannedReminders.length > 0 ? <div className="day-panel-items">
        {plannedReminders.map((item) => <MonthReminderRow
          key={`panel-planned-${item.reminder.id}`}
          item={item}
          today={today}
          pendingKey={pendingKey}
          inPanel
          showDeleteButton
          dragId={dragId}
          dropPosition={dropTarget?.id === item.reminder.id ? dropTarget.position : null}
          onDragStart={setDragId}
          onDragEnd={clearDrag}
          onDragHover={handleDragHover}
          onDragLeave={handleDragLeave}
          onReorder={plannedReminders.length > 1 ? reorderReminders : undefined}
          onAction={onAction}
        />)}
      </div> : <div className="day-panel-empty">No reminders scheduled for this day.</div>}
    </section>

    {plannedProjects.length > 0 && <section className="day-panel-section">
      <div className="day-panel-section-title tone-plan">
        <ListChecksIcon size={13} strokeWidth={2.1} />
        <span>Planned Projects</span>
        <span className="count-label">{plannedProjects.length}</span>
      </div>
      <div className="day-panel-items">
        {plannedProjects.map((entry) => <DayPlannedProjectRow
          key={entry.projectId}
          entry={entry}
          date={date}
          editable={canAdd}
          pendingKey={pendingKey}
          onOpenProjectDetail={onOpenProjectDetail}
          onAction={onAction}
        />)}
      </div>
    </section>}

    {crossDaySource.length > 0 && <section className="day-panel-section">
      <div className="day-panel-section-title">
        <span>Completed from Other Dates</span>
        <span className="count-label">{crossDaySource.length}</span>
      </div>
      <div className="day-panel-items">
        {crossDaySource.map((item) => <MonthReminderRow
          key={`panel-cross-${item.reminder.id}`}
          item={item}
          today={today}
          pendingKey={pendingKey}
          inPanel
          showDeleteButton
          onAction={onAction}
        />)}
      </div>
    </section>}

    {(completedCount > 0 || completedProjects.length > 0) && <section className="day-panel-section">
      <div className="day-panel-section-title tone-completed">
        <CheckIcon size={13} strokeWidth={2.3} />
        <span>Completed Projects</span>
        <span className="count-label">{completedCount}</span>
      </div>
      {loadingDayData ? <p className="muted">Loading projects…</p> : <div className="day-panel-items">
        {completedProjects.map((item) => <ProjectDailyRow key={item.projectId} item={item} completed onOpenProjectDetail={onOpenProjectDetail} />)}
      </div>}
    </section>}

    {(progressedCount > 0 || progressedProjects.length > 0) && <section className="day-panel-section">
      <div className="day-panel-section-title tone-progress">
        <TrendingUpIcon size={13} strokeWidth={2} />
        <span>Project Progress</span>
        <span className="count-label">{progressedCount}</span>
      </div>
      {loadingDayData ? <p className="muted">Loading progress records…</p> : <div className="day-panel-items">
        {progressedProjects.map((item) => <ProjectDailyRow key={item.projectId} item={item} onOpenProjectDetail={onOpenProjectDetail} />)}
      </div>}
    </section>}
  </SidePanel>
}

const PLAN_STATE_META: Record<DayPlanStatus, { label: string; tone: 'primary' | 'completed' | 'neutral'; iconColor: string }> = {
  planned: { label: 'Planned', tone: 'primary', iconColor: 'var(--color-primary)' },
  achieved: { label: 'Achieved', tone: 'completed', iconColor: 'var(--color-completed)' },
  missed: { label: 'Missed', tone: 'neutral', iconColor: 'var(--color-text-muted)' },
}

function DayPlannedProjectRow({
  entry,
  date,
  editable,
  pendingKey,
  onOpenProjectDetail,
  onAction,
}: {
  entry: DescribedDayPlanItem
  date: ISODate
  editable: boolean
  pendingKey: string | null
  onOpenProjectDetail: (projectId: string) => void
  onAction: ActionRunner
}) {
  const { item, state } = entry
  const metaStyle = PLAN_STATE_META[state]
  const parentSummary = formatProjectParentSummary(item.parentPath)
  const subtitle = [parentSummary, item.shortId].filter(Boolean).join(' · ')
  const fullPath = [...item.parentPath, item.title].join(' / ')
  const removePending = pendingKey === `plan:${item.projectId}:remove`

  const removeFromPlan = () => {
    void onAction(
      () => api.removeProjectFromPlan(date, item.projectId),
      () => ({
        message: 'Removed from daily plan',
        action: item.status === 'active' ? {
          label: 'Undo',
          undoTitle: 'Remove from Plan',
          onClick: () => void onAction(
            () => api.addProjectsToPlan(date, [item.projectId]),
            'Restored to daily plan',
            { key: 'undo', invalidate: PLAN_KEYS },
          ),
          redo: () => void onAction(
            () => api.removeProjectFromPlan(date, item.projectId),
            'Removed from daily plan',
            { key: 'undo', invalidate: PLAN_KEYS },
          ),
        } : undefined,
      }),
      { key: `plan:${item.projectId}:remove`, invalidate: PLAN_KEYS },
    )
  }

  return <div className={`day-plan-row ${removePending ? 'is-pending' : ''}`}>
    <button
      type="button"
      className={`daily-item day-plan-item ${state}`}
      onClick={() => onOpenProjectDetail(item.projectId)}
      title={`${metaStyle.label} · ${fullPath}`}
    >
      <span className="item-icon" style={{ color: metaStyle.iconColor }} aria-hidden="true">
        <ListChecksIcon size={13} strokeWidth={2.1} />
      </span>
      <span className="item-text">
        <span className="item-heading">
          <strong>{item.title}</strong>
          <Badge tone={metaStyle.tone}>{metaStyle.label}</Badge>
        </span>
        {subtitle && <small>{subtitle}</small>}
      </span>
    </button>
    {editable && <Tooltip content="Remove from plan" disabled={removePending || pendingKey !== null}>
      <button
        type="button"
        className="icon-button day-plan-remove-btn"
        disabled={removePending || pendingKey !== null}
        aria-label={`Remove ${item.title} from plan`}
        onClick={removeFromPlan}
      ><CloseIcon size={13} /></button>
    </Tooltip>}
  </div>
}
