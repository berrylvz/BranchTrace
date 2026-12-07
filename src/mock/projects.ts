import type { CompletedArchivePreviewDto, CompletedArchiveResultDto, ProjectDetailDto, ProjectDto } from '../types'
import { addDays } from '../ui-format.ts'
import {
  activeProjectById,
  buildParentPath,
  checkReorderMembership,
  checkVersion,
  mockFail,
  mockToday,
  nextId,
  nextOrder,
  projectDto,
  projectIsTrashed,
  sortedDates,
  treeOrder,
  unarchiveArchivedAncestorsInProjects,
  validateIsoDate,
  validateMonth,
  validateTitle,
} from './store.ts'
import type { MockCommandHandler, MockState, MockStore } from './store.ts'

function withArchiveExempt(state: MockState, exemptSet: Set<string>): MockState {
  if (exemptSet.size === 0) {
    const { archiveExemptIds: _unused, ...rest } = state
    return rest
  }
  return { ...state, archiveExemptIds: Array.from(exemptSet) }
}

function trashedProjectIds(state: MockState): Set<string> {
  const trashed = new Set<string>()
  for (const project of state.projects) {
    if (projectIsTrashed(project, state)) trashed.add(project.id)
  }
  return trashed
}

function ensureTerminalDateNotBeforeProgress(state: MockState, projectId: string, terminalDate: string) {
  const dates = sortedDates(state.progress[projectId])
  const latest = dates[dates.length - 1]
  if (latest && latest > terminalDate) {
    mockFail(
      'TERMINAL_DATE_BEFORE_PROGRESS',
      `End date cannot be earlier than the latest progress date (${latest}). Remove later progress entries first.`,
      { latestProgressDate: latest },
    )
  }
}

function transitionProjectStatus(
  store: MockStore,
  state: MockState,
  args: Record<string, unknown>,
  target: 'completed' | 'canceled' | 'active',
): ProjectDto {
  const project = activeProjectById(state, String(args.projectId))
  checkVersion(args.expectedVersion, project.version)
  const today = mockToday(state)
  let updated: ProjectDto
  const exemptSet = new Set(state.archiveExemptIds ?? [])
  exemptSet.delete(project.id)

  if (target === 'active') {
    if (project.status === 'active') {
      mockFail('INVALID_STATUS_TRANSITION', 'Project is already active')
    }
    updated = { ...project, status: 'active', completedDate: null, canceledDate: null, archivedAt: null, version: project.version + 1 }
  } else {
    if (project.status !== 'active') {
      mockFail('INVALID_STATUS_TRANSITION', 'Only active projects can be completed or canceled')
    }
    ensureTerminalDateNotBeforeProgress(state, project.id, today)
    updated = target === 'completed'
      ? { ...project, status: 'completed', completedDate: today, canceledDate: null, archivedAt: null, version: project.version + 1 }
      : { ...project, status: 'canceled', completedDate: null, canceledDate: today, archivedAt: null, version: project.version + 1 }
  }

  let nextProjects = state.projects.map((item) => item.id === project.id ? updated : item)
  if (target === 'active') {
    nextProjects = unarchiveArchivedAncestorsInProjects(nextProjects, project.id, trashedProjectIds(state))
  }
  const nextState = withArchiveExempt({ ...state, projects: nextProjects }, exemptSet)
  store.saveState(nextState)
  return projectDto(updated, nextState)
}

interface MockAutoArchivePlan {
  cutoffDate: string
  eligibleIds: string[]
  eligibleRootCount: number
  eligibleSubprojectCount: number
  protectedParentCount: number
}

function validateAutoArchiveDays(raw: unknown): number {
  const days = Number(raw)
  if (![0, 30, 90].includes(days)) {
    mockFail('INVALID_INPUT', 'Completed project auto-archive retention must be 0 (never), 30, or 90 days')
  }
  return days
}

