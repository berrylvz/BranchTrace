import type {
  CarryOverResultDto,
  DailyPlanDto,
  DailyPlanItemDto,
  ProjectDailyItem,
  ReminderDailyItem,
} from '../types'
import { addDays } from '../ui-format.ts'
import {
  activeProjectById,
  buildParentPath,
  checkReorderMembership,
  mockFail,
  mockToday,
  nextOrder,
  projectIsTrashed,
  sortedDates,
  validateIsoDate,
} from './store.ts'
import type { MockCommandHandler, MockPlanEntry, MockState } from './store.ts'
import {
  applyShortIdsToList,
  bucketReminders,
  compareCrossDayCompleted,
  compareOverdue,
  comparePlanned,
} from './views.ts'

function resolvePlanDate(raw: unknown, today: string): string {
  if (raw === undefined || raw === null || raw === '') return today
  return validateIsoDate(raw)
}

function ensureEditable(date: string, today: string) {
  if (date < today) {
    mockFail('SCHEDULE_IN_PAST', 'Cannot modify daily plan for a past date')
  }
}

function planEntriesFor(state: MockState, date: string): MockPlanEntry[] {
  return [...(state.dailyPlans?.[date] ?? [])].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.projectId.localeCompare(b.projectId),
  )
}

function countCarryOverCandidates(state: MockState, fromDate: string, toDate: string): number {
  const fromEntries = planEntriesFor(state, fromDate)
  const toSet = new Set(planEntriesFor(state, toDate).map((entry) => entry.projectId))
  let count = 0
  for (const entry of fromEntries) {
    if (toSet.has(entry.projectId)) continue
    const project = state.projects.find((item) => item.id === entry.projectId && !projectIsTrashed(item, state))
    if (!project || project.status !== 'active') continue
    const progress = sortedDates(state.progress[project.id])
    if (progress.includes(fromDate)) continue
    count += 1
  }
  return count
}

export function buildDailyPlan(state: MockState, requestedDate: unknown): DailyPlanDto {
  const today = mockToday(state)
  const date = resolvePlanDate(requestedDate, today)
  const editable = date >= today

  const visibleProjects = state.projects.filter((project) => !projectIsTrashed(project, state))
  const byId = new Map(visibleProjects.map((project) => [project.id, project]))
  const entries = planEntriesFor(state, date)

  const plannedIds = new Set<string>()
  const items: DailyPlanItemDto[] = []
  for (const entry of entries) {
    const project = byId.get(entry.projectId)
    if (!project) continue
    plannedIds.add(project.id)
    const progress = sortedDates(state.progress[project.id])
    items.push({
      project: {
        projectId: project.id,
        title: project.title,
        parentPath: buildParentPath(project, byId),
        shortId: null,
        status: project.status,
      },
      projectVersion: project.version,
      sortOrder: entry.sortOrder,
      progressedOnDate: progress.includes(date),
    })
  }

  const unplannedProgressed: ProjectDailyItem[] = []
  for (const project of visibleProjects) {
    if (plannedIds.has(project.id)) continue
    const progress = sortedDates(state.progress[project.id])
    if (progress.includes(date)) {
      unplannedProgressed.push({
        projectId: project.id,
        title: project.title,
        parentPath: buildParentPath(project, byId),
        shortId: null,
        status: project.status,
      })
    }
  }
  unplannedProgressed.sort((a, b) => a.title.localeCompare(b.title) || a.projectId.localeCompare(b.projectId))
  applyShortIdsToList([...items.map((item) => item.project), ...unplannedProgressed])

  const plannedReminders: ReminderDailyItem[] = []
  const crossDayCompleted: ReminderDailyItem[] = []
  const overdue: ReminderDailyItem[] = []
  const dayIndexes = new Map<string, number>([[date, 0]])
  bucketReminders(
    state,
    today,
    dayIndexes,
    (_dayIndex, item) => plannedReminders.push(item),
    (_dayIndex, item) => crossDayCompleted.push(item),
    (item) => overdue.push(item),
  )
  plannedReminders.sort(comparePlanned)
  crossDayCompleted.sort(compareCrossDayCompleted)
  overdue.sort(compareOverdue)

  const carryOverCandidateCount = date === today
    ? countCarryOverCandidates(state, addDays(today, -1), date)
    : 0

  return {
    date,
    today,
    editable,
    items,
    unplannedProgressed,
    reminders: [...plannedReminders, ...crossDayCompleted],
    overdueReminders: date === today ? overdue : [],
    carryOverCandidateCount,
  }
}

