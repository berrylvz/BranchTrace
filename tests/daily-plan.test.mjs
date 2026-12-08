import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPlanPickerOptions,
  derivePlanItemState,
  summarizePlan,
} from '../src/daily-plan.ts'

const makePlanItem = (overrides = {}) => ({
  project: {
    projectId: 'p1',
    title: 'Project',
    parentPath: [],
    shortId: null,
    status: 'active',
    ...(overrides.project ?? {}),
  },
  projectVersion: 0,
  sortOrder: 1024,
  progressedOnDate: false,
  ...overrides,
})

test('derivePlanItemState classifies achieved, pending, missed, and closed states accurately', () => {
  const today = '2026-11-30'

  // Progress on the plan date counts regardless of the project's current status.
  assert.equal(derivePlanItemState(makePlanItem({ progressedOnDate: true }), today, today), 'achieved')
  assert.equal(derivePlanItemState(makePlanItem({ progressedOnDate: true, project: { status: 'canceled' } }), '2026-11-29', today), 'achieved')

  // Completion counts even when the plan date has no progress record.
  assert.equal(derivePlanItemState(makePlanItem({ project: { status: 'completed' } }), today, today), 'achieved')
  assert.equal(derivePlanItemState(makePlanItem({ project: { status: 'completed' } }), '2026-11-29', today), 'achieved')

  // Active without progress: pending on today/future, missed in the past.
  assert.equal(derivePlanItemState(makePlanItem(), today, today), 'pending')
  assert.equal(derivePlanItemState(makePlanItem(), '2026-12-01', today), 'pending')
  assert.equal(derivePlanItemState(makePlanItem(), '2026-11-29', today), 'missed')

  // Canceled without progress: closed.
  assert.equal(derivePlanItemState(makePlanItem({ project: { status: 'canceled' } }), '2026-11-29', today), 'closed')
})

test('summarizePlan computes counts and completion percentage', () => {
  const empty = summarizePlan({ date: '2026-11-30', today: '2026-11-30', items: [], unplannedProgressed: [] })
  assert.deepEqual(empty, {
    planned: 0,
    achieved: 0,
    pending: 0,
    missed: 0,
    closed: 0,
    unplanned: 0,
    rate: null,
  })

  const pastSummary = summarizePlan({
    date: '2026-11-29',
    today: '2026-11-30',
    items: [
      makePlanItem({ progressedOnDate: true }),
      makePlanItem({ project: { projectId: 'p2', status: 'active' }, progressedOnDate: false }),
      makePlanItem({ project: { projectId: 'p3', status: 'canceled' }, progressedOnDate: false }),
      makePlanItem({ project: { projectId: 'p4', status: 'completed' } }),
    ],
    unplannedProgressed: [{ projectId: 'p5', title: 'Side work', parentPath: [], shortId: null, status: 'active' }],
  })
  assert.deepEqual(pastSummary, {
    planned: 4,
    achieved: 2,
    pending: 0,
    missed: 1,
    closed: 1,
    unplanned: 1,
    rate: 50,
  })
})

test('buildPlanPickerOptions preserves tree order, disambiguates duplicate paths, and flags disabled items', () => {
  const projects = [
    { id: 'root-1', parentId: null, title: 'Platform', status: 'active', completedDate: null, canceledDate: null, sortOrder: 1024, version: 0, isExpanded: true, recentProgressDates: [], progressCount: 0, progressedToday: false, plannedToday: true },
    { id: 'aaaa-1', parentId: 'root-1', title: 'Checklist', status: 'active', completedDate: null, canceledDate: null, sortOrder: 1024, version: 0, isExpanded: true, recentProgressDates: [], progressCount: 0, progressedToday: true, plannedToday: false },
    { id: 'aaab-2', parentId: 'root-1', title: 'Checklist', status: 'completed', completedDate: '2026-11-29', canceledDate: null, sortOrder: 2048, version: 0, isExpanded: true, recentProgressDates: [], progressCount: 0, progressedToday: false, plannedToday: false },
    { id: 'root-2', parentId: null, title: 'Canceled Work', status: 'canceled', completedDate: null, canceledDate: '2026-11-28', sortOrder: 2048, version: 0, isExpanded: true, recentProgressDates: [], progressCount: 0, progressedToday: false, plannedToday: false },
  ]

  const all = buildPlanPickerOptions(projects, new Set(['root-1']))
  assert.deepEqual(all.map((o) => o.id), ['root-1', 'aaaa-1', 'aaab-2', 'root-2'])
  assert.equal(all[0].disabledReason, 'already-planned')
  assert.equal(all[1].disabledReason, null)
  assert.equal(all[1].shortId, 'aaaa')
  assert.equal(all[2].disabledReason, 'completed')
  assert.equal(all[2].shortId, 'aaab')
  assert.equal(all[3].disabledReason, 'canceled')

  const searched = buildPlanPickerOptions(projects, new Set(['root-1']), 'checklist')
  assert.deepEqual(searched.map((o) => o.id), ['root-1', 'aaaa-1', 'aaab-2'])
  assert.equal(searched[0].isAncestorContext, true)
  assert.equal(searched[1].isAncestorContext, false)
})