function computeMockAutoArchivePlan(state: MockState, retentionDays: number, today: string): MockAutoArchivePlan {
  if (retentionDays <= 0) {
    return {
      cutoffDate: today,
      eligibleIds: [],
      eligibleRootCount: 0,
      eligibleSubprojectCount: 0,
      protectedParentCount: 0,
    }
  }

  const cutoffDate = addDays(today, -retentionDays)
  const visible = state.projects.filter((project) => !projectIsTrashed(project, state))
  const byId = new Map(visible.map((project) => [project.id, project]))
  const childrenByParent = new Map<string | null, ProjectDto[]>()
  for (const project of visible) {
    const siblings = childrenByParent.get(project.parentId)
    if (siblings) siblings.push(project)
    else childrenByParent.set(project.parentId, [project])
  }

  const postOrder: string[] = []
  const visited = new Set<string>()
  const stack: Array<[string, boolean]> = []
  for (const project of visible) {
    if (!project.parentId || !byId.has(project.parentId)) {
      stack.push([project.id, false])
    }
  }
  while (stack.length > 0) {
    const [id, expanded] = stack.pop()!
    if (expanded) {
      postOrder.push(id)
      continue
    }
    if (visited.has(id)) continue
    visited.add(id)
    stack.push([id, true])
    for (const child of childrenByParent.get(id) ?? []) {
      if (!visited.has(child.id)) stack.push([child.id, false])
    }
  }
  for (const project of visible) {
    if (!visited.has(project.id)) {
      visited.add(project.id)
      postOrder.push(project.id)
    }
  }

  const exemptSet = new Set(state.archiveExemptIds ?? [])
  const subtreeReady = new Map<string, boolean>()
  const eligibleIds: string[] = []
  let eligibleRootCount = 0
  let eligibleSubprojectCount = 0
  let protectedParentCount = 0

  for (const id of postOrder) {
    const project = byId.get(id)!
    const isArchived = Boolean(project.archivedAt)
    const selfEligible = project.status === 'completed'
      && !isArchived
      && !exemptSet.has(project.id)
      && Boolean(project.completedDate && project.completedDate <= cutoffDate)
    const children = childrenByParent.get(id) ?? []
    const allChildrenReady = children.every((child) => Boolean(child.archivedAt) || subtreeReady.get(child.id) === true)
    const ready = (isArchived || selfEligible) && allChildrenReady
    subtreeReady.set(id, ready)

    if (selfEligible) {
      if (allChildrenReady) {
        eligibleIds.push(project.id)
        if (project.parentId === null) eligibleRootCount += 1
        else eligibleSubprojectCount += 1
      } else {
        protectedParentCount += 1
      }
    }
  }

  return {
    cutoffDate,
    eligibleIds,
    eligibleRootCount,
    eligibleSubprojectCount,
    protectedParentCount,
  }
}

export function runMockAutoArchiveCompleted(
  store: MockStore,
  state: MockState,
  retentionDays: number,
): CompletedArchiveResultDto {
  const days = validateAutoArchiveDays(retentionDays)
  const today = mockToday(state)
  if (days <= 0) {
    return { archivedProjectCount: 0, cutoffDate: today }
  }
  const plan = computeMockAutoArchivePlan(state, days, today)
  if (plan.eligibleIds.length === 0) {
    return { archivedProjectCount: 0, cutoffDate: plan.cutoffDate }
  }
  const eligibleSet = new Set(plan.eligibleIds)
  const now = new Date().toISOString()
  const nextState: MockState = {
    ...state,
    projects: state.projects.map((project) => (
      eligibleSet.has(project.id)
        ? { ...project, archivedAt: now, version: project.version + 1 }
        : project
    )),
  }
  store.saveState(nextState)
  return {
    archivedProjectCount: plan.eligibleIds.length,
    cutoffDate: plan.cutoffDate,
  }
}

