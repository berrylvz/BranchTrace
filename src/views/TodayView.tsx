import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { api } from '../api'
import { MonthReminderRow } from '../components/DayDetailPanel'
import {
  CheckIcon,
  ChevronDownIcon,
  ClockAlertIcon,
  CloseIcon,
  CornerUpRightIcon,
  GripIcon,
  ListChecksIcon,
  PlusIcon,
  TrendingUpIcon,
} from '../components/icons'
import { PlanProjectsDialog } from '../components/PlanProjectsDialog'
import { Badge, DateNavigator, EmptyState, StatusIcon, Tooltip } from '../components/ui'
import type { ActionRunner } from '../components/ui'
import { STATUS_TEXT } from '../constants'
import type { DropPosition } from '../constants'
import { DAILY_PLAN_FOCUS_LIMIT, derivePlanItemState, summarizePlan } from '../daily-plan'
import { useGlobalShortcut, usePeriodNavigationShortcuts } from '../hooks/useGlobalShortcut'
import { formatShortcut } from '../platform'
import type { DesktopOs } from '../platform'
import { computeGroupedReorderedIds } from '../project-tree'
import { PLAN_KEYS, PROJECT_KEYS, REMINDER_KEYS } from '../query-keys'
import { formatProjectParentSummary } from '../range-summary'
import { useAppSettingsContext } from '../SettingsContext'
import type { DailyPlanDto, DailyPlanItemDto, ISODate, ProjectDailyItem, ProjectDto, ReminderDailyItem } from '../types'
import { addDays, formatFullDate, formatWeekdayShort } from '../ui-format'

