import type { DailyWeekDto, ISODate, ProjectDto } from './types'
import { addDays, daysBetween } from './ui-format.ts'

export type ProjectFilter =
  | 'all'
  | 'active'
  | 'completed'
  | 'canceled'
  | 'planned-today'
  | 'logged-today'
  | 'not-logged-today'
  | 'inactive'
  | 'archived'

export interface FilterProjectTreeOptions {
  query: string
  filter: ProjectFilter
  today: ISODate
  inactiveDays: number
}

export interface FilteredProjectTreeResult {
  filteredProjects: ProjectDto[]
  matchedIds: Set<string>
  ancestorIds: Set<string>
  tempExpandedIds: Set<string>
  directMatchCount: number
  nonArchivedCount: number
  archivedCount: number
  archivedMatchCount: number
  isFiltered: boolean
}

export interface ActivityTimelineDay {
  date: ISODate
  hasProgress: boolean
  isCompletedDay: boolean
  isToday: boolean
}

export function isProjectArchived(project: Pick<ProjectDto, 'archivedAt'>): boolean {
  return Boolean(project.archivedAt)
}

export function canArchiveProject(project: ProjectDto, projects: readonly ProjectDto[]): boolean {
  if (project.status !== 'completed' || isProjectArchived(project)) return false
  const childrenByParent = new Map<string, ProjectDto[]>()
  for (const item of projects) {
    if (item.parentId) {
      const list = childrenByParent.get(item.parentId)
      if (list) list.push(item)
      else childrenByParent.set(item.parentId, [item])
    }
  }
  const visited = new Set<string>([project.id])
  const stack = [project.id]
  while (stack.length > 0) {
    const id = stack.pop()!
    for (const child of childrenByParent.get(id) ?? []) {
      if (visited.has(child.id)) continue
      visited.add(child.id)
      if (!isProjectArchived(child) && child.status !== 'completed') {
        return false
      }
      stack.push(child.id)
    }
  }
  return true
}

export function getLastProgressDate(project: Pick<ProjectDto, 'recentProgressDates' | 'progressedToday'>, today?: ISODate): ISODate | null {
  const latest = project.recentProgressDates.length > 0
    ? project.recentProgressDates[project.recentProgressDates.length - 1]
    : null
  if (project.progressedToday && today && (!latest || today > latest)) {
    return today
  }
  return latest
}

export function getProjectInactiveDays(
  project: Pick<ProjectDto, 'status' | 'progressCount' | 'recentProgressDates' | 'progressedToday'>,
  today: ISODate,
): number | null {
  if (project.status !== 'active') return null
  if (project.progressedToday) return 0
  const lastDate = getLastProgressDate(project, today)
  if (!lastDate) return null
  return Math.max(0, daysBetween(lastDate, today))
}

export function isProjectInactive(
  project: Pick<ProjectDto, 'status' | 'progressCount' | 'recentProgressDates' | 'progressedToday'>,
  today: ISODate,
  thresholdDays: number,
): boolean {
  if (project.status !== 'active') return false
  if (project.progressedToday) return false
  const lastDate = getLastProgressDate(project, today)
  if (!lastDate) return true
  return daysBetween(lastDate, today) >= thresholdDays
}

function matchesFilter(project: ProjectDto, filter: ProjectFilter, today: ISODate, inactiveDays: number): boolean {
  const archived = isProjectArchived(project)
  if (filter === 'archived') {
    return archived
  }
  if (archived) {
    return false
  }
  switch (filter) {
    case 'all':
      return true
    case 'active':
      return project.status === 'active'
    case 'completed':
      return project.status === 'completed'
    case 'canceled':
      return project.status === 'canceled'
    case 'planned-today':
      return Boolean(project.plannedToday)
    case 'logged-today':
      return project.progressedToday
    case 'not-logged-today':
      return project.status === 'active' && !project.progressedToday
    case 'inactive':
      return isProjectInactive(project, today, inactiveDays)
  }
}

export function filterProjectTree(
  projects: ProjectDto[],
  options: FilterProjectTreeOptions,
): FilteredProjectTreeResult {
  const normalizedQuery = options.query.trim().toLowerCase()
  const isFiltered = normalizedQuery.length > 0 || options.filter !== 'all'

  let archivedCount = 0
  let archivedMatchCount = 0
  for (const project of projects) {
    if (isProjectArchived(project)) {
      archivedCount += 1
      if (normalizedQuery.length > 0 && project.title.toLowerCase().includes(normalizedQuery)) {
        archivedMatchCount += 1
      }
    }
  }
  const nonArchivedCount = projects.length - archivedCount

  if (!isFiltered) {
    const visibleProjects = projects.filter((item) => !isProjectArchived(item))
    const allIds = new Set(visibleProjects.map((item) => item.id))
    return {
      filteredProjects: visibleProjects,
      matchedIds: allIds,
      ancestorIds: new Set<string>(),
      tempExpandedIds: new Set<string>(),
      directMatchCount: visibleProjects.length,
      nonArchivedCount,
      archivedCount,
      archivedMatchCount: 0,
      isFiltered: false,
    }
  }

  const byId = new Map(projects.map((item) => [item.id, item]))
  const matchedIds = new Set<string>()

  for (const project of projects) {
    const queryOk = normalizedQuery.length === 0 || project.title.toLowerCase().includes(normalizedQuery)
    const filterOk = matchesFilter(project, options.filter, options.today, options.inactiveDays)
    if (queryOk && filterOk) {
      matchedIds.add(project.id)
    }
  }

  const visibleIds = new Set<string>(matchedIds)
  const ancestorIds = new Set<string>()
  const tempExpandedIds = new Set<string>()

  for (const id of matchedIds) {
    let parentId = byId.get(id)?.parentId ?? null
    const visited = new Set<string>([id])
    while (parentId && !visited.has(parentId)) {
      visited.add(parentId)
      const parent = byId.get(parentId)
      if (!parent) break
      visibleIds.add(parent.id)
      tempExpandedIds.add(parent.id)
      if (!matchedIds.has(parent.id)) {
        ancestorIds.add(parent.id)
      }
      parentId = parent.parentId
    }
  }

  const filteredProjects = projects.filter((item) => visibleIds.has(item.id))

  return {
    filteredProjects,
    matchedIds,
    ancestorIds,
    tempExpandedIds,
    directMatchCount: matchedIds.size,
    nonArchivedCount,
    archivedCount,
    archivedMatchCount: options.filter === 'archived' ? 0 : archivedMatchCount,
    isFiltered: true,
  }
}

