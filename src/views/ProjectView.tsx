import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useQueries } from '@tanstack/react-query'
import { api } from '../api'
import { ArchiveIcon, CheckIcon, ChevronDownIcon, CloseIcon, CollapseAllIcon, ExpandAllIcon, PlusIcon, SearchIcon } from '../components/icons'
import { EmptyState, Tooltip } from '../components/ui'
import type { ActionRunner } from '../components/ui'
import type { DropPosition } from '../constants'
import { formatShortcut } from '../platform'
import type { DesktopOs } from '../platform'
import {
  buildProgressDatesMapFromWeeks,
  collectAncestorIds,
  computeDuplicateProjectShortIds,
  computeProjectFilterCounts,
  filterProjectTree,
} from '../project-filters'
import type { ProjectFilter } from '../project-filters'
import { buildProjectDisplayItems, computeReorderedIds, computeRootProjectCompletion, createProjectTree, MAX_TREE_INDENT, TREE_INDENT } from '../project-tree'
import type { ProjectTreeRow } from '../project-tree'
import { EXPAND_KEYS, PROJECT_KEYS } from '../query-keys'
import { useAppSettingsContext } from '../SettingsContext'
import type { DailyWeekDto, InactiveThresholdDays, ISODate, ProjectDto } from '../types'
import { getRecentWeekStarts } from '../ui-format'
import { InlineChildRow, ProjectRow } from './ProjectRow'
import type { DragProjectState } from './ProjectRow'

const STATUS_FILTER_OPTIONS: readonly { value: Extract<ProjectFilter, 'all' | 'active' | 'completed' | 'canceled'>; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'completed', label: 'Completed' },
  { value: 'canceled', label: 'Canceled' },
]

const TODAY_FILTER_OPTIONS: readonly {
  value: Extract<ProjectFilter, 'planned-today' | 'logged-today' | 'not-logged-today'>
  label: string
  shortLabel: string
}[] = [
  { value: 'planned-today', label: 'Planned Today', shortLabel: 'Planned' },
  { value: 'logged-today', label: 'Logged Today', shortLabel: 'Logged' },
  { value: 'not-logged-today', label: 'Not Logged Today', shortLabel: 'Not Logged' },
]