export function TodayView({
  plan,
  projects,
  date,
  today,
  loading,
  pendingKey,
  focusReminderTick,
  os,
  sidebarToggle,
  onDateChange,
  onOpenProjectDetail,
  onAction,
}: {
  plan: DailyPlanDto | undefined
  projects: ProjectDto[]
  date: ISODate
  today: ISODate
  loading: boolean
  pendingKey: string | null
  focusReminderTick: number
  os: DesktopOs
  sidebarToggle?: ReactNode
  onDateChange: (nextDate: ISODate) => void
  onOpenProjectDetail: (projectId: string) => void
  onAction: ActionRunner
}) {
  const { settings } = useAppSettingsContext()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [unplannedExpanded, setUnplannedExpanded] = useState(false)
  const unplannedListId = useId()
  const [newReminderTitle, setNewReminderTitle] = useState('')
  const [reminderError, setReminderError] = useState<string | null>(null)
  const [dragPlanId, setDragPlanId] = useState<string | null>(null)
  const [dropPlanTarget, setDropPlanTarget] = useState<{ id: string; position: DropPosition } | null>(null)
  const [dragReminderId, setDragReminderId] = useState<string | null>(null)
  const [dropReminderTarget, setDropReminderTarget] = useState<{ id: string; position: DropPosition } | null>(null)
  const reminderInputRef = useRef<HTMLInputElement>(null)

  const effectiveToday = plan?.today ?? today
  const editable = plan ? plan.editable : date >= effectiveToday
  const isToday = date === effectiveToday
  const isPast = date < effectiveToday
  const isFuture = date > effectiveToday

  useEffect(() => {
    if (focusReminderTick > 0 && editable) {
      reminderInputRef.current?.focus({ preventScroll: true })
    }
  }, [focusReminderTick, editable])

  useEffect(() => {
    setReminderError(null)
    setUnplannedExpanded(false)
    setDragPlanId(null)
    setDropPlanTarget(null)
    setDragReminderId(null)
    setDropReminderTarget(null)
  }, [date])

  const stepDate = useCallback((delta: number) => {
    onDateChange(addDays(date, delta))
  }, [date, onDateChange])

  const jumpToToday = useCallback(() => {
    onDateChange(effectiveToday)
  }, [effectiveToday, onDateChange])

  usePeriodNavigationShortcuts(stepDate, jumpToToday, { enabled: settings.singleKeyShortcuts })

  useGlobalShortcut((event) => {
    if (event.key.toLowerCase() === 'p' && editable) {
      event.preventDefault()
      setPickerOpen(true)
    }
  }, { enabled: settings.singleKeyShortcuts })

  const plannedIds = useMemo(
    () => new Set((plan?.items ?? []).map((item) => item.project.projectId)),
    [plan?.items],
  )

  const summary = useMemo(
    () => summarizePlan(plan ?? { date, today: effectiveToday, items: [], unplannedProgressed: [] }),
    [plan, date, effectiveToday],
  )

  const headingLabel = useMemo(() => {
    if (date === effectiveToday) return 'Today'
    if (date === addDays(effectiveToday, -1)) return 'Yesterday'
    if (date === addDays(effectiveToday, 1)) return 'Tomorrow'
    return 'Daily Plan'
  }, [date, effectiveToday])

  const dateSubtitle = `${formatWeekdayShort(date)}, ${formatFullDate(date, settings.dateFormat)}`

  const planItems = plan?.items ?? []
  const planSections = [
    { label: 'Unlogged', items: planItems.filter((item) => !item.progressedOnDate) },
    { label: 'Logged', items: planItems.filter((item) => item.progressedOnDate) },
  ]
  const reminders = plan?.reminders ?? []
  const pendingReminders = reminders.filter((item) => item.reminder.status === 'active')
  const finishedReminders = reminders.filter((item) => item.reminder.status !== 'active')
  const overdueReminders = isToday ? (plan?.overdueReminders ?? []) : []
  const reminderCount = reminders.length + overdueReminders.length

  const clearPlanDrag = useCallback(() => {
    setDragPlanId(null)
    setDropPlanTarget(null)
  }, [])

  const reorderPlan = async (groupIds: string[], fromId: string, targetId: string, position: DropPosition) => {
    if (!plan || !editable || pendingKey !== null) return
    const currentIds = plan.items.map((item) => item.project.projectId)
    const nextIds = computeGroupedReorderedIds(currentIds, groupIds, fromId, targetId, position)
    if (!nextIds) return
    await onAction(
      () => api.reorderDailyPlan(date, nextIds),
      'Plan order saved',
      { key: `plan:${date}:reorder`, invalidate: PLAN_KEYS },
    )
  }

  const clearReminderDrag = useCallback(() => {
    setDragReminderId(null)
    setDropReminderTarget(null)
  }, [])

  const reorderReminders = async (groupIds: string[], fromId: string, targetId: string, position: DropPosition) => {
    if (pendingKey !== null) return
    const currentIds = reminders.filter((item) => item.displayType === 'planned').map((item) => item.reminder.id)
    const nextIds = computeGroupedReorderedIds(currentIds, groupIds, fromId, targetId, position)
    if (!nextIds) return
    await onAction(
      () => api.reorderReminders(date, nextIds),
      'Reminder order saved',
      { key: `reminder:${date}:reorder`, invalidate: REMINDER_KEYS },
    )
  }

  const handleCarryOver = () => {
    const yesterday = addDays(effectiveToday, -1)
    void onAction(
      () => api.carryOverDailyPlan(yesterday, effectiveToday),
      (result) => (result.carriedCount > 0
        ? `Carried over ${result.carriedCount} ${result.carriedCount === 1 ? 'project' : 'projects'} from yesterday`
        : 'All unfinished projects are already in today\'s plan'),
      { key: 'plan:carry-over', invalidate: PLAN_KEYS },
    )
  }

  const handleQuickAddReminder = async (event: FormEvent) => {
    event.preventDefault()
    if (!editable || pendingKey === 'today:create-reminder') return
    const trimmed = newReminderTitle.trim()
    if (!trimmed) {
      setReminderError('Reminder title cannot be empty')
      reminderInputRef.current?.focus({ preventScroll: true })
      return
    }
    setReminderError(null)
    const result = await onAction(
      () => api.createReminder(trimmed, date),
      'Reminder added',
      { key: 'today:create-reminder', invalidate: REMINDER_KEYS },
    )
    if (result.ok) {
      setNewReminderTitle('')
      reminderInputRef.current?.focus({ preventScroll: true })
    } else {
      setReminderError(result.message)
      reminderInputRef.current?.focus({ preventScroll: true })
    }
  }

  const carryOverBusy = pendingKey === 'plan:carry-over'
  const addingReminder = pendingKey === 'today:create-reminder'
  const unplannedAll = plan?.unplannedProgressed ?? []

  const renderReminder = (item: ReminderDailyItem, groupIds: string[]) => {
    const id = item.reminder.id
    const canDrag = groupIds.length > 1 && item.displayType === 'planned'
    return <MonthReminderRow
      key={`${item.displayType}-${id}`}
      item={item}
      today={effectiveToday}
      overdue={item.displayType === 'overdue'}
      inPanel
      showDeleteButton
      pendingKey={pendingKey}
      dragId={canDrag && dragReminderId && groupIds.includes(dragReminderId) ? dragReminderId : null}
      dropPosition={dropReminderTarget?.id === id ? dropReminderTarget.position : null}
      onJumpToDate={onDateChange}
      onDragStart={canDrag ? setDragReminderId : undefined}
      onDragEnd={canDrag ? clearReminderDrag : undefined}
      onDragHover={(targetId, position) => setDropReminderTarget((prev) => (
        prev?.id === targetId && prev.position === position ? prev : { id: targetId, position }
      ))}
      onDragLeave={(targetId) => setDropReminderTarget((prev) => (prev?.id === targetId ? null : prev))}
      onReorder={canDrag ? (fromId, targetId, position) => reorderReminders(groupIds, fromId, targetId, position) : undefined}
      onAction={onAction}
    />
  }

  const addUnplannedToPlan = (item: ProjectDailyItem) => {
    void onAction(
      () => api.addProjectsToPlan(date, [item.projectId]),
      () => ({
        message: `Added "${item.title}" to plan`,
        action: {
          label: 'Undo',
          undoTitle: 'Add to Plan',
          onClick: () => void onAction(
            () => api.removeProjectFromPlan(date, item.projectId),
            'Removed from plan',
            { key: 'undo', invalidate: PLAN_KEYS },
          ),
          redo: () => void onAction(
            () => api.addProjectsToPlan(date, [item.projectId]),
            `Re-added "${item.title}" to plan`,
            { key: 'undo', invalidate: PLAN_KEYS },
          ),
        },
      }),
      { key: `plan:${item.projectId}:add-unplanned`, invalidate: PLAN_KEYS },
    )
  }

  return <section className="view-stack today-view" aria-label="Daily Plan">
    <div className="page-toolbar" data-tauri-drag-region>
      <div className="today-toolbar-left">
        <div className="page-title">
          {sidebarToggle}
          <h1>{headingLabel}</h1>
          <span className="period-label">{dateSubtitle}</span>
          {isPast && <Badge tone="neutral">Read-only review</Badge>}
          {isFuture && <Badge tone="primary">Planning ahead</Badge>}
        </div>
        <DateNavigator
          onPrev={() => stepDate(-1)}
          onToday={jumpToToday}
          onNext={() => stepDate(1)}
          todayLabel="Today"
          isCurrent={isToday}
          prevLabel="Previous day"
          nextLabel="Next day"
        />
      </div>

      <div className="page-toolbar-actions">
        {summary.planned > 0 && <Tooltip content={`${summary.achieved} of ${summary.planned} planned projects logged progress on ${date}`}>
          <div className="today-log-pill">
            <span className="today-log-bar" aria-hidden="true">
              <span className="today-log-fill" style={{ width: `${summary.rate ?? 0}%` }} />
            </span>
            <span className="tabular-nums">
              <strong>{summary.achieved}/{summary.planned}</strong> logged
            </span>
          </div>
        </Tooltip>}
        {editable && <Tooltip content="Choose active projects for this day" shortcut={settings.singleKeyShortcuts ? 'P' : undefined} disabled={loading}>
          <button
            type="button"
            className="primary-button"
            disabled={loading}
            onClick={() => setPickerOpen(true)}
          >
            <PlusIcon size={14} />
            <span>Add Projects</span>
          </button>
        </Tooltip>}
      </div>
    </div>

    <div className="today-grid">
      <div className="today-primary-col">
        <section className={`today-card card ${dragPlanId ? 'is-reordering' : ''}`} aria-label="Planned projects">
          <header className="today-card-header">
            <div className="today-card-title">
              <ListChecksIcon size={15} />
              <h2>Planned Projects</h2>
              <span className="count-label">{summary.planned}</span>
            </div>
            {editable && summary.planned > DAILY_PLAN_FOCUS_LIMIT && <span className="today-focus-hint">
              Focus tip: aim for {DAILY_PLAN_FOCUS_LIMIT} or fewer
            </span>}
          </header>

          {isToday && plan && plan.carryOverCandidateCount > 0 && <div className="today-carryover-inline" role="region" aria-label="Unfinished projects from yesterday">
            <div className="today-carryover-copy">
              <CornerUpRightIcon size={14} />
              <span>
                <strong>{plan.carryOverCandidateCount}</strong> unfinished {plan.carryOverCandidateCount === 1 ? 'project' : 'projects'} from yesterday
              </span>
            </div>
            <button
              type="button"
              className="secondary-button btn-sm"
              disabled={carryOverBusy || pendingKey !== null}
              onClick={handleCarryOver}
            >
              <CornerUpRightIcon size={12} />
              <span>{carryOverBusy ? 'Carrying over…' : 'Carry Over to Today'}</span>
            </button>
          </div>}

          {loading && !plan ? <div className="loading-state">Loading daily plan…</div> : !plan || plan.items.length === 0 ? <EmptyState
            title={editable ? 'No projects planned yet.' : 'No projects were planned for this day.'}
            description={editable
              ? 'Pick 3–5 active projects you intend to move forward on this day.'
              : 'Past plans are read-only for accurate plan-vs-actual reflection.'}
            action={editable ? <button type="button" className="primary-button btn-sm" onClick={() => setPickerOpen(true)}>
              <PlusIcon size={13} /><span>Add Projects</span>
            </button> : undefined}
          /> : <div className="today-plan-sections">
            {planSections.filter(({ items }) => items.length > 0).map(({ label, items }) => {
              const groupIds = items.map((item) => item.project.projectId)
              const groupDragId = dragPlanId && groupIds.includes(dragPlanId) ? dragPlanId : null
              return <section key={label} aria-label={`${label} planned projects`} className={`today-plan-list ${label === 'Logged' ? 'is-logged' : ''}`}>
                <h3 className="today-section-title">{label}</h3>
                {items.map((item) => <PlanItemRow
                  key={item.project.projectId}
                  item={item}
                  date={date}
                  today={effectiveToday}
                  editable={editable}
                  canReorder={editable && groupIds.length > 1}
                  pendingKey={pendingKey}
                  dragId={groupDragId}
                  dropPosition={dropPlanTarget?.id === item.project.projectId ? dropPlanTarget.position : null}
                  onOpenProjectDetail={onOpenProjectDetail}
                  onDragStart={setDragPlanId}
                  onDragEnd={clearPlanDrag}
                  onDragHover={(id, pos) => setDropPlanTarget((prev) => (prev?.id === id && prev.position === pos ? prev : { id, position: pos }))}
                  onDragLeave={(id) => setDropPlanTarget((prev) => (prev?.id === id ? null : prev))}
                  onReorder={(fromId, targetId, position) => reorderPlan(groupIds, fromId, targetId, position)}
                  onAction={onAction}
                />)}
              </section>
            })}
          </div>}
        </section>

        {unplannedAll.length > 0 && <section className="today-card card" aria-label="Unplanned progress">
          <header className="today-card-header">
            <div className="today-card-title">
              <TrendingUpIcon size={15} />
              <h2>Unplanned Progress</h2>
              <span className="count-label">{unplannedAll.length}</span>
            </div>
            <button
              type="button"
              className="text-button today-unplanned-toggle"
              aria-label={unplannedExpanded ? 'Hide unplanned progress' : 'Show unplanned progress'}
              aria-expanded={unplannedExpanded}
              aria-controls={unplannedListId}
              onClick={() => setUnplannedExpanded((prev) => !prev)}
            >
              {unplannedExpanded ? 'Hide' : 'Show'}
              <ChevronDownIcon size={13} />
            </button>
          </header>
          <div id={unplannedListId} className="today-unplanned-list" hidden={!unplannedExpanded}>
            {unplannedExpanded && unplannedAll.map((item) => {
              const parentSummary = formatProjectParentSummary(item.parentPath)
              const meta = [parentSummary, item.shortId].filter(Boolean).join(' · ')
              const fullPath = [...item.parentPath, item.title].join(' / ')
              const addPending = pendingKey === `plan:${item.projectId}:add-unplanned`
              const canAddToPlan = editable && item.status === 'active'
              return <div key={item.projectId} className={`unplanned-row ${addPending ? 'is-pending' : ''}`}>
                <button
                  type="button"
                  className="unplanned-row-main"
                  onClick={() => onOpenProjectDetail(item.projectId)}
                  title={fullPath}
                >
                  <span className="unplanned-row-icon" aria-hidden="true">
                    <TrendingUpIcon size={13} strokeWidth={2} />
                  </span>
                  <span className="unplanned-row-title">{item.title}</span>
                  {meta && <span className="unplanned-row-meta">{meta}</span>}
                </button>
                {canAddToPlan && <Tooltip content="Add to this day's plan" disabled={addPending || pendingKey !== null}>
                  <button
                    type="button"
                    className="ghost-button btn-sm unplanned-add-btn"
                    disabled={addPending || pendingKey !== null}
                    onClick={() => addUnplannedToPlan(item)}
                  >
                    <PlusIcon size={12} />
                    <span>{addPending ? 'Adding…' : 'Add to Plan'}</span>
                  </button>
                </Tooltip>}
              </div>
            })}
          </div>
        </section>}
      </div>

      <div className="today-secondary-col">
        <section className="today-card card" aria-label="Reminders for this day">
          <header className="today-card-header">
            <div className="today-card-title">
              <h2>Reminders</h2>
              <span className="count-label">{reminderCount}</span>
            </div>
          </header>

          {editable && <form className="today-reminder-form" onSubmit={(event) => void handleQuickAddReminder(event)}>
            <div className="today-reminder-input-row">
              <input
                ref={reminderInputRef}
                className="create-input"
                value={newReminderTitle}
                readOnly={addingReminder}
                aria-busy={addingReminder}
                onChange={(event) => { setNewReminderTitle(event.target.value); if (reminderError) setReminderError(null) }}
                onKeyDown={(event) => { if (event.key === 'Escape') { setNewReminderTitle(''); setReminderError(null) } }}
                placeholder={`Add reminder for ${isToday ? 'today' : formatFullDate(date, settings.dateFormat)}… (${settings.singleKeyShortcuts ? 'N' : formatShortcut('Mod+N', os)})`}
                aria-label="New reminder for this day"
              />
              <button type="submit" className="secondary-button btn-sm" disabled={addingReminder || !newReminderTitle.trim()}>
                <PlusIcon size={13} /><span>{addingReminder ? 'Adding…' : 'Add'}</span>
              </button>
            </div>
            {reminderError && <p className="inline-error" role="alert">{reminderError}</p>}
          </form>}

          {loading && !plan ? <div className="loading-state">Loading reminders…</div> : reminderCount === 0 ? <EmptyState
            title="No reminders for this day."
            description={editable ? 'Add standalone tasks or time-specific errands above.' : undefined}
          /> : <div className="today-reminder-list">
            {[
              { label: 'Pending', items: pendingReminders, overdue: overdueReminders },
              { label: 'Completed & Canceled', items: finishedReminders, overdue: [] },
            ].filter(({ items, overdue }) => items.length > 0 || overdue.length > 0).map(({ label, items, overdue }) => {
              const groupIds = items.filter((item) => item.displayType === 'planned').map((item) => item.reminder.id)
              return <section key={label} aria-label={`${label} reminders`} className="today-reminder-section">
                <h3 className="today-section-title">{label}</h3>
                {overdue.length > 0 && <section className="today-overdue-reminders" aria-label="Overdue reminders">
                  <h4 className="today-overdue-title"><ClockAlertIcon size={13} />Overdue</h4>
                  {overdue.map((item) => renderReminder(item, []))}
                </section>}
                {items.map((item) => renderReminder(item, groupIds))}
              </section>
            })}
          </div>}
        </section>
      </div>
    </div>

    {pickerOpen && <PlanProjectsDialog
      date={date}
      today={effectiveToday}
      projects={projects}
      plannedIds={plannedIds}
      onClose={() => setPickerOpen(false)}
      onSubmit={(projectIds) => onAction(
        () => api.addProjectsToPlan(date, projectIds),
        `Added ${projectIds.length} ${projectIds.length === 1 ? 'project' : 'projects'} to plan`,
        { key: `plan:${date}:add`, invalidate: PLAN_KEYS },
      )}
    />}
  </section>
}

