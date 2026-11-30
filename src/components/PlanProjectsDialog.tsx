import { useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { buildPlanPickerOptions, DAILY_PLAN_FOCUS_LIMIT } from '../daily-plan'
import { useAppSettingsContext } from '../SettingsContext'
import type { ISODate, ProjectDto } from '../types'
import { formatFullDate } from '../ui-format'
import { CheckIcon, CloseIcon, SearchIcon } from './icons'
import { Badge, Modal, StatusIcon, useDialogSubmit } from './ui'
import type { ActionResult } from './ui'

const MAX_PICKER_DEPTH = 7

export function PlanProjectsDialog({
  date,
  today,
  projects,
  plannedIds,
  onSubmit,
  onClose,
}: {
  date: ISODate
  today: ISODate
  projects: ProjectDto[]
  plannedIds: ReadonlySet<string>
  onSubmit: (projectIds: string[]) => Promise<ActionResult>
  onClose: () => void
}) {
  const { settings } = useAppSettingsContext()
  const [query, setQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const { submitting, error, submit } = useDialogSubmit(onClose)
  const searchRef = useRef<HTMLInputElement>(null)

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const visibleProjects = useMemo(() => projects.filter((item) => !item.archivedAt), [projects])
  const options = useMemo(
    () => buildPlanPickerOptions(visibleProjects, plannedIds, query),
    [visibleProjects, plannedIds, query],
  )

  const toggleProject = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const totalAfterAdd = plannedIds.size + selectedIds.length
  const dateLabel = date === today ? 'today' : formatFullDate(date, settings.dateFormat)

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (submitting || selectedIds.length === 0) return
    void submit(() => onSubmit(selectedIds))
  }

  return <Modal
    title="Add Projects to Daily Plan"
    description={`Choose active projects to focus on for ${dateLabel}.`}
    onClose={onClose}
    busy={submitting}
    className="plan-picker-modal"
  >
    <form onSubmit={handleSubmit} className="plan-picker-form">
      <div className="plan-picker-search">
        <span className="project-search-icon" aria-hidden="true"><SearchIcon size={14} /></span>
        <input
          ref={searchRef}
          type="search"
          className="form-input plan-picker-search-input"
          data-autofocus
          value={query}
          disabled={submitting}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query) {
              event.preventDefault()
              event.stopPropagation()
              setQuery('')
            }
          }}
          placeholder="Search projects…"
          aria-label="Search projects to plan"
        />
        {query && <button
          type="button"
          className="icon-button search-clear-btn"
          aria-label="Clear search"
          onClick={() => { setQuery(''); searchRef.current?.focus() }}
        ><CloseIcon size={12} /></button>}
      </div>

      <div
        className="move-tree-list plan-picker-list"
        role="listbox"
        aria-label="Available projects"
        aria-multiselectable="true"
      >
        {options.length === 0 ? <div className="plan-picker-empty">
          {projects.length === 0 ? 'No projects exist yet. Create one in Projects first.' : 'No projects match your search.'}
        </div> : options.map((option) => {
          const disabled = option.disabledReason !== null
          const isSelected = selectedSet.has(option.id)
          const visualDepth = Math.min(option.depth, MAX_PICKER_DEPTH)
          const reasonLabel = option.disabledReason === 'already-planned'
            ? 'Planned'
            : option.disabledReason === 'completed'
              ? 'Completed'
              : option.disabledReason === 'canceled'
                ? 'Canceled'
                : null
          return <button
            key={option.id}
            type="button"
            role="option"
            aria-selected={isSelected}
            aria-disabled={disabled}
            disabled={submitting || disabled}
            className={`move-tree-option plan-picker-option ${isSelected ? 'selected' : ''} ${disabled ? 'is-disabled' : ''} ${option.isAncestorContext ? 'is-ancestor' : ''}`}
            style={{ paddingLeft: `${12 + visualDepth * 16}px` }}
            title={option.label}
            onClick={() => { if (!disabled) toggleProject(option.id) }}
          >
            <span className={`plan-picker-check ${isSelected ? 'checked' : ''} ${option.disabledReason === 'already-planned' ? 'planned' : ''}`} aria-hidden="true">
              {(isSelected || option.disabledReason === 'already-planned') && <CheckIcon size={10} strokeWidth={2.6} />}
            </span>
            <StatusIcon status={option.status} size="sm" />
            <span className="move-option-title">{option.title}</span>
            {option.depth > MAX_PICKER_DEPTH && <span className="move-option-badge">Level {option.depth + 1}</span>}
            {option.shortId && <span className="move-option-badge">{option.shortId}</span>}
            {reasonLabel && <Badge tone={option.disabledReason === 'already-planned' ? 'primary' : 'neutral'}>{reasonLabel}</Badge>}
            {!reasonLabel && option.progressedToday && date === today && <Badge tone="progress">Logged today</Badge>}
          </button>
        })}
      </div>

      {totalAfterAdd > DAILY_PLAN_FOCUS_LIMIT && <p className="plan-picker-focus-hint">
        Planning {totalAfterAdd} projects — keeping daily plans to {DAILY_PLAN_FOCUS_LIMIT} or fewer items helps stay focused.
      </p>}

      {error && <p className="form-error" role="alert">{error}</p>}

      <div className="plan-picker-footer">
        <span className="plan-picker-selection-count muted">
          {selectedIds.length === 0
            ? 'Select one or more active projects'
            : `${selectedIds.length} ${selectedIds.length === 1 ? 'project' : 'projects'} selected`}
        </span>
        <div className="dialog-actions">
          <button type="button" className="secondary-button" disabled={submitting} onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-button" disabled={submitting || selectedIds.length === 0}>
            {submitting
              ? 'Adding…'
              : selectedIds.length > 0
                ? `Add ${selectedIds.length} ${selectedIds.length === 1 ? 'Project' : 'Projects'}`
                : 'Add to Plan'}
          </button>
        </div>
      </div>
    </form>
  </Modal>
}