export function ProjectView({
  projects,
  loading,
  pendingKey,
  today,
  os,
  selectedProjectId,
  focusCreateTick,
  focusSearchTick,
  addChildRequest,
  locateTarget,
  externalFilterRequest,
  expandAllRequest,
  sidebarToggle,
  onFilterChange,
  onClearAddChildRequest,
  onAction,
  onOpenDetail,
  onOpenCalendar,
}: {
  projects: ProjectDto[]
  loading: boolean
  pendingKey: string | null
  today: ISODate
  os: DesktopOs
  selectedProjectId: string | null
  focusCreateTick: number
  focusSearchTick: number
  addChildRequest: { parentId: string; tick: number } | null
  locateTarget: { projectId: string; tick: number } | null
  externalFilterRequest?: { filter: ProjectFilter; tick: number } | null
  expandAllRequest?: { expanded: boolean; tick: number } | null
  sidebarToggle?: ReactNode
  onFilterChange?: (filter: ProjectFilter) => void
  onClearAddChildRequest: () => void
  onAction: ActionRunner
  onOpenDetail: (id: string) => void
  onOpenCalendar: (id: string) => void
}) {
  const { settings, updateSettings } = useAppSettingsContext()
  const [newTitle, setNewTitle] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [filter, setFilter] = useState<ProjectFilter>(() => settings.defaultProjectFilter)
  const filterTouchedRef = useRef(false)
  const inactiveDays = settings.inactiveThresholdDays
  const timelineWindowDays = settings.activityTimelineDays
  const [addingChildParentId, setAddingChildParentId] = useState<string | null>(null)
  const [locatedProjectId, setLocatedProjectId] = useState<string | null>(null)
  const [locatedExpandedIds, setLocatedExpandedIds] = useState<Set<string>>(() => new Set())
  const [dragState, setDragState] = useState<DragProjectState | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; position: DropPosition } | null>(null)
  const handledExternalFilterTick = useRef(0)
  const handledExpandAllTick = useRef(0)

  useEffect(() => {
    if (!filterTouchedRef.current) {
      setFilter(settings.defaultProjectFilter)
    }
  }, [settings.defaultProjectFilter])

  useEffect(() => {
    onFilterChange?.(filter)
  }, [filter, onFilterChange])

  useEffect(() => {
    if (!externalFilterRequest || externalFilterRequest.tick === handledExternalFilterTick.current) return
    handledExternalFilterTick.current = externalFilterRequest.tick
    filterTouchedRef.current = true
    setFilter(externalFilterRequest.filter)
  }, [externalFilterRequest])

  const createInputRef = useRef<HTMLInputElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const treeRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (focusCreateTick > 0) {
      setCreateOpen(true)
      window.requestAnimationFrame(() => createInputRef.current?.focus({ preventScroll: true }))
    }
  }, [focusCreateTick])

  useEffect(() => {
    if (createOpen) {
      window.requestAnimationFrame(() => createInputRef.current?.focus({ preventScroll: true }))
    }
  }, [createOpen])

  useEffect(() => {
    if (focusSearchTick > 0) {
      searchInputRef.current?.focus({ preventScroll: true })
      searchInputRef.current?.select()
    }
  }, [focusSearchTick])

  useEffect(() => {
    if (!expandAllRequest || expandAllRequest.tick === handledExpandAllTick.current) return
    handledExpandAllTick.current = expandAllRequest.tick
    if (!expandAllRequest.expanded) setLocatedExpandedIds(new Set())
    void onAction(
      () => api.setAllProjectsExpanded(expandAllRequest.expanded),
      expandAllRequest.expanded ? 'Expanded all projects' : 'Collapsed all projects',
      { key: 'project:expand-all', invalidate: EXPAND_KEYS },
    )
  }, [expandAllRequest, onAction])

  useEffect(() => {
    if (!addChildRequest) return
    setAddingChildParentId(addChildRequest.parentId)
    onClearAddChildRequest()
  }, [addChildRequest, onClearAddChildRequest])

  useEffect(() => {
    if (addingChildParentId && !projects.some((project) => project.id === addingChildParentId)) {
      setAddingChildParentId(null)
    }
  }, [addingChildParentId, projects])

  useEffect(() => {
    if (!locateTarget) return
    const targetId = locateTarget.projectId
    const targetProject = projects.find((item) => item.id === targetId)
    if (!targetProject) return
    setSearchQuery('')
    filterTouchedRef.current = true
    setFilter(targetProject.archivedAt ? 'archived' : 'all')
    const ancestors = collectAncestorIds(projects, targetId)
    setLocatedExpandedIds(new Set(ancestors))
    setLocatedProjectId(targetId)
    const frame = window.requestAnimationFrame(() => {
      const rowElement = treeRef.current?.querySelector<HTMLElement>(`[data-project-id="${targetId}"]`)
      rowElement?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      rowElement?.querySelector<HTMLElement>('[data-tree-focus-target]')?.focus({ preventScroll: true })
    })
    const timer = window.setTimeout(() => setLocatedProjectId(null), 1700)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [locateTarget, projects])

  const recentWeekStarts = useMemo(() => getRecentWeekStarts(today, timelineWindowDays), [today, timelineWindowDays])
  const weekQueries = useQueries({
    queries: recentWeekStarts.map((ws) => ({
      queryKey: ['dailyWeek', ws],
      queryFn: () => api.getDailyWeek(ws),
      staleTime: 30_000,
    })),
  })
  const weekDataRef = useRef<(DailyWeekDto | undefined)[]>([])
  const currentWeekData = weekQueries.map((q) => q.data)
  if (
    currentWeekData.length !== weekDataRef.current.length
    || currentWeekData.some((item, index) => item !== weekDataRef.current[index])
  ) {
    weekDataRef.current = currentWeekData
  }
  const stableWeekData = weekDataRef.current
  const progressDatesByProject = useMemo(
    () => buildProgressDatesMapFromWeeks(stableWeekData),
    [stableWeekData],
  )

  const filterCounts = useMemo(
    () => computeProjectFilterCounts(projects, today, inactiveDays),
    [projects, today, inactiveDays],
  )

  const filtered = useMemo(
    () => filterProjectTree(projects, { query: searchQuery, filter, today, inactiveDays }),
    [projects, searchQuery, filter, today, inactiveDays],
  )

  const shortIdsByProject = useMemo(
    () => computeDuplicateProjectShortIds(
      filter === 'archived' ? projects : projects.filter((item) => !item.archivedAt),
    ),
    [projects, filter],
  )

  const rootCompletionById = useMemo(
    () => computeRootProjectCompletion(projects),
    [projects],
  )

  const tempExpandedIds = useMemo(() => {
    const merged = new Set<string>(filtered.tempExpandedIds)
    if (addingChildParentId) merged.add(addingChildParentId)
    for (const id of locatedExpandedIds) merged.add(id)
    return merged.size > 0 ? merged : undefined
  }, [filtered.tempExpandedIds, addingChildParentId, locatedExpandedIds])

  const { grouped, rows, hasBranches } = useMemo(
    () => createProjectTree(filtered.filteredProjects, tempExpandedIds),
    [filtered.filteredProjects, tempExpandedIds],
  )
  const displayItems = useMemo(
    () => buildProjectDisplayItems(rows, addingChildParentId, tempExpandedIds),
    [rows, addingChildParentId, tempExpandedIds],
  )

  const treeMinWidth = 480 + rows.reduce(
    (width, row) => Math.max(width, Math.min(row.depth, MAX_TREE_INDENT) * TREE_INDENT + (row.depth > MAX_TREE_INDENT ? 48 : 0)),
    0,
  )

  const creatingRoot = pendingKey === 'project:create-root'
  const bulkExpanding = pendingKey === 'project:expand-all'

  const clearFilters = useCallback(() => {
    filterTouchedRef.current = true
    setSearchQuery('')
    setFilter('all')
  }, [])

  const focusProjectRow = useCallback((projectId: string) => {
    window.requestAnimationFrame(() => {
      const target = treeRef.current?.querySelector<HTMLElement>(`[data-project-id="${projectId}"] [data-tree-focus-target]`)
      target?.focus({ preventScroll: false })
    })
  }, [])

  const handleTreeKeyDown = useCallback((
    event: KeyboardEvent<HTMLElement>,
    row: ProjectTreeRow,
    visuallyExpanded: boolean,
  ) => {
    const currentIndex = rows.findIndex((item) => item.project.id === row.project.id)
    if (currentIndex < 0) return

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      const next = rows[currentIndex + 1]
      if (next) focusProjectRow(next.project.id)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      const prev = rows[currentIndex - 1]
      if (prev) focusProjectRow(prev.project.id)
    } else if (event.key === 'Home') {
      event.preventDefault()
      if (rows[0]) focusProjectRow(rows[0].project.id)
    } else if (event.key === 'End') {
      event.preventDefault()
      const last = rows[rows.length - 1]
      if (last) focusProjectRow(last.project.id)
    } else if (event.key === 'ArrowRight') {
      if (!row.hasChildren) return
      event.preventDefault()
      if (!visuallyExpanded) {
        void onAction(
          () => api.setProjectExpanded(row.project.id, true),
          undefined,
          { key: `project:${row.project.id}:expand`, invalidate: EXPAND_KEYS, keepNotice: true },
        )
      } else {
        const next = rows[currentIndex + 1]
        if (next && next.project.parentId === row.project.id) {
          focusProjectRow(next.project.id)
        }
      }
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      if (row.hasChildren && visuallyExpanded) {
        void onAction(
          () => api.setProjectExpanded(row.project.id, false),
          undefined,
          { key: `project:${row.project.id}:expand`, invalidate: EXPAND_KEYS, keepNotice: true },
        )
      } else if (row.project.parentId) {
        focusProjectRow(row.project.parentId)
      }
    }
  }, [rows, focusProjectRow, onAction])

  const reorder = useCallback(async (parentId: string | null, fromId: string, targetId: string, position: DropPosition) => {
    if (pendingKey !== null || filtered.isFiltered) return
    const siblingIds = (grouped.get(parentId) ?? []).map((item) => item.id)
    const nextIds = computeReorderedIds(siblingIds, fromId, targetId, position)
    if (!nextIds) return
    await onAction(
      () => api.reorderProjectSiblings(parentId, nextIds),
      'Project order saved',
      { key: `project:${fromId}:reorder`, invalidate: PROJECT_KEYS },
    )
  }, [pendingKey, filtered.isFiltered, grouped, onAction])

  const stopAddChild = useCallback(() => setAddingChildParentId(null), [])

  const createRoot = async () => {
    if (creatingRoot || loading) return
    const trimmed = newTitle.trim()
    if (!trimmed) {
      createInputRef.current?.focus({ preventScroll: true })
      return
    }
    const result = await onAction(
      () => api.createProject(trimmed),
      'Project created',
      { key: 'project:create-root', invalidate: PROJECT_KEYS },
    )
    if (result.ok) {
      setNewTitle('')
      createInputRef.current?.focus({ preventScroll: true })
    }
  }

  const clearDrag = useCallback(() => {
    setDragState(null)
    setDropTarget(null)
  }, [])

  const handleDragHover = useCallback((id: string, position: DropPosition) => {
    setDropTarget((prev) => prev?.id === id && prev.position === position ? prev : { id, position })
  }, [])

  const handleDragLeave = useCallback((id: string) => {
    setDropTarget((prev) => prev?.id === id ? null : prev)
  }, [])

  const handleInactiveDaysChange = (next: InactiveThresholdDays) => {
    void updateSettings({ inactiveThresholdDays: next }, { key: 'settings:inactive-days', keepNotice: true })
  }

  const countText = filter === 'archived'
    ? (searchQuery.trim() ? `${filtered.directMatchCount} / ${filtered.archivedCount}` : String(filtered.archivedCount))
    : filtered.isFiltered
      ? `${filtered.directMatchCount} / ${filtered.nonArchivedCount}`
      : String(filtered.nonArchivedCount)

  const countTitle = filter === 'archived'
    ? `${filtered.directMatchCount} archived ${filtered.directMatchCount === 1 ? 'project' : 'projects'}`
    : filtered.isFiltered
      ? `${filtered.directMatchCount} matching projects out of ${filtered.nonArchivedCount}`
      : `${filtered.nonArchivedCount} visible projects${filtered.archivedCount > 0 ? ` (${filtered.archivedCount} archived)` : ''}`

  const searchShortcut = formatShortcut('Mod+F', os)
  const createShortcut = settings.singleKeyShortcuts ? 'N' : formatShortcut('Mod+N', os)

  return <section className="view-stack" aria-label="Projects">
    <div className="page-toolbar" data-tauri-drag-region>
      <div className="projects-toolbar-left">
        {sidebarToggle}
        <div className="page-title">
          <h1>{filter === 'archived' ? 'Archived' : 'Projects'}</h1>
          <span className="count-label" title={countTitle}>{countText}</span>
        </div>
        <div className="tree-controls" role="group" aria-label="Tree expansion controls">
          <button
            type="button"
            disabled={bulkExpanding || loading || !hasBranches}
            onClick={() => void onAction(() => api.setAllProjectsExpanded(true), 'Expanded all projects', { key: 'project:expand-all', invalidate: EXPAND_KEYS })}
            title="Expand all branches"
          ><ExpandAllIcon size={13} /><span>Expand</span></button>
          <button
            type="button"
            disabled={bulkExpanding || loading || !hasBranches}
            onClick={() => {
              setLocatedExpandedIds(new Set())
              void onAction(() => api.setAllProjectsExpanded(false), 'Collapsed all projects', { key: 'project:expand-all', invalidate: EXPAND_KEYS })
            }}
            title="Collapse all branches"
          ><CollapseAllIcon size={13} /><span>Collapse</span></button>
        </div>
      </div>

      <div className="projects-toolbar-right">
        <div className="project-search-box">
          <span className="project-search-icon" aria-hidden="true"><SearchIcon size={14} /></span>
          <input
            ref={searchInputRef}
            type="search"
            className="search-input"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && searchQuery) {
                event.preventDefault()
                setSearchQuery('')
              }
            }}
            placeholder={`Find projects… (${searchShortcut})`}
            aria-label="Find projects"
          />
          {searchQuery && <button
            type="button"
            className="icon-button search-clear-btn"
            aria-label="Clear search"
            onClick={() => { setSearchQuery(''); searchInputRef.current?.focus() }}
          ><CloseIcon size={12} /></button>}
        </div>

        <Tooltip content="Create top-level project" shortcut={createShortcut} disabled={creatingRoot || loading}>
          <button
            type="button"
            className="primary-button"
            disabled={creatingRoot || loading}
            aria-expanded={createOpen}
            onClick={() => setCreateOpen((open) => !open)}
          >
            <PlusIcon size={14} /><span>New Project</span>
          </button>
        </Tooltip>
      </div>
    </div>

    <div className="project-filter-bar" role="region" aria-label="Project filters">
      <div className="filter-chip-group">
        <div className="segmented filter-status-segmented" role="group" aria-label="Filter by status">
          {STATUS_FILTER_OPTIONS.map((option) => <button
            key={option.value}
            type="button"
            aria-pressed={filter === option.value}
            onClick={() => { filterTouchedRef.current = true; setFilter(option.value) }}
          >
            <span>{option.label}</span>
            <span className="filter-inline-count tabular-nums">{filterCounts[option.value]}</span>
          </button>)}
        </div>

        <TodayFilterMenu
          filter={filter}
          counts={filterCounts}
          onSelect={(next) => { filterTouchedRef.current = true; setFilter(next) }}
        />

        <button
          type="button"
          className={`filter-chip ${filter === 'inactive' ? 'active' : ''}`}
          aria-pressed={filter === 'inactive'}
          onClick={() => { filterTouchedRef.current = true; setFilter(filter === 'inactive' ? 'all' : 'inactive') }}
        >
          <span>Inactive</span>
          <span className="filter-chip-count tabular-nums">{filterCounts.inactive}</span>
        </button>

        {filter === 'inactive' && <select
          className="inactive-threshold-select"
          aria-label="Inactivity threshold"
          value={inactiveDays}
          onChange={(event) => handleInactiveDaysChange(Number(event.target.value) as InactiveThresholdDays)}
        >
          <option value={7}>No activity in 7d</option>
          <option value={14}>No activity in 14d</option>
          <option value={30}>No activity in 30d</option>
        </select>}

        <span className="filter-chip-divider" aria-hidden="true" />

        <Tooltip content="View archived completed projects">
          <button
            type="button"
            className={`filter-chip filter-chip-archived ${filter === 'archived' ? 'active' : ''}`}
            aria-pressed={filter === 'archived'}
            onClick={() => { filterTouchedRef.current = true; setFilter(filter === 'archived' ? 'all' : 'archived') }}
          >
            <ArchiveIcon size={12} />
            <span>Archived</span>
            <span className="filter-chip-count tabular-nums">{filterCounts.archived}</span>
          </button>
        </Tooltip>
      </div>
      {filtered.isFiltered && <button type="button" className="ghost-button btn-sm" onClick={clearFilters}>Clear Filters</button>}
    </div>

    {filtered.archivedMatchCount > 0 && <div className="archived-search-hint" role="status">
      <ArchiveIcon size={13} />
      <span>
        {filtered.archivedMatchCount} archived {filtered.archivedMatchCount === 1 ? 'project' : 'projects'} also {filtered.archivedMatchCount === 1 ? 'matches' : 'match'} "{searchQuery.trim()}".
      </span>
      <button
        type="button"
        className="text-button"
        onClick={() => { filterTouchedRef.current = true; setFilter('archived') }}
      >View Archived</button>
    </div>}

    <div className={`project-list ${dragState ? 'is-reordering' : ''}`} aria-busy={loading}>
      {createOpen && <form className="create-bar" onSubmit={(event) => { event.preventDefault(); void createRoot() }}>
        <input
          ref={createInputRef}
          className="create-input"
          value={newTitle}
          readOnly={creatingRoot || loading}
          aria-busy={creatingRoot || loading}
          onChange={(event) => setNewTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              setNewTitle('')
              setCreateOpen(false)
            }
          }}
          placeholder="New top-level project name… Enter to add, Esc to close"
          aria-label="New top-level project"
        />
        <button type="submit" className="primary-button btn-sm" disabled={creatingRoot || loading || !newTitle.trim()}>
          <PlusIcon size={13} /><span>{creatingRoot ? 'Adding…' : 'Add Project'}</span>
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Close new project input"
          onClick={() => { setNewTitle(''); setCreateOpen(false) }}
        ><CloseIcon size={14} /></button>
      </form>}
      {loading ? <div className="loading-state">Loading projects…</div> : projects.length === 0 ? <EmptyState
        title="No projects yet."
        description="Create your first project to start tracking daily progress."
        action={!createOpen ? <button type="button" className="primary-button btn-sm" onClick={() => setCreateOpen(true)}>
          <PlusIcon size={13} /><span>New Project</span>
        </button> : undefined}
      /> : !filtered.isFiltered && filtered.nonArchivedCount === 0 && filtered.archivedCount > 0 ? <EmptyState
        title="All projects are archived."
        description="Your completed projects are safely stored in Archived with full Calendar history."
        action={<button type="button" className="secondary-button btn-sm" onClick={() => { filterTouchedRef.current = true; setFilter('archived') }}>View Archived ({filtered.archivedCount})</button>}
      /> : displayItems.length === 0 ? <EmptyState
        title={filter === 'archived' ? (searchQuery.trim() ? 'No matching archived projects.' : 'No archived projects.') : 'No matching projects.'}
        description={filter === 'archived'
          ? (searchQuery.trim()
            ? 'Try a different search or clear your filters.'
            : settings.completedProjectAutoArchiveDays > 0
              ? `Completed projects older than ${settings.completedProjectAutoArchiveDays} days are archived automatically while keeping their Calendar history.`
              : 'Completed projects you archive will appear here while keeping their Calendar history.')
          : 'Try a different search or clear your filters.'}
        action={<button type="button" className="secondary-button btn-sm" onClick={clearFilters}>{filter === 'archived' && !searchQuery.trim() ? 'Back to All Projects' : 'Clear Filters'}</button>}
      /> : <div ref={treeRef} className="project-tree" role="tree" aria-label="Project tree" style={{ minWidth: `${treeMinWidth}px` }}>
        {displayItems.map((item) => item.kind === 'project'
          ? <ProjectRow
            key={item.row.project.id}
            row={item.row}
            shortId={shortIdsByProject.get(item.row.project.id) ?? null}
            completionProgress={item.row.depth === 0 ? rootCompletionById.get(item.row.project.id) ?? null : null}
            visuallyExpanded={item.visuallyExpanded}
            showDownGuide={item.showDownGuide}
            projects={projects}
            pendingKey={pendingKey}
            today={today}
            isSelected={selectedProjectId === item.row.project.id}
            isLocated={locatedProjectId === item.row.project.id}
            isAncestorContext={filtered.ancestorIds.has(item.row.project.id)}
            isFiltered={filtered.isFiltered}
            showInactiveHint={filter === 'inactive'}
            inactiveThresholdDays={inactiveDays}
            activityTimelineDays={timelineWindowDays}
            progressDatesByProject={progressDatesByProject}
            dragState={dragState}
            dropPosition={dropTarget?.id === item.row.project.id ? dropTarget.position : null}
            onAction={onAction}
            onOpenDetail={onOpenDetail}
            onOpenCalendar={onOpenCalendar}
            addingChild={addingChildParentId === item.row.project.id}
            onStartAddChild={setAddingChildParentId}
            onStopAddChild={stopAddChild}
            onDragStart={setDragState}
            onDragEnd={clearDrag}
            onDragHover={handleDragHover}
            onDragLeave={handleDragLeave}
            onReorder={reorder}
            onTreeKeyDown={handleTreeKeyDown}
          />
          : <InlineChildRow
            key={`child-input-${item.parent.id}`}
            parent={item.parent}
            depth={item.depth}
            continuationDepths={item.continuationDepths}
            submitting={pendingKey === `project:${item.parent.id}:child`}
            onAction={onAction}
            onClose={stopAddChild}
          />)}
      </div>}
    </div>
  </section>
}