export const projectHandlers: Record<string, MockCommandHandler> = {
  get_project_tree: (_store, state) => (
    treeOrder(state.projects.filter((project) => !projectIsTrashed(project, state)))
      .map((project) => projectDto(project, state))
  ),

  get_project_detail: (_store, state, args): ProjectDetailDto => {
    const id = String(args.projectId)
    const activeProjects = state.projects.filter((item) => !projectIsTrashed(item, state))
    const project = activeProjects.find((item) => item.id === id)
    if (!project) mockFail('NOT_FOUND', 'Project not found')
    const byId = new Map(activeProjects.map((item) => [item.id, item]))
    const today = mockToday(state)
    const upcomingPlanDates = Object.entries(state.dailyPlans ?? {})
      .filter(([date, entries]) => date >= today && entries.some((entry) => entry.projectId === id))
      .map(([date]) => date)
      .sort()
    return {
      ...projectDto(project, state),
      parentPath: buildParentPath(project, byId),
      progressDates: sortedDates(state.progress[id]),
      upcomingPlanDates,
    }
  },

  get_project_progress_month: (_store, state, args) => {
    const month = validateMonth(args.month)
    const project = activeProjectById(state, String(args.projectId))
    return sortedDates(state.progress[project.id]).filter((date) => date.startsWith(month))
  },

  create_project: (store, state, args) => {
    const title = validateTitle(args.title)
    const parentId = args.parentId ? String(args.parentId) : null
    if (parentId !== null) {
      const parent = state.projects.find((item) => item.id === parentId && !projectIsTrashed(item, state))
      if (!parent) {
        mockFail('INVALID_PARENT', 'Parent project does not exist or is in Trash')
      }
      if (parent.archivedAt) {
        mockFail('INVALID_PARENT', 'Unarchive the parent project before adding subprojects')
      }
    }
    const siblings = state.projects.filter((item) => item.parentId === parentId && !projectIsTrashed(item, state))
    const project: ProjectDto = {
      id: nextId(),
      parentId,
      title,
      status: 'active',
      completedDate: null,
      canceledDate: null,
      archivedAt: null,
      sortOrder: nextOrder(siblings),
      version: 0,
      isExpanded: true,
      recentProgressDates: [],
      progressCount: 0,
      progressedToday: false,
      plannedToday: false,
    }
    const nextState: MockState = {
      ...state,
      projects: [...state.projects, project],
      progress: { ...state.progress, [project.id]: [] },
    }
    store.saveState(nextState)
    return projectDto(project, nextState)
  },

  rename_project: (store, state, args) => {
    const title = validateTitle(args.title)
    const project = activeProjectById(state, String(args.projectId))
    checkVersion(args.expectedVersion, project.version)
    const updated: ProjectDto = { ...project, title, version: project.version + 1 }
    const nextState = store.updateProject(state, project.id, updated)
    return projectDto(updated, nextState)
  },

  set_project_expanded: (store, state, args) => {
    const project = activeProjectById(state, String(args.projectId))
    const updated: ProjectDto = { ...project, isExpanded: Boolean(args.isExpanded) }
    const nextState = store.updateProject(state, project.id, updated)
    return projectDto(updated, nextState)
  },

  set_all_projects_expanded: (store, state, args) => {
    const isExpanded = Boolean(args.isExpanded)
    const projects = state.projects.map((project) => (
      projectIsTrashed(project, state) ? project : { ...project, isExpanded }
    ))
    const nextState: MockState = { ...state, projects }
    store.saveState(nextState)
    return treeOrder(projects.filter((project) => !projectIsTrashed(project, nextState)))
      .map((project) => projectDto(project, nextState))
  },

  reorder_project_siblings: (store, state, args) => {
    const parentId = args.parentId ? String(args.parentId) : null
    const orderedIds = Array.isArray(args.orderedIds) ? args.orderedIds.map(String) : []
    const current = state.projects
      .filter((item) => item.parentId === parentId && !projectIsTrashed(item, state) && !item.archivedAt)
      .map((item) => item.id)
    checkReorderMembership(current, orderedIds, 'Reorder list must include all projects in the same level')
    const orderIndex = new Map(orderedIds.map((projectId, idx) => [projectId, (idx + 1) * 1024]))
    const nextState: MockState = {
      ...state,
      projects: state.projects.map((item) => {
        const sortOrder = orderIndex.get(item.id)
        return sortOrder !== undefined ? { ...item, sortOrder, version: item.version + 1 } : item
      }),
    }
    store.saveState(nextState)
    return orderedIds
      .map((projectId) => nextState.projects.find((item) => item.id === projectId)!)
      .map((project) => projectDto(project, nextState))
  },

  move_project: (store, state, args) => {
    const project = activeProjectById(state, String(args.projectId))
    checkVersion(args.expectedVersion, project.version)
    if (project.archivedAt) {
      mockFail('INVALID_STATUS_TRANSITION', 'Unarchive the project before moving it')
    }
    const targetParentId = args.targetParentId ? String(args.targetParentId) : null
    const activeProjects = state.projects.filter((item) => !projectIsTrashed(item, state))
    const byId = new Map(activeProjects.map((item) => [item.id, item]))
    if (targetParentId !== null) {
      const target = byId.get(targetParentId)
      if (!target) {
        mockFail('INVALID_PARENT', 'Target project does not exist or is in Trash')
      }
      if (target.archivedAt) {
        mockFail('INVALID_PARENT', 'Unarchive the target parent project before moving projects into it')
      }
      let current: string | null = targetParentId
      const visited = new Set<string>()
      while (current) {
        if (current === project.id) {
          mockFail('INVALID_PARENT', 'Cannot move a project into itself or its descendants')
        }
        if (visited.has(current)) {
          mockFail('DB_ERROR', 'Project tree contains a cycle')
        }
        visited.add(current)
        current = byId.get(current)?.parentId ?? null
      }
    }
    const sortOrder = nextOrder(activeProjects.filter((item) => item.parentId === targetParentId))
    const updated: ProjectDto = { ...project, parentId: targetParentId, sortOrder, version: project.version + 1 }
    const nextState = store.updateProject(state, project.id, updated)
    return projectDto(updated, nextState)
  },

  set_project_progress: (store, state, args) => {
    const project = activeProjectById(state, String(args.projectId))
    checkVersion(args.expectedVersion, project.version)
    const today = mockToday(state)
    const date = args.date ? validateIsoDate(args.date) : today
    const present = Boolean(args.present)
    const existing = sortedDates(state.progress[project.id])
    let nextDates = existing
    let changed = false
    if (present) {
      if (project.status !== 'active') {
        mockFail('INVALID_STATUS_TRANSITION', 'Cannot log new progress for a completed or canceled project')
      }
      if (date > today) {
        mockFail('FUTURE_DATE_FORBIDDEN', 'Cannot log progress for a future date')
      }
      if (!existing.includes(date)) {
        nextDates = [...existing, date].sort()
        changed = true
      }
    } else if (existing.includes(date)) {
      nextDates = existing.filter((item) => item !== date)
      changed = true
    }
    const updated = changed ? { ...project, version: project.version + 1 } : project
    const nextState: MockState = {
      ...state,
      projects: changed ? state.projects.map((item) => item.id === project.id ? updated : item) : state.projects,
      progress: { ...state.progress, [project.id]: nextDates },
    }
    store.saveState(nextState)
    return projectDto(updated, nextState)
  },

  complete_project: (store, state, args) => transitionProjectStatus(store, state, args, 'completed'),
  cancel_project: (store, state, args) => transitionProjectStatus(store, state, args, 'canceled'),
  restore_project: (store, state, args) => transitionProjectStatus(store, state, args, 'active'),

  update_project_terminal_date: (store, state, args) => {
    const project = activeProjectById(state, String(args.projectId))
    checkVersion(args.expectedVersion, project.version)
    if (project.status === 'active') {
      mockFail('INVALID_STATUS_TRANSITION', 'Active projects do not have an end date')
    }
    const date = validateIsoDate(args.date)
    if (date > mockToday(state)) {
      mockFail('FUTURE_DATE_FORBIDDEN', 'End date cannot be in the future')
    }
    ensureTerminalDateNotBeforeProgress(state, project.id, date)
    const updated: ProjectDto = project.status === 'completed'
      ? { ...project, completedDate: date, version: project.version + 1 }
      : { ...project, canceledDate: date, version: project.version + 1 }
    const nextState = store.updateProject(state, project.id, updated)
    return projectDto(updated, nextState)
  },

  archive_project: (store, state, args) => {
    const project = activeProjectById(state, String(args.projectId))
    checkVersion(args.expectedVersion, project.version)
    if (project.status !== 'completed') {
      mockFail('INVALID_STATUS_TRANSITION', 'Only completed projects can be archived')
    }
    if (project.archivedAt) {
      mockFail('INVALID_STATUS_TRANSITION', 'Project is already archived')
    }

    const visible = state.projects.filter((item) => !projectIsTrashed(item, state))
    const childrenByParent = new Map<string, ProjectDto[]>()
    for (const item of visible) {
      if (item.parentId) {
        const list = childrenByParent.get(item.parentId)
        if (list) list.push(item)
        else childrenByParent.set(item.parentId, [item])
      }
    }

    const toArchive = new Set<string>([project.id])
    const visited = new Set<string>([project.id])
    const stack = [project.id]
    while (stack.length > 0) {
      const currentId = stack.pop()!
      for (const child of childrenByParent.get(currentId) ?? []) {
        if (visited.has(child.id)) continue
        visited.add(child.id)
        if (!child.archivedAt) {
          if (child.status !== 'completed') {
            mockFail('INVALID_STATUS_TRANSITION', 'Cannot archive a project while it has active or canceled subprojects')
          }
          toArchive.add(child.id)
        }
        stack.push(child.id)
      }
    }

    const now = new Date().toISOString()
    const exemptSet = new Set(state.archiveExemptIds ?? [])
    for (const id of toArchive) exemptSet.delete(id)
    const nextProjects = state.projects.map((item) => (
      toArchive.has(item.id)
        ? { ...item, archivedAt: now, version: item.version + 1 }
        : item
    ))
    const nextState = withArchiveExempt({ ...state, projects: nextProjects }, exemptSet)
    store.saveState(nextState)
    const updated = nextProjects.find((item) => item.id === project.id)!
    return projectDto(updated, nextState)
  },

  unarchive_project: (store, state, args) => {
    const project = activeProjectById(state, String(args.projectId))
    checkVersion(args.expectedVersion, project.version)
    if (!project.archivedAt) {
      mockFail('INVALID_STATUS_TRANSITION', 'Project is not archived')
    }
    const exemptSet = new Set(state.archiveExemptIds ?? [])
    exemptSet.add(project.id)
    let nextProjects = state.projects.map((item) => (
      item.id === project.id
        ? { ...item, archivedAt: null, version: item.version + 1 }
        : item
    ))
    nextProjects = unarchiveArchivedAncestorsInProjects(nextProjects, project.id, trashedProjectIds(state))
    const nextState = withArchiveExempt({ ...state, projects: nextProjects }, exemptSet)
    store.saveState(nextState)
    const updated = nextProjects.find((item) => item.id === project.id)!
    return projectDto(updated, nextState)
  },

  preview_auto_archive_completed: (_store, state, args): CompletedArchivePreviewDto => {
    const retentionDays = validateAutoArchiveDays(args.retentionDays)
    const today = mockToday(state)
    const plan = computeMockAutoArchivePlan(state, retentionDays, today)
    return {
      retentionDays,
      cutoffDate: plan.cutoffDate,
      eligibleProjectCount: plan.eligibleIds.length,
      eligibleRootCount: plan.eligibleRootCount,
      eligibleSubprojectCount: plan.eligibleSubprojectCount,
      protectedParentCount: plan.protectedParentCount,
    }
  },

  archive_expired_completed_projects: (store, state, args): CompletedArchiveResultDto => (
    runMockAutoArchiveCompleted(store, state, Number(args.retentionDays))
  ),
}
