import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api'
import { STATUS_TEXT } from '../constants'
import { canArchiveProject, getProjectInactiveDays } from '../project-filters'
import { PLAN_KEYS, PROJECT_KEYS, TRASH_KEYS } from '../query-keys'
import { useAppSettingsContext } from '../SettingsContext'
import type { ISODate, ProjectDetailDto, ProjectDto } from '../types'
import { formatFullDate, formatShortDate, formatTrashTimestamp, groupProgressDatesByMonth } from '../ui-format'
import { ActivityTimeline } from './ActivityTimeline'
import { ArchiveIcon, ArchiveRestoreIcon, CalendarIcon, CheckIcon, CloseIcon, ListChecksIcon, LocateIcon, PlusIcon, TrashIcon } from './icons'
import { MoveProjectDialog } from './MoveProjectDialog'
import { Badge, ConfirmDialog, FormDialog, LoadError, SidePanel, StatusIcon, Tooltip } from './ui'
import type { ActionRunner } from './ui'

type DetailDialog = 'terminal' | 'move' | 'trash'

export function ProjectDetailPanel({
  detail,
  projects,
  loading,
  error,
  today,
  pendingKey,
  showLocateButton = true,
  overlay = false,
  retry,
  onClose,
  onLocate,
  onOpenCalendar,
  onStartAddChild,
  onAction,
}: {
  detail: ProjectDetailDto | undefined
  projects: ProjectDto[]
  loading: boolean
  error: unknown
  today: ISODate
  pendingKey: string | null
  showLocateButton?: boolean
  overlay?: boolean
  retry: () => void
  onClose: () => void
  onLocate: (id: string) => void
  onOpenCalendar: (id: string) => void
  onStartAddChild: (id: string) => void
  onAction: ActionRunner
}) {
  const { settings } = useAppSettingsContext()
  const [dialog, setDialog] = useState<DetailDialog | null>(null)
  const monthGroups = useMemo(() => detail ? groupProgressDatesByMonth(detail.progressDates) : [], [detail])
  const childCounts = useMemo(() => {
    if (!detail) return { visible: 0, archived: 0 }
    let visible = 0
    let archived = 0
    for (const item of projects) {
      if (item.parentId !== detail.id) continue
      if (item.archivedAt) archived += 1
      else visible += 1
    }
    return { visible, archived }
  }, [detail, projects])
  const exactProgressMap = useMemo(() => {
    if (!detail) return undefined
    return new Map<string, Set<ISODate>>([[detail.id, new Set(detail.progressDates)]])
  }, [detail])

  const rowPrefix = detail ? `project:${detail.id}:` : ''
  const busy = detail ? (pendingKey?.startsWith(rowPrefix) ?? false) : false
  const inactiveDays = detail ? getProjectInactiveDays(detail, today) : null
  const terminalDate = detail ? (detail.completedDate ?? detail.canceledDate ?? '') : ''
  const isArchived = Boolean(detail?.archivedAt)
  const canArchive = detail ? canArchiveProject(detail, projects) : false
  const archivedTimeLabel = detail?.archivedAt
    ? formatTrashTimestamp(detail.archivedAt, settings.dateFormat, settings.timeZone)
    : null

  return <>
    <SidePanel
      title="Project Details"
      overlay={overlay}
      headerActions={detail && showLocateButton ? <button
        type="button"
        className="ghost-button btn-sm"
        onClick={() => onLocate(detail.id)}
        title="Locate in Projects tree"
      >
        <LocateIcon size={14} />
        <span>Locate</span>
      </button> : undefined}
      onClose={onClose}
    >
      {error ? <LoadError error={error} retry={retry} /> : loading ? <div className="loading-state">Loading project details…</div> : detail && <>
        <div>
          <h3 className="detail-panel-title">{detail.title}</h3>
          <div className="detail-breadcrumb" title={detail.parentPath.length ? [...detail.parentPath, detail.title].join(' / ') : detail.title}>
            {detail.parentPath.length > 0 ? detail.parentPath.map((segment, idx) => <span key={`${segment}-${idx}`}>
              {idx > 0 && <span className="detail-breadcrumb-sep"> / </span>}
              <span>{segment}</span>
            </span>) : <span>Top-level project</span>}
          </div>
        </div>

        <div className="detail-meta-row">
          <Badge tone={detail.status === 'completed' ? 'completed' : detail.status === 'canceled' ? 'canceled' : 'primary'}>
            <StatusIcon status={detail.status} size="sm" />
            <span>{STATUS_TEXT[detail.status]}</span>
          </Badge>
          {isArchived && <Badge tone="neutral" title={archivedTimeLabel ? `Archived on ${archivedTimeLabel}` : 'Archived'}>
            <ArchiveIcon size={10} />
            <span>Archived</span>
          </Badge>}
          {detail.plannedToday && <Badge tone="primary" title="In Today's daily plan">
            <ListChecksIcon size={10} strokeWidth={2.2} />
            <span>Planned Today</span>
          </Badge>}
          {terminalDate && <Badge tone="neutral" title={`${STATUS_TEXT[detail.status]} on ${terminalDate}`}>
            {formatFullDate(terminalDate, settings.dateFormat)}
          </Badge>}
          {childCounts.visible > 0 && <Badge tone="neutral">
            {childCounts.visible} {childCounts.visible === 1 ? 'subproject' : 'subprojects'}
          </Badge>}
          {childCounts.archived > 0 && <Badge tone="neutral">
            {childCounts.archived} archived {childCounts.archived === 1 ? 'subproject' : 'subprojects'}
          </Badge>}
          {detail.status === 'active' && detail.progressCount === 0 && <Badge tone="neutral">No activity yet</Badge>}
          {detail.status === 'active' && inactiveDays !== null && inactiveDays >= settings.inactiveThresholdDays && <Badge tone="neutral">
            Last active {inactiveDays}d ago
          </Badge>}
        </div>

        <div className="detail-actions-bar">
          {detail.status === 'active' ? <>
            <button
              type="button"
              className={`btn-sm ${detail.progressedToday ? 'secondary-button' : 'primary-button'}`}
              disabled={busy}
              onClick={() => void onAction(
                () => api.setProjectProgress(detail.id, undefined, !detail.progressedToday, detail.version),
                (updated) => ({
                  message: detail.progressedToday ? 'Today\'s progress removed' : 'Progress logged',
                  action: {
                    label: 'Undo',
                    undoTitle: detail.progressedToday ? 'Remove Progress' : 'Log Progress',
                    onClick: () => void onAction(
                      () => api.setProjectProgress(updated.id, undefined, detail.progressedToday, updated.version),
                      detail.progressedToday ? 'Progress restored' : 'Progress undone',
                      { key: 'undo', invalidate: PROJECT_KEYS },
                    ),
                  },
                }),
                { key: `${rowPrefix}progress`, invalidate: PROJECT_KEYS },
              )}
            >
              {detail.progressedToday ? <><CheckIcon size={13} strokeWidth={2.3} /><span>Logged Today</span></> : <><PlusIcon size={13} strokeWidth={2.2} /><span>Log Today</span></>}
            </button>
            <button
              type="button"
              className="secondary-button btn-sm"
              disabled={busy}
              onClick={() => void onAction(
                () => detail.plannedToday
                  ? api.removeProjectFromPlan(undefined, detail.id)
                  : api.addProjectsToPlan(undefined, [detail.id]),
                detail.plannedToday ? 'Removed from Today\'s plan' : 'Added to Today\'s plan',
                { key: `${rowPrefix}plan`, invalidate: PLAN_KEYS },
              )}
            >
              <ListChecksIcon size={13} />
              <span>{detail.plannedToday ? 'Unplan Today' : 'Plan Today'}</span>
            </button>
            <button
              type="button"
              className="secondary-button btn-sm"
              disabled={busy}
              onClick={() => void onAction(
                () => api.completeProject(detail.id, detail.version),
                (updated) => ({
                  message: 'Project completed',
                  action: {
                    label: 'Undo',
                    undoTitle: 'Complete Project',
                    onClick: () => void onAction(() => api.restoreProject(updated.id, updated.version), 'Completion undone', { key: 'undo', invalidate: PROJECT_KEYS }),
                  },
                }),
                { key: `${rowPrefix}status`, invalidate: PROJECT_KEYS },
              )}
            >Complete</button>
            <button
              type="button"
              className="secondary-button btn-sm"
              disabled={busy}
              onClick={() => void onAction(
                () => api.cancelProject(detail.id, detail.version),
                (updated) => ({
                  message: 'Project canceled',
                  action: {
                    label: 'Undo',
                    undoTitle: 'Cancel Project',
                    onClick: () => void onAction(() => api.restoreProject(updated.id, updated.version), 'Cancellation undone', { key: 'undo', invalidate: PROJECT_KEYS }),
                  },
                }),
                { key: `${rowPrefix}status`, invalidate: PROJECT_KEYS },
              )}
            >Cancel</button>
          </> : <>
            {isArchived ? <button
              type="button"
              className="primary-button btn-sm"
              disabled={busy}
              onClick={() => void onAction(() => api.unarchiveProject(detail.id, detail.version), 'Project unarchived', { key: `${rowPrefix}archive`, invalidate: PROJECT_KEYS })}
            >
              <ArchiveRestoreIcon size={13} /><span>Unarchive</span>
            </button> : detail.status === 'completed' ? <button
              type="button"
              className="secondary-button btn-sm"
              disabled={busy || !canArchive}
              title={canArchive ? 'Hide from default Projects tree while keeping Calendar history' : 'Cannot archive while active or canceled subprojects exist'}
              onClick={() => void onAction(
                () => api.archiveProject(detail.id, detail.version),
                (updated) => ({
                  message: 'Project archived',
                  action: {
                    label: 'Undo',
                    undoTitle: 'Archive Project',
                    onClick: () => void onAction(
                      () => api.unarchiveProject(updated.id, updated.version),
                      'Archive undone',
                      { key: 'undo', invalidate: PROJECT_KEYS },
                    ),
                  },
                }),
                { key: `${rowPrefix}archive`, invalidate: PROJECT_KEYS },
              )}
            >
              <ArchiveIcon size={13} /><span>Archive</span>
            </button> : null}
            <button
              type="button"
              className="secondary-button btn-sm"
              disabled={busy}
              onClick={() => void onAction(() => api.restoreProject(detail.id, detail.version), 'Project restored', { key: `${rowPrefix}status`, invalidate: PROJECT_KEYS })}
            >Restore to Active</button>
            <button type="button" className="secondary-button btn-sm" disabled={busy} onClick={() => setDialog('terminal')}>Edit End Date</button>
          </>}
          {!isArchived && <button type="button" className="secondary-button btn-sm" disabled={busy} onClick={() => onStartAddChild(detail.id)}>
            <PlusIcon size={13} /><span>Add Child</span>
          </button>}
          {!isArchived && <button type="button" className="secondary-button btn-sm" disabled={busy} onClick={() => setDialog('move')}>Move…</button>}
          <button type="button" className="ghost-button btn-sm danger-text" disabled={busy} onClick={() => setDialog('trash')}>
            <TrashIcon size={13} /><span>Trash</span>
          </button>
        </div>

        {detail.upcomingPlanDates.length > 0 && <section className="detail-section">
          <div className="detail-section-header">
            <h3>Planned Dates</h3>
            <span className="count-label">{detail.upcomingPlanDates.length} {detail.upcomingPlanDates.length === 1 ? 'day' : 'days'}</span>
          </div>
          <div className="plan-date-chips">
            {detail.upcomingPlanDates.map((planDate) => {
              const isTodayPlan = planDate === today
              const dateLabel = isTodayPlan ? 'Today' : formatShortDate(planDate, settings.dateFormat)
              const fullLabel = formatFullDate(planDate, settings.dateFormat)
              const removeKey = `${rowPrefix}unplan:${planDate}`
              const removing = pendingKey === removeKey
              return <span key={planDate} className={`plan-date-chip ${removing ? 'is-pending' : ''}`}>
                <time dateTime={planDate} title={fullLabel}>{dateLabel}</time>
                <Tooltip content={`Remove from ${isTodayPlan ? 'Today\'s' : `${dateLabel}'s`} plan`} disabled={busy || pendingKey !== null}>
                  <button
                    type="button"
                    className="plan-date-chip-remove"
                    disabled={busy || pendingKey !== null}
                    aria-label={`Remove from plan on ${fullLabel}`}
                    onClick={() => void onAction(
                      () => api.removeProjectFromPlan(planDate, detail.id),
                      () => ({
                        message: `Removed from ${isTodayPlan ? 'Today\'s' : `${dateLabel}'s`} plan`,
                        action: detail.status === 'active' ? {
                          label: 'Undo',
                          undoTitle: 'Remove from Plan',
                          onClick: () => void onAction(
                            () => api.addProjectsToPlan(planDate, [detail.id]),
                            `Restored to ${isTodayPlan ? 'Today\'s' : `${dateLabel}'s`} plan`,
                            { key: 'undo', invalidate: PLAN_KEYS },
                          ),
                          redo: () => void onAction(
                            () => api.removeProjectFromPlan(planDate, detail.id),
                            `Removed from ${isTodayPlan ? 'Today\'s' : `${dateLabel}'s`} plan`,
                            { key: 'undo', invalidate: PLAN_KEYS },
                          ),
                        } : undefined,
                      }),
                      { key: removeKey, invalidate: PLAN_KEYS },
                    )}
                  >
                    <CloseIcon size={11} />
                  </button>
                </Tooltip>
              </span>
            })}
          </div>
        </section>}

        <section className="detail-section">
          <div className="detail-section-header">
            <h3>Recent Activity</h3>
            <button type="button" className="ghost-button btn-sm" onClick={() => onOpenCalendar(detail.id)}>
              <CalendarIcon size={13} /><span>Calendar</span>
            </button>
          </div>
          <ActivityTimeline
            project={detail}
            today={today}
            windowDays={settings.activityTimelineDays}
            progressDatesByProject={exactProgressMap}
            variant="panel"
            onOpenCalendar={() => onOpenCalendar(detail.id)}
          />
        </section>

        <section className="detail-section">
          <div className="detail-section-header">
            <h3>Progress History</h3>
            <span className="count-label">{detail.progressCount} {detail.progressCount === 1 ? 'day' : 'days'}</span>
          </div>
          {monthGroups.length > 0 ? <div className="detail-month-groups">
            {monthGroups.map((group) => <div key={group.monthKey} className="detail-month-group">
              <div className="detail-month-heading">
                <span>{group.label}</span>
                <small className="tabular-nums">{group.dates.length} {group.dates.length === 1 ? 'day' : 'days'}</small>
              </div>
              <div className="date-chips">
                {group.dates.map((date) => <time key={date} dateTime={date} title={formatFullDate(date, settings.dateFormat)}>{formatShortDate(date, settings.dateFormat)}</time>)}
              </div>
            </div>)}
          </div> : <p className="muted">No activity recorded yet.</p>}
        </section>
      </>}
    </SidePanel>

    {detail && dialog === 'terminal' && <FormDialog
      title="Edit End Date"
      label={detail.status === 'completed' ? 'Completed Date' : 'Canceled Date'}
      kind="date"
      initialValue={terminalDate}
      max={today}
      onClose={() => setDialog(null)}
      onSubmit={(value) => onAction(() => api.updateProjectTerminalDate(detail.id, value, detail.version), 'End date updated', { key: `${rowPrefix}terminal`, invalidate: PROJECT_KEYS })}
    />}
    {detail && dialog === 'move' && <MoveProjectDialog
      project={detail}
      projects={projects}
      onClose={() => setDialog(null)}
      onSubmit={(targetParentId) => onAction(() => api.moveProject(detail.id, targetParentId, detail.version), 'Project moved', { key: `${rowPrefix}move`, invalidate: PROJECT_KEYS })}
    />}
    {detail && dialog === 'trash' && <DetailTrashDialog project={detail} onAction={onAction} onClose={() => setDialog(null)} onTrashed={onClose} />}
  </>
}

function DetailTrashDialog({
  project,
  onAction,
  onClose,
  onTrashed,
}: {
  project: ProjectDto
  onAction: ActionRunner
  onClose: () => void
  onTrashed: () => void
}) {
  const preview = useQuery({ queryKey: ['trashPreview', project.id], queryFn: () => api.previewProjectTrash(project.id), staleTime: 0, retry: false })
  const affectedCount = preview.data?.activeNodeCount ?? 0
  return <ConfirmDialog
    title="Move to Trash"
    description={<>Move "{project.title}" and its subprojects to Trash? You can restore them later.</>}
    confirmLabel="Move to Trash"
    disabled={!preview.data || preview.isFetching || preview.isError}
    onClose={onClose}
    onConfirm={async () => {
      const result = await onAction(() => api.trashProject(project.id), 'Project moved to Trash', { key: `project:${project.id}:trash`, invalidate: TRASH_KEYS })
      if (result.ok) onTrashed()
      return result
    }}
  >
    {preview.isError
      ? <LoadError error={preview.error} retry={() => void preview.refetch()} />
      : <p className="affected-count">{preview.isFetching ? 'Checking affected projects…' : `Affects ${affectedCount} ${affectedCount === 1 ? 'project' : 'projects'}`}</p>}
  </ConfirmDialog>
}