function PlanItemRow({
  item,
  date,
  today,
  editable,
  canReorder,
  pendingKey,
  dragId,
  dropPosition,
  onOpenProjectDetail,
  onDragStart,
  onDragEnd,
  onDragHover,
  onDragLeave,
  onReorder,
  onAction,
}: {
  item: DailyPlanItemDto
  date: ISODate
  today: ISODate
  editable: boolean
  canReorder: boolean
  pendingKey: string | null
  dragId: string | null
  dropPosition: DropPosition | null
  onOpenProjectDetail: (projectId: string) => void
  onDragStart: (id: string) => void
  onDragEnd: () => void
  onDragHover: (id: string, position: DropPosition) => void
  onDragLeave: (id: string) => void
  onReorder: (fromId: string, targetId: string, position: DropPosition) => Promise<void>
  onAction: ActionRunner
}) {
  const { project } = item
  const state = derivePlanItemState(item, date, today)
  const isToday = date === today
  const parentSummary = formatProjectParentSummary(project.parentPath)
  const meta = [parentSummary, project.shortId].filter(Boolean).join(' · ')
  const fullPath = [...project.parentPath, project.title].join(' / ')

  const rowKeyPrefix = `plan:${project.projectId}:`
  const progressPending = pendingKey === `${rowKeyPrefix}progress`
  const removePending = pendingKey === `${rowKeyPrefix}remove`
  const rowBusy = progressPending || removePending
  const isDragging = canReorder && dragId === project.projectId
  const canDropHere = Boolean(canReorder && dragId && dragId !== project.projectId && pendingKey === null)

  const toggleProgress = () => {
    const nextPresent = !item.progressedOnDate
    void onAction(
      () => api.setProjectProgress(project.projectId, today, nextPresent, item.projectVersion),
      (updated) => ({
        message: nextPresent ? 'Progress logged' : 'Today\'s progress removed',
        action: {
          label: 'Undo',
          undoTitle: nextPresent ? 'Log Progress' : 'Remove Progress',
          onClick: () => void onAction(
            () => api.setProjectProgress(updated.id, today, !nextPresent, updated.version),
            nextPresent ? 'Progress undone' : 'Progress restored',
            { key: 'undo', invalidate: PROJECT_KEYS },
          ),
        },
      }),
      { key: `${rowKeyPrefix}progress`, invalidate: PROJECT_KEYS },
    )
  }

  const removeFromPlan = () => {
    void onAction(
      () => api.removeProjectFromPlan(date, project.projectId),
      () => ({
        message: 'Removed from daily plan',
        action: project.status === 'active' ? {
          label: 'Undo',
          undoTitle: 'Remove from Plan',
          onClick: () => void onAction(
            () => api.addProjectsToPlan(date, [project.projectId]),
            'Restored to daily plan',
            { key: 'undo', invalidate: PLAN_KEYS },
          ),
          redo: () => void onAction(
            () => api.removeProjectFromPlan(date, project.projectId),
            'Removed from daily plan',
            { key: 'undo', invalidate: PLAN_KEYS },
          ),
        } : undefined,
      }),
      { key: `${rowKeyPrefix}remove`, invalidate: PLAN_KEYS },
    )
  }

  return <div
    className={`plan-item-row state-${state} ${isDragging ? 'is-dragging' : ''} ${dropPosition ? `drop-${dropPosition}` : ''} ${rowBusy ? 'is-pending' : ''}`}
    onDragOver={(event) => {
      if (!canDropHere) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      const rect = event.currentTarget.getBoundingClientRect()
      onDragHover(project.projectId, event.clientY < rect.top + rect.height / 2 ? 'before' : 'after')
    }}
    onDragLeave={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onDragLeave(project.projectId)
    }}
    onDrop={(event) => {
      if (!canDropHere) return
      event.preventDefault()
      const fromId = event.dataTransfer.getData('text/branchtrace-plan') || dragId
      const rect = event.currentTarget.getBoundingClientRect()
      const position: DropPosition = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      onDragEnd()
      if (fromId) void onReorder(fromId, project.projectId, position)
    }}
  >
    {canReorder ? <button
      type="button"
      className="drag-handle plan-drag-handle"
      aria-label={`Drag to reorder ${project.title}`}
      title="Drag to reorder"
      draggable={pendingKey === null}
      disabled={rowBusy}
      onDragStart={(event) => {
        event.stopPropagation()
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/branchtrace-plan', project.projectId)
        onDragStart(project.projectId)
      }}
      onDragEnd={onDragEnd}
    ><GripIcon size={13} /></button> : null}

    <span className={`plan-state-indicator state-${state}`} aria-hidden="true">
      {state === 'achieved'
        ? <CheckIcon size={11} strokeWidth={2.5} />
        : state === 'missed'
          ? <CloseIcon size={10} strokeWidth={2.5} />
          : state === 'closed'
            ? <StatusIcon status={project.status} size="sm" />
            : null}
    </span>

    <button
      type="button"
      className="plan-item-main"
      onClick={() => onOpenProjectDetail(project.projectId)}
      title={`${fullPath} — Click for details`}
    >
      <span className="plan-item-title">{project.title}</span>
      {meta && <span className="plan-item-meta">{meta}</span>}
    </button>

    <div className="plan-item-actions">
      {isToday && project.status === 'active' ? <button
        type="button"
        className={`progress-button ${item.progressedOnDate ? 'checked' : ''}`}
        disabled={progressPending}
        aria-busy={progressPending}
        aria-pressed={item.progressedOnDate}
        onClick={toggleProgress}
        title={item.progressedOnDate ? 'Logged today · Click to remove today\'s progress' : 'Log progress for today'}
      >
        {item.progressedOnDate
          ? <><CheckIcon size={12} strokeWidth={2.4} /><span>Logged</span></>
          : <><PlusIcon size={12} strokeWidth={2.2} /><span>Log</span></>}
      </button> : state === 'achieved' ? <Badge tone="progress">Logged</Badge>
        : state === 'missed' ? <Badge tone="danger">Missed</Badge>
          : state === 'closed' ? <Badge tone={project.status === 'completed' ? 'completed' : 'canceled'}>{STATUS_TEXT[project.status]}</Badge>
            : <Badge tone="neutral">Planned</Badge>}

      {editable && <Tooltip content="Remove from plan" disabled={rowBusy}>
        <button
          type="button"
          className="icon-button plan-remove-btn"
          disabled={rowBusy}
          aria-label={`Remove ${project.title} from plan`}
          onClick={removeFromPlan}
        ><CloseIcon size={13} /></button>
      </Tooltip>}
    </div>
  </div>
}