export const planHandlers: Record<string, MockCommandHandler> = {
  get_daily_plan: (_store, state, args) => buildDailyPlan(state, args.date),

  add_projects_to_plan: (store, state, args) => {
    const today = mockToday(state)
    const date = resolvePlanDate(args.date, today)
    ensureEditable(date, today)
    const rawIds = Array.isArray(args.projectIds) ? args.projectIds.map(String) : []
    const uniqueIds = Array.from(new Set(rawIds))

    for (const id of uniqueIds) {
      const project = activeProjectById(state, id)
      if (project.status !== 'active') {
        mockFail('INVALID_STATUS_TRANSITION', 'Only active projects can be added to a daily plan')
      }
    }

    const current = planEntriesFor(state, date)
    const existingSet = new Set(current.map((entry) => entry.projectId))
    let sortCursor = current.length > 0 ? nextOrder(current) - 1024 : 0
    const now = new Date().toISOString()
    const nextEntries = [...current]
    for (const id of uniqueIds) {
      if (existingSet.has(id)) continue
      sortCursor += 1024
      nextEntries.push({ projectId: id, sortOrder: sortCursor, createdAt: now })
    }

    const nextState: MockState = {
      ...state,
      dailyPlans: { ...(state.dailyPlans ?? {}), [date]: nextEntries },
    }
    store.saveState(nextState)
    return buildDailyPlan(nextState, date)
  },

  remove_project_from_plan: (store, state, args) => {
    const today = mockToday(state)
    const date = resolvePlanDate(args.date, today)
    ensureEditable(date, today)
    const projectId = String(args.projectId)
    const current = planEntriesFor(state, date)
    const nextEntries = current.filter((entry) => entry.projectId !== projectId)
    const nextPlans = { ...(state.dailyPlans ?? {}) }
    if (nextEntries.length > 0) nextPlans[date] = nextEntries
    else delete nextPlans[date]
    const nextState: MockState = { ...state, dailyPlans: nextPlans }
    store.saveState(nextState)
    return buildDailyPlan(nextState, date)
  },

  reorder_daily_plan: (store, state, args) => {
    const today = mockToday(state)
    const date = resolvePlanDate(args.date, today)
    ensureEditable(date, today)
    const projectIds = Array.isArray(args.projectIds) ? args.projectIds.map(String) : []
    const currentEntries = planEntriesFor(state, date)
    const visibleCurrentIds = currentEntries
      .filter((entry) => {
        const project = state.projects.find((item) => item.id === entry.projectId)
        return project && !projectIsTrashed(project, state)
      })
      .map((entry) => entry.projectId)

    checkReorderMembership(
      visibleCurrentIds,
      projectIds,
      'Reorder list must include all planned projects for this date',
    )

    const orderMap = new Map(projectIds.map((id, idx) => [id, (idx + 1) * 1024]))
    const nextEntries = currentEntries.map((entry) => {
      const sortOrder = orderMap.get(entry.projectId)
      return sortOrder !== undefined ? { ...entry, sortOrder } : entry
    })
    const nextState: MockState = {
      ...state,
      dailyPlans: { ...(state.dailyPlans ?? {}), [date]: nextEntries },
    }
    store.saveState(nextState)
    return buildDailyPlan(nextState, date)
  },

  carry_over_daily_plan: (store, state, args): CarryOverResultDto => {
    const today = mockToday(state)
    const fromDate = validateIsoDate(args.fromDate)
    const toDate = resolvePlanDate(args.toDate, today)
    ensureEditable(toDate, today)
    if (fromDate >= toDate) {
      mockFail('INVALID_DATE', 'Source date must be earlier than target date')
    }

    const fromEntries = planEntriesFor(state, fromDate)
    const toEntries = planEntriesFor(state, toDate)
    const toSet = new Set(toEntries.map((entry) => entry.projectId))

    const candidates: string[] = []
    for (const entry of fromEntries) {
      if (toSet.has(entry.projectId)) continue
      const project = state.projects.find((item) => item.id === entry.projectId && !projectIsTrashed(item, state))
      if (!project || project.status !== 'active') continue
      const progress = sortedDates(state.progress[project.id])
      if (progress.includes(fromDate)) continue
      candidates.push(entry.projectId)
    }

    let sortCursor = toEntries.length > 0 ? nextOrder(toEntries) - 1024 : 0
    const now = new Date().toISOString()
    const nextEntries = [...toEntries]
    for (const projectId of candidates) {
      sortCursor += 1024
      nextEntries.push({ projectId, sortOrder: sortCursor, createdAt: now })
    }

    const nextState: MockState = {
      ...state,
      dailyPlans: { ...(state.dailyPlans ?? {}), [toDate]: nextEntries },
    }
    store.saveState(nextState)
    return {
      carriedCount: candidates.length,
      plan: buildDailyPlan(nextState, toDate),
    }
  },
}
