import type { DailyPlanDto, DailyPlanItemDto, ISODate, ProjectDto, ProjectStatus } from './types'

export type PlanItemState = 'pending' | 'achieved' | 'missed' | 'closed'

export const DAILY_PLAN_FOCUS_LIMIT = 5

export interface DailyPlanSummary {
  planned: number
  achieved: number
  pending: number
  missed: number
  closed: number
  unplanned: number
  rate: number | null
}

export type PlanPickerDisabledReason = 'already-planned' | 'completed' | 'canceled' | null

export interface PlanPickerOption {
  id: string
  title: string
  label: string
  depth: number
  shortId: string | null
  status: ProjectStatus
  progressedToday: boolean
  disabledReason: PlanPickerDisabledReason
  isAncestorContext: boolean
}

export function isPlanItemLogged(item: Pick<DailyPlanItemDto, 'progressedOnDate' | 'project'>): boolean {
  return item.progressedOnDate || item.project.status === 'completed'
}

export function derivePlanItemState(
  item: Pick<DailyPlanItemDto, 'progressedOnDate' | 'project'>,
  date: ISODate,
  today: ISODate,
): PlanItemState {
  if (isPlanItemLogged(item)) return 'achieved'
  if (item.project.status !== 'active') return 'closed'
  if (date < today) return 'missed'
  return 'pending'
}

export function summarizePlan(
  plan: Pick<DailyPlanDto, 'date' | 'today' | 'items' | 'unplannedProgressed'>,
): DailyPlanSummary {
  let achieved = 0
  let pending = 0
  let missed = 0
  let closed = 0

  for (const item of plan.items) {
    const state = derivePlanItemState(item, plan.date, plan.today)
    if (state === 'achieved') achieved += 1
    else if (state === 'pending') pending += 1
    else if (state === 'missed') missed += 1
    else closed += 1
  }

  const planned = plan.items.length
  return {
    planned,
    achieved,
    pending,
    missed,
    closed,
    unplanned: plan.unplannedProgressed.length,
    rate: planned > 0 ? Math.round((achieved / planned) * 100) : null,
  }
}

function buildPath(project: ProjectDto, byId: Map<string, ProjectDto>): string[] {
  const path: string[] = []
  const visited = new Set<string>()
  let current: ProjectDto | undefined = project
  while (current && !visited.has(current.id)) {
    visited.add(current.id)
    path.unshift(current.title)
    current = current.parentId ? byId.get(current.parentId) : undefined
  }
  return path
}

function resolveShortId(id: string, matches: string[]): string | null {
  if (matches.length <= 1) return null
  let length = Math.min(4, id.length)
  while (length < id.length && matches.some((other) => other !== id && other.startsWith(id.slice(0, length)))) {
    length += 1
  }
  return id.slice(0, length)
}

export function buildPlanPickerOptions(
  projects: ProjectDto[],
  plannedIds: ReadonlySet<string>,
  query = '',
): PlanPickerOption[] {
  const byId = new Map(projects.map((project) => [project.id, project]))
  const grouped = new Map<string | null, ProjectDto[]>()
  for (const project of projects) {
    const key = project.parentId && byId.has(project.parentId) ? project.parentId : null
    const siblings = grouped.get(key)
    if (siblings) siblings.push(project)
    else grouped.set(key, [project])
  }
  for (const siblings of grouped.values()) {
    siblings.sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
  }

  const ordered: { project: ProjectDto; depth: number; fullLabel: string }[] = []
  const visited = new Set<string>()
  const stack: { project: ProjectDto; depth: number }[] = []
  const pushChildren = (parentId: string | null, depth: number) => {
    const siblings = grouped.get(parentId) ?? []
    for (let index = siblings.length - 1; index >= 0; index -= 1) {
      stack.push({ project: siblings[index], depth })
    }
  }
  pushChildren(null, 0)
  while (stack.length) {
    const entry = stack.pop()!
    if (visited.has(entry.project.id)) continue
    visited.add(entry.project.id)
    ordered.push({
      project: entry.project,
      depth: entry.depth,
      fullLabel: buildPath(entry.project, byId).join(' / '),
    })
    pushChildren(entry.project.id, entry.depth + 1)
  }
  for (const project of projects) {
    if (visited.has(project.id)) continue
    visited.add(project.id)
    ordered.push({
      project,
      depth: 0,
      fullLabel: buildPath(project, byId).join(' / '),
    })
  }

  const matchingPaths = new Map<string, string[]>()
  for (const item of ordered) {
    const list = matchingPaths.get(item.fullLabel)
    if (list) list.push(item.project.id)
    else matchingPaths.set(item.fullLabel, [item.project.id])
  }

  const normalizedQuery = query.trim().toLowerCase()
  const matchedIds = new Set<string>()
  const visibleIds = new Set<string>()

  if (normalizedQuery) {
    for (const item of ordered) {
      if (item.project.title.toLowerCase().includes(normalizedQuery)) {
        matchedIds.add(item.project.id)
        visibleIds.add(item.project.id)
      }
    }
    for (const id of matchedIds) {
      let parentId = byId.get(id)?.parentId ?? null
      const seen = new Set<string>([id])
      while (parentId && !seen.has(parentId)) {
        seen.add(parentId)
        const parent = byId.get(parentId)
        if (!parent) break
        visibleIds.add(parent.id)
        parentId = parent.parentId
      }
    }
  }

  const options: PlanPickerOption[] = []
  for (const item of ordered) {
    if (normalizedQuery && !visibleIds.has(item.project.id)) continue
    const shortId = resolveShortId(item.project.id, matchingPaths.get(item.fullLabel) ?? [])
    const disabledReason: PlanPickerDisabledReason = plannedIds.has(item.project.id)
      ? 'already-planned'
      : item.project.status === 'completed'
        ? 'completed'
        : item.project.status === 'canceled'
          ? 'canceled'
          : null
    options.push({
      id: item.project.id,
      title: item.project.title,
      label: shortId ? `${item.fullLabel} · ${shortId}` : item.fullLabel,
      depth: item.depth,
      shortId,
      status: item.project.status,
      progressedToday: item.project.progressedToday,
      disabledReason,
      isAncestorContext: Boolean(normalizedQuery && !matchedIds.has(item.project.id)),
    })
  }
  return options
}
