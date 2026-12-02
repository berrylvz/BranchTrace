import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildActivityTimeline,
  buildProgressDatesMapFromWeeks,
  canArchiveProject,
  collectAncestorIds,
  computeDuplicateProjectShortIds,
  computeProjectFilterCounts,
  filterProjectTree,
  isProjectInactive,
} from '../src/project-filters.ts'

const makeProject = (overrides) => ({
  id: 'p1',
  parentId: null,
  title: 'Project',
  status: 'active',
  completedDate: null,
  canceledDate: null,
  archivedAt: null,
  sortOrder: 1024,
  version: 0,
  isExpanded: true,
  recentProgressDates: [],
  progressCount: 0,
  progressedToday: false,
  plannedToday: false,
  ...overrides,
})

test('filterProjectTree preserves ancestor chains and auto-expands without mutating persisted isExpanded', () => {
  const root = makeProject({ id: 'root', title: 'Platform', isExpanded: false })
  const mid = makeProject({ id: 'mid', parentId: 'root', title: 'Backend', isExpanded: false })
  const leaf = makeProject({ id: 'leaf', parentId: 'mid', title: 'SQLite Migration', progressedToday: true, recentProgressDates: ['2026-11-24'], progressCount: 1 })
  const other = makeProject({ id: 'other', title: 'Unrelated' })

  const result = filterProjectTree([root, mid, leaf, other], {
    query: 'sqlite',
    filter: 'all',
    today: '2026-11-24',
    inactiveDays: 14,
  })

  assert.equal(result.isFiltered, true)
  assert.equal(result.directMatchCount, 1)
  assert.deepEqual(result.filteredProjects.map((p) => p.id), ['root', 'mid', 'leaf'])
  assert.deepEqual([...result.ancestorIds].sort(), ['mid', 'root'])
  assert.deepEqual([...result.tempExpandedIds].sort(), ['mid', 'root'])
  assert.equal(root.isExpanded, false)
  assert.equal(mid.isExpanded, false)
  assert.deepEqual(collectAncestorIds([root, mid, leaf, other], 'leaf'), ['root', 'mid'])
})

test('isProjectInactive respects configurable thresholds and excludes completed or canceled projects', () => {
  const today = '2026-11-24'
  const fresh = makeProject({ id: 'fresh', recentProgressDates: ['2026-11-20'], progressCount: 1 })
  const tenDaysAgo = makeProject({ id: 'stale10', recentProgressDates: ['2026-11-14'], progressCount: 2 })
  const neverLogged = makeProject({ id: 'never', recentProgressDates: [], progressCount: 0 })
  const completed = makeProject({ id: 'done', status: 'completed', completedDate: '2026-10-01', recentProgressDates: ['2026-10-01'], progressCount: 1 })
  const canceled = makeProject({ id: 'canceled', status: 'canceled', canceledDate: '2026-10-01' })

  assert.equal(isProjectInactive(fresh, today, 7), false)
  assert.equal(isProjectInactive(tenDaysAgo, today, 7), true)
  assert.equal(isProjectInactive(tenDaysAgo, today, 14), false)
  assert.equal(isProjectInactive(neverLogged, today, 30), true)
  assert.equal(isProjectInactive(completed, today, 7), false)
  assert.equal(isProjectInactive(canceled, today, 7), false)

  const filtered = filterProjectTree([fresh, tenDaysAgo, neverLogged, completed, canceled], {
    query: '',
    filter: 'inactive',
    today,
    inactiveDays: 7,
  })
  assert.deepEqual(filtered.filteredProjects.map((p) => p.id), ['stale10', 'never'])
})