export function computeProjectFilterCounts(
  projects: readonly ProjectDto[],
  today: ISODate,
  inactiveDays: number,
): Record<ProjectFilter, number> {
  const counts: Record<ProjectFilter, number> = {
    all: 0,
    active: 0,
    completed: 0,
    canceled: 0,
    'planned-today': 0,
    'logged-today': 0,
    'not-logged-today': 0,
    inactive: 0,
    archived: 0,
  }
  for (const project of projects) {
    if (isProjectArchived(project)) {
      counts.archived += 1
      continue
    }
    counts.all += 1
    if (project.status === 'active') counts.active += 1
    else if (project.status === 'completed') counts.completed += 1
    else if (project.status === 'canceled') counts.canceled += 1
    if (project.plannedToday) counts['planned-today'] += 1
    if (project.progressedToday) counts['logged-today'] += 1
    else if (project.status === 'active') counts['not-logged-today'] += 1
    if (isProjectInactive(project, today, inactiveDays)) counts.inactive += 1
  }
  return counts
}

export function computeDuplicateProjectShortIds(projects: readonly ProjectDto[]): Map<string, string> {
  const byId = new Map(projects.map((item) => [item.id, item]))
  const pathGroups = new Map<string, string[]>()

  for (const project of projects) {
    const path: string[] = []
    const visited = new Set<string>()
    let current: ProjectDto | undefined = project
    while (current && !visited.has(current.id)) {
      visited.add(current.id)
      path.unshift(current.title)
      current = current.parentId ? byId.get(current.parentId) : undefined
    }
    const key = JSON.stringify(path)
    const group = pathGroups.get(key)
    if (group) group.push(project.id)
    else pathGroups.set(key, [project.id])
  }

  const result = new Map<string, string>()
  for (const ids of pathGroups.values()) {
    if (ids.length <= 1) continue
    for (const id of ids) {
      let length = Math.min(4, id.length)
      while (length < id.length && ids.some((other) => other !== id && other.startsWith(id.slice(0, length)))) {
        length += 1
      }
      result.set(id, id.slice(0, length))
    }
  }
  return result
}

export function collectAncestorIds(projects: ProjectDto[], projectId: string): string[] {
  const byId = new Map(projects.map((item) => [item.id, item]))
  const ancestors: string[] = []
  const visited = new Set<string>([projectId])
  let current = byId.get(projectId)?.parentId ?? null
  while (current && !visited.has(current)) {
    visited.add(current)
    const parent = byId.get(current)
    if (!parent) break
    ancestors.unshift(parent.id)
    current = parent.parentId
  }
  return ancestors
}

export function buildProgressDatesMapFromWeeks(
  weeks: readonly (DailyWeekDto | undefined)[],
): Map<string, Set<ISODate>> {
  const map = new Map<string, Set<ISODate>>()
  const record = (projectId: string, date: ISODate) => {
    let dates = map.get(projectId)
    if (!dates) {
      dates = new Set<ISODate>()
      map.set(projectId, dates)
    }
    dates.add(date)
  }

  for (const week of weeks) {
    if (!week) continue
    for (const day of week.days) {
      for (const item of day.progressedProjects) {
        record(item.projectId, day.date)
      }
      for (const item of day.completedProjects) {
        if (item.progressedSameDay) {
          record(item.projectId, day.date)
        }
      }
    }
  }

  return map
}

export function buildActivityTimeline(
  project: Pick<ProjectDto, 'id' | 'status' | 'completedDate' | 'recentProgressDates' | 'progressedToday'>,
  today: ISODate,
  windowDays: number,
  progressDatesByProject?: ReadonlyMap<string, ReadonlySet<ISODate>>,
): ActivityTimelineDay[] {
  const count = Math.max(1, Math.floor(windowDays))
  const start = addDays(today, -(count - 1))
  const progressSet = new Set<ISODate>()

  const fromWeeks = progressDatesByProject?.get(project.id)
  if (fromWeeks) {
    for (const date of fromWeeks) {
      if (date <= today) progressSet.add(date)
    }
  }
  for (const date of project.recentProgressDates) {
    if (date <= today) progressSet.add(date)
  }
  if (project.progressedToday) {
    progressSet.add(today)
  }

  const completedDate = project.status === 'completed' ? project.completedDate : null
  const cells: ActivityTimelineDay[] = []
  for (let offset = 0; offset < count; offset += 1) {
    const date = addDays(start, offset)
    cells.push({
      date,
      hasProgress: progressSet.has(date),
      isCompletedDay: completedDate === date,
      isToday: date === today,
    })
  }
  return cells
}