function TodayFilterMenu({
  filter,
  counts,
  onSelect,
}: {
  filter: ProjectFilter
  counts: Record<ProjectFilter, number>
  onSelect: (next: ProjectFilter) => void
}) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const id = useId()

  const activeOption = TODAY_FILTER_OPTIONS.find((option) => option.value === filter) ?? null

  useLayoutEffect(() => {
    if (!open || !menuRef.current) return
    const reposition = () => {
      if (!triggerRef.current || !menuRef.current) return
      const anchor = triggerRef.current.getBoundingClientRect()
      const bounds = menuRef.current.getBoundingClientRect()
      const top = anchor.bottom + bounds.height + 6 <= window.innerHeight - 8
        ? anchor.bottom + 6
        : Math.max(8, anchor.top - bounds.height - 6)
      const left = Math.max(8, Math.min(anchor.left, window.innerWidth - bounds.width - 8))
      setPosition((prev) => (prev && prev.top === top && prev.left === left ? prev : { top, left }))
    }
    reposition()

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open])

  useEffect(() => {
    if (!open || !position) return
    const selected = menuRef.current?.querySelector<HTMLButtonElement>('button[aria-checked="true"]')
    const initialItem = selected ?? menuRef.current?.querySelector<HTMLButtonElement>('button')
    initialItem?.focus({ preventScroll: true })
  }, [open, position])

  const close = (restoreFocus = true) => {
    setOpen(false)
    setPosition(null)
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true })
  }

  return <>
    <button
      ref={triggerRef}
      id={id}
      type="button"
      className={`filter-chip filter-today-trigger ${activeOption ? 'active' : ''}`}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? `${id}-menu` : undefined}
      onClick={() => setOpen((prev) => !prev)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          setOpen(true)
        }
      }}
    >
      <span>{activeOption ? `Today: ${activeOption.shortLabel}` : 'Today'}</span>
      {activeOption && <span className="filter-chip-count tabular-nums">{counts[activeOption.value]}</span>}
      <ChevronDownIcon size={12} className={`filter-caret ${open ? 'open' : ''}`} />
    </button>
    {open && createPortal(<div
      ref={menuRef}
      id={`${id}-menu`}
      role="menu"
      data-floating-popover
      aria-labelledby={id}
      className="action-menu filter-today-menu"
      style={{ top: position?.top ?? 0, left: position?.left ?? 0, visibility: position ? 'visible' : 'hidden' }}
      onKeyDown={(event) => {
        const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
          event.preventDefault()
          const next = event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? buttons.length - 1
              : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
          buttons[next]?.focus()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close(true)
        } else if (event.key === 'Tab') {
          close(false)
        }
      }}
    >
      {TODAY_FILTER_OPTIONS.map((option) => {
        const selected = filter === option.value
        return <button
          key={option.value}
          type="button"
          role="menuitemradio"
          aria-checked={selected}
          className={`filter-today-item ${selected ? 'is-selected' : ''}`}
          tabIndex={-1}
          onClick={() => {
            onSelect(selected ? 'all' : option.value)
            close(true)
          }}
        >
          <span className="filter-today-check" aria-hidden="true">{selected ? <CheckIcon size={12} strokeWidth={2.5} /> : null}</span>
          <span className="filter-today-label">{option.label}</span>
          <span className="filter-chip-count tabular-nums">{counts[option.value]}</span>
        </button>
      })}
      {activeOption && <button
        type="button"
        role="menuitem"
        className="menu-separator"
        tabIndex={-1}
        onClick={() => {
          onSelect('all')
          close(true)
        }}
      >
        <span>Clear Today Filter</span>
      </button>}
    </div>, document.body)}
  </>
}