test('buildActivityTimeline merges week cache and recentProgressDates with binary cells and no future dates', () => {
  const project = makeProject({
    id: 'p-track',
    status: 'completed',
    completedDate: '2026-11-23',
    recentProgressDates: ['2026-11-22', '2026-11-23'],
    progressCount: 4,
    progressedToday: false,
  })

  const weeks = [{
    weekStart: '2026-11-16',
    today: '2026-11-24',
    days: [
      {
        date: '2026-11-18',
        completedProjects: [],
        progressedProjects: [{ projectId: 'p-track', title: 'Track', parentPath: [], shortId: null, status: 'completed' }],
        plannedReminders: [],
        overdueReminders: [],
        crossDayCompletedReminders: [],
      },
      {
        date: '2026-11-23',
        completedProjects: [{ projectId: 'p-track', title: 'Track', parentPath: [], shortId: null, status: 'completed', progressedSameDay: true }],
        progressedProjects: [],
        plannedReminders: [],
        overdueReminders: [],
        crossDayCompletedReminders: [],
      },
    ],
  }]

  const progressMap = buildProgressDatesMapFromWeeks(weeks)
  const cells = buildActivityTimeline(project, '2026-11-24', 7, progressMap)

  assert.equal(cells.length, 7)
  assert.equal(cells[0].date, '2026-11-18')
  assert.equal(cells[6].date, '2026-11-24')
  assert.equal(cells[6].isToday, true)
  assert.equal(cells.find((c) => c.date === '2026-11-18')?.hasProgress, true)
  assert.equal(cells.find((c) => c.date === '2026-11-22')?.hasProgress, true)
  assert.equal(cells.find((c) => c.date === '2026-11-23')?.hasProgress, true)
  assert.equal(cells.find((c) => c.date === '2026-11-23')?.isCompletedDay, true)
  assert.equal(cells.find((c) => c.date === '2026-11-19')?.hasProgress, false)
  assert.equal(cells.find((c) => c.date === '2026-11-17'), undefined)
})

test('filterProjectTree planned-today filter matches planned projects and preserves ancestors', () => {
  const root = makeProject({ id: 'root', title: 'Platform', plannedToday: false })
  const child = makeProject({ id: 'child', parentId: 'root', title: 'Daily Plan', plannedToday: true })
  const other = makeProject({ id: 'other', title: 'Other', plannedToday: false })

  const filtered = filterProjectTree([root, child, other], {
    query: '',
    filter: 'planned-today',
    today: '2026-11-30',
    inactiveDays: 14,
  })
  assert.equal(filtered.isFiltered, true)
  assert.equal(filtered.directMatchCount, 1)
  assert.deepEqual(filtered.filteredProjects.map((p) => p.id), ['root', 'child'])
  assert.ok(filtered.ancestorIds.has('root'))
})

test('filterProjectTree hides archived projects by default, reveals them under archived filter with ancestor context, and tracks archived search matches', () => {
  const root = makeProject({ id: 'root', title: 'Platform', status: 'active' })
  const archivedSub = makeProject({
    id: 'arch-sub',
    parentId: 'root',
    title: 'Legacy API Spec',
    status: 'completed',
    completedDate: '2026-10-01',
    archivedAt: '2026-11-30T00:00:00Z',
  })
  const activeSub = makeProject({ id: 'active-sub', parentId: 'root', title: 'Active API Work' })
  const archivedRoot = makeProject({
    id: 'arch-root',
    title: 'Old Launch',
    status: 'completed',
    completedDate: '2026-09-15',
    archivedAt: '2026-11-30T00:00:00Z',
  })
  const all = [root, archivedSub, activeSub, archivedRoot]

  // Default filter excludes archived nodes
  const def = filterProjectTree(all, { query: '', filter: 'all', today: '2026-11-30', inactiveDays: 14 })
  assert.equal(def.isFiltered, false)
  assert.equal(def.nonArchivedCount, 2)
  assert.equal(def.archivedCount, 2)
  assert.deepEqual(def.filteredProjects.map((p) => p.id), ['root', 'active-sub'])

  // Search under non-archived filter surfaces archivedMatchCount
  const search = filterProjectTree(all, { query: 'api', filter: 'all', today: '2026-11-30', inactiveDays: 14 })
  assert.equal(search.directMatchCount, 1)
  assert.equal(search.archivedMatchCount, 1)
  assert.deepEqual(search.filteredProjects.map((p) => p.id), ['root', 'active-sub'])

  // Archived filter shows archived projects + non-archived ancestor context
  const archivedView = filterProjectTree(all, { query: '', filter: 'archived', today: '2026-11-30', inactiveDays: 14 })
  assert.equal(archivedView.isFiltered, true)
  assert.equal(archivedView.directMatchCount, 2)
  assert.equal(archivedView.archivedMatchCount, 0)
  assert.deepEqual(archivedView.filteredProjects.map((p) => p.id), ['root', 'arch-sub', 'arch-root'])
  assert.ok(archivedView.ancestorIds.has('root'))
  assert.ok(archivedView.tempExpandedIds.has('root'))

  // canArchiveProject enforces strict subtree eligibility
  const doneParent = makeProject({ id: 'dp', status: 'completed', completedDate: '2026-10-01' })
  const activeChild = makeProject({ id: 'ac', parentId: 'dp', status: 'active' })
  const doneChild = makeProject({ id: 'dc', parentId: 'dp', status: 'completed', completedDate: '2026-10-05' })
  assert.equal(canArchiveProject(doneParent, [doneParent, activeChild]), false)
  assert.equal(canArchiveProject(doneParent, [doneParent, doneChild]), true)
  assert.equal(canArchiveProject(archivedRoot, [archivedRoot]), false)
})

test('computeProjectFilterCounts counts status, today, inactive, and archived groups accurately', () => {
  const today = '2026-11-30'
  const projects = [
    makeProject({ id: 'a1', status: 'active', plannedToday: true, progressedToday: true, recentProgressDates: [today], progressCount: 2 }),
    makeProject({ id: 'a2', status: 'active', plannedToday: true, progressedToday: false, recentProgressDates: ['2026-11-28'], progressCount: 1 }),
    makeProject({ id: 'a3', status: 'active', plannedToday: false, progressedToday: false, recentProgressDates: ['2026-11-01'], progressCount: 1 }),
    makeProject({ id: 'c1', status: 'completed', completedDate: '2026-11-29', progressedToday: true, recentProgressDates: [today], progressCount: 3 }),
    makeProject({ id: 'x1', status: 'canceled', canceledDate: '2026-11-20' }),
    makeProject({ id: 'ar1', status: 'completed', completedDate: '2026-10-01', archivedAt: '2026-11-30T00:00:00Z' }),
  ]

  const counts = computeProjectFilterCounts(projects, today, 14)
  assert.deepEqual(counts, {
    all: 5,
    active: 3,
    completed: 1,
    canceled: 1,
    'planned-today': 2,
    'logged-today': 2,
    'not-logged-today': 2,
    inactive: 1,
    archived: 1,
  })
})

test('computeDuplicateProjectShortIds disambiguates same-path projects with minimal unique prefixes', () => {
  const root = makeProject({ id: 'root-0001', title: 'BranchTrace v1.2 Release' })
  const dupA = makeProject({ id: 'a4c1e999', parentId: 'root-0001', title: 'Release Checklist' })
  const dupB = makeProject({ id: 'a4c1f111', parentId: 'root-0001', title: 'Release Checklist' })
  const unique = makeProject({ id: 'b9990000', parentId: 'root-0001', title: 'Other Task' })
  const differentParent = makeProject({ id: 'c8880000', parentId: null, title: 'Release Checklist' })
  const titleWithSeparator = makeProject({ id: 'd7770000', title: 'BranchTrace v1.2 Release / Release Checklist' })

  const map = computeDuplicateProjectShortIds([root, dupA, dupB, unique, differentParent, titleWithSeparator])
  assert.equal(map.get('a4c1e999'), 'a4c1e')
  assert.equal(map.get('a4c1f111'), 'a4c1f')
  assert.equal(map.has('b9990000'), false)
  assert.equal(map.has('c8880000'), false)
  assert.equal(map.has('d7770000'), false)
  assert.equal(map.has('root-0001'), false)
})
