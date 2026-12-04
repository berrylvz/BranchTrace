import assert from 'node:assert/strict'
import test from 'node:test'
import {
  computeCellItemVisibility,
  computeMonthCellMetrics,
  computeOverdueStripLayout,
  describeDayPlans,
  getCellRemindersForDisplayMode,
  getMonthCellItems,
  getMonthWeekCount,
} from '../src/monthly-layout.ts'

test('getMonthWeekCount computes 4, 5, or 6 calendar rows accurately', () => {
  assert.equal(getMonthWeekCount(28), 4)
  assert.equal(getMonthWeekCount(35), 5)
  assert.equal(getMonthWeekCount(42), 6)
  assert.equal(getMonthWeekCount(0), 5)
})

test('computeMonthCellMetrics selects responsive density tiers and width flags', () => {
  const wideTall = computeMonthCellMetrics(198, 120)
  assert.equal(wideTall.density, 'comfortable')
  assert.equal(wideTall.showDateHint, true)

  const laptop = computeMonthCellMetrics(176, 92)
  assert.equal(laptop.density, 'cozy')
  assert.equal(laptop.showDateHint, true)

  const midWidth = computeMonthCellMetrics(150, 92)
  assert.equal(midWidth.density, 'cozy')
  assert.equal(midWidth.showDateHint, false)

  const minWindow = computeMonthCellMetrics(121, 70)
  assert.equal(minWindow.density, 'compact')
  assert.equal(minWindow.showDateHint, false)

  // Apple HIG macOS minimum pointer control floor (>= 20px) across all density tiers
  for (const metrics of [wideTall, laptop, minWindow]) {
    assert.ok(metrics.headerHeight >= 20, `expected headerHeight >= 20 for ${metrics.density}`)
    assert.ok(metrics.itemHeight >= 20, `expected itemHeight >= 20 for ${metrics.density}`)
    assert.ok(metrics.moreHeight >= 20, `expected moreHeight >= 20 for ${metrics.density}`)
  }
})

test('computeCellItemVisibility fits mixed items without overflow and reserves room for +n', () => {
  // 1440x920 with 6-row month and overdue bar (~115px cell height)
  const metrics = computeMonthCellMetrics(198, 115)
  assert.deepEqual(computeCellItemVisibility(0, 115, metrics), {
    visibleCount: 0,
    hiddenCount: 0,
    showMoreRow: false,
    showHeaderOverflow: false,
  })
  assert.deepEqual(computeCellItemVisibility(3, 115, metrics), {
    visibleCount: 3,
    hiddenCount: 0,
    showMoreRow: false,
    showHeaderOverflow: false,
  })
  assert.deepEqual(computeCellItemVisibility(5, 115, metrics), {
    visibleCount: 2,
    hiddenCount: 3,
    showMoreRow: true,
    showHeaderOverflow: false,
  })
})

test('computeCellItemVisibility adapts on compact, short, and ultra-short viewports', () => {
  // Compact cell (~76px cell height): innerHeight=66, avail=44 -> fits 2 items or 1 item + +n
  const metrics = computeMonthCellMetrics(121, 76)
  assert.deepEqual(computeCellItemVisibility(2, 76, metrics), {
    visibleCount: 2,
    hiddenCount: 0,
    showMoreRow: false,
    showHeaderOverflow: false,
  })
  assert.deepEqual(computeCellItemVisibility(4, 76, metrics), {
    visibleCount: 1,
    hiddenCount: 3,
    showMoreRow: true,
    showHeaderOverflow: false,
  })

  // Short cell (~58px): innerHeight=48, avail=26 -> fits 1 item alone, or 0 items + +5 row on overflow
  const shortMetrics = computeMonthCellMetrics(121, 58)
  assert.deepEqual(computeCellItemVisibility(1, 58, shortMetrics), {
    visibleCount: 1,
    hiddenCount: 0,
    showMoreRow: false,
    showHeaderOverflow: false,
  })
  assert.deepEqual(computeCellItemVisibility(5, 58, shortMetrics), {
    visibleCount: 0,
    hiddenCount: 5,
    showMoreRow: true,
    showHeaderOverflow: false,
  })

  // Ultra-short extreme viewport (~46px cell): innerHeight=36, avail=14 < 20 -> collapses into header badge
  const tinyMetrics = computeMonthCellMetrics(121, 46)
  assert.deepEqual(computeCellItemVisibility(3, 46, tinyMetrics), {
    visibleCount: 0,
    hiddenCount: 3,
    showMoreRow: false,
    showHeaderOverflow: true,
  })
})

test('computeOverdueStripLayout fits single-row overdue items and switches to +N more on overflow', () => {
  assert.deepEqual(computeOverdueStripLayout(0, 1190), { visibleCount: 0, hiddenCount: 0 })
  assert.deepEqual(computeOverdueStripLayout(3, 1190), { visibleCount: 3, hiddenCount: 0 })
  assert.deepEqual(computeOverdueStripLayout(5, 1190), { visibleCount: 5, hiddenCount: 0 })
  assert.deepEqual(computeOverdueStripLayout(6, 1190), { visibleCount: 4, hiddenCount: 2 })
  assert.deepEqual(computeOverdueStripLayout(3, 650), { visibleCount: 2, hiddenCount: 1 })
  assert.deepEqual(computeOverdueStripLayout(3, 180), { visibleCount: 0, hiddenCount: 3 })
})

test('getCellRemindersForDisplayMode filters Planned, Actual, and Both without duplicate reminder IDs', () => {
  const day = {
    plannedReminders: [
      {
        reminder: { id: 'r-active', title: 'Active', scheduledDate: '2026-11-24', status: 'active', completedDate: null, completedActionAt: null, canceledDate: null, sortOrder: 1024, version: 0 },
        displayType: 'planned',
        isPlannedAndCompletedSameDay: false,
      },
      {
        reminder: { id: 'r-same-done', title: 'Done same day', scheduledDate: '2026-11-24', status: 'completed', completedDate: '2026-11-24', completedActionAt: '2026-11-24T10:00:00Z', canceledDate: null, sortOrder: 2048, version: 1 },
        displayType: 'planned',
        isPlannedAndCompletedSameDay: true,
      },
      {
        reminder: { id: 'r-done-other', title: 'Done later', scheduledDate: '2026-11-24', status: 'completed', completedDate: '2026-11-26', completedActionAt: '2026-11-26T10:00:00Z', canceledDate: null, sortOrder: 3072, version: 1 },
        displayType: 'planned',
        isPlannedAndCompletedSameDay: false,
      },
    ],
    crossDayCompletedReminders: [
      {
        reminder: { id: 'r-cross', title: 'Planned earlier', scheduledDate: '2026-11-20', status: 'completed', completedDate: '2026-11-24', completedActionAt: '2026-11-24T09:00:00Z', canceledDate: null, sortOrder: 1024, version: 1 },
        displayType: 'completed',
        isPlannedAndCompletedSameDay: false,
      },
    ],
  }

  assert.deepEqual(
    getCellRemindersForDisplayMode(day, 'both').map((e) => e.item.reminder.id),
    ['r-active', 'r-same-done', 'r-done-other', 'r-cross'],
  )
  assert.deepEqual(
    getCellRemindersForDisplayMode(day, 'planned').map((e) => e.item.reminder.id),
    ['r-active', 'r-same-done', 'r-done-other'],
  )
  assert.deepEqual(
    getCellRemindersForDisplayMode(day, 'actual').map((e) => e.item.reminder.id),
    ['r-same-done', 'r-cross'],
  )
})

test('getMonthCellItems orders reminders, completed projects, then progressed projects from top to bottom', () => {
  const day = {
    plannedReminders: [
      {
        reminder: { id: 'r-1', title: 'Daily standup', scheduledDate: '2026-11-24', status: 'active', completedDate: null, completedActionAt: null, canceledDate: null, sortOrder: 1024, version: 0 },
        displayType: 'planned',
        isPlannedAndCompletedSameDay: false,
      },
    ],
    crossDayCompletedReminders: [
      {
        reminder: { id: 'r-2', title: 'Finished early', scheduledDate: '2026-11-26', status: 'completed', completedDate: '2026-11-24', completedActionAt: '2026-11-24T09:00:00Z', canceledDate: null, sortOrder: 1024, version: 1 },
        displayType: 'completed',
        isPlannedAndCompletedSameDay: false,
      },
    ],
    completedProjects: [
      { projectId: 'p-done', title: 'Ship v1.2', parentPath: ['Release'], shortId: null, status: 'completed', progressedSameDay: true },
    ],
    progressedProjects: [
      { projectId: 'p-prog-1', title: 'SQLite tuning', parentPath: [], shortId: null, status: 'active' },
      { projectId: 'p-prog-2', title: 'Write docs', parentPath: ['Release'], shortId: null, status: 'active' },
    ],
  }

  const both = getMonthCellItems(day, 'both')
  assert.deepEqual(
    both.map((entry) => [entry.kind, entry.kind === 'reminder' ? entry.item.reminder.id : entry.item.projectId]),
    [
      ['reminder', 'r-1'],
      ['reminder', 'r-2'],
      ['completed', 'p-done'],
      ['progressed', 'p-prog-1'],
      ['progressed', 'p-prog-2'],
    ],
  )
  assert.equal(new Set(both.map((entry) => entry.key)).size, both.length)

  const planned = getMonthCellItems(day, 'planned')
  assert.deepEqual(
    planned.map((entry) => [entry.kind, entry.kind === 'reminder' ? entry.item.reminder.id : entry.item.projectId]),
    [
      ['reminder', 'r-1'],
      ['completed', 'p-done'],
      ['progressed', 'p-prog-1'],
      ['progressed', 'p-prog-2'],
    ],
  )

  const actual = getMonthCellItems(day, 'actual')
  assert.deepEqual(
    actual.map((entry) => [entry.kind, entry.kind === 'reminder' ? entry.item.reminder.id : entry.item.projectId]),
    [
      ['reminder', 'r-2'],
      ['completed', 'p-done'],
      ['progressed', 'p-prog-1'],
      ['progressed', 'p-prog-2'],
    ],
  )
})

test('getMonthCellItems merges achieved plans, marks future plans as planned and past plans as missed, and honors showPlans toggle', () => {
  const baseDay = {
    plannedReminders: [
      {
        reminder: { id: 'r-1', title: 'Review', scheduledDate: '2026-11-24', status: 'active', completedDate: null, completedActionAt: null, canceledDate: null, sortOrder: 1024, version: 0 },
        displayType: 'planned',
        isPlannedAndCompletedSameDay: false,
      },
    ],
    crossDayCompletedReminders: [],
    completedProjects: [
      { projectId: 'p-done', title: 'Ship v1.2', parentPath: ['Release'], shortId: null, status: 'completed', progressedSameDay: true },
    ],
    progressedProjects: [
      { projectId: 'p-prog', title: 'SQLite tuning', parentPath: [], shortId: null, status: 'active' },
      { projectId: 'p-unplanned', title: 'Unplanned task', parentPath: [], shortId: null, status: 'active' },
    ],
    plannedProjects: [
      { projectId: 'p-pending', title: 'Draft RFC', parentPath: ['Docs'], shortId: null, status: 'active' },
      { projectId: 'p-prog', title: 'SQLite tuning', parentPath: [], shortId: null, status: 'active' },
      { projectId: 'p-done', title: 'Ship v1.2', parentPath: ['Release'], shortId: null, status: 'completed' },
    ],
  }

  // Future date: unachieved plan has state 'planned', achieved plans merge into completed/progressed.
  const futureItems = getMonthCellItems(
    { ...baseDay, date: '2026-11-28' },
    'both',
    { today: '2026-11-24', showPlans: true },
  )
  assert.deepEqual(
    futureItems.map((entry) => [
      entry.kind,
      entry.kind === 'reminder' ? entry.item.reminder.id : entry.item.projectId,
      entry.kind === 'plan' ? entry.state : entry.kind === 'completed' || entry.kind === 'progressed' ? entry.planned : null,
    ]),
    [
      ['reminder', 'r-1', null],
      ['plan', 'p-pending', 'planned'],
      ['completed', 'p-done', true],
      ['progressed', 'p-prog', true],
      ['progressed', 'p-unplanned', false],
    ],
  )

  // Past date: unachieved plan has state 'missed'.
  const pastItems = getMonthCellItems(
    { ...baseDay, date: '2026-11-20' },
    'both',
    { today: '2026-11-24', showPlans: true },
  )
  const planEntry = pastItems.find((entry) => entry.kind === 'plan')
  assert.ok(planEntry && planEntry.kind === 'plan')
  assert.equal(planEntry.state, 'missed')

  // Hidden plans: no plan rows, and planned marker is false on completed/progressed.
  const hiddenItems = getMonthCellItems(
    { ...baseDay, date: '2026-11-28' },
    'both',
    { today: '2026-11-24', showPlans: false },
  )
  assert.equal(hiddenItems.some((entry) => entry.kind === 'plan'), false)
  for (const entry of hiddenItems) {
    if (entry.kind === 'completed' || entry.kind === 'progressed') {
      assert.equal(entry.planned, false)
    }
  }
})

test('describeDayPlans returns planned, achieved, and missed statuses', () => {
  const day = {
    completedProjects: [
      { projectId: 'p-done', title: 'Done', parentPath: [], shortId: null, status: 'completed' },
    ],
    progressedProjects: [
      { projectId: 'p-prog', title: 'Progressed', parentPath: [], shortId: null, status: 'active' },
    ],
    plannedProjects: [
      { projectId: 'p-open', title: 'Open', parentPath: [], shortId: null, status: 'active' },
      { projectId: 'p-prog', title: 'Progressed', parentPath: [], shortId: null, status: 'active' },
      { projectId: 'p-done', title: 'Done', parentPath: [], shortId: null, status: 'completed' },
    ],
  }

  assert.deepEqual(
    describeDayPlans({ ...day, date: '2026-11-24' }, '2026-11-24').map((entry) => [entry.projectId, entry.state]),
    [
      ['p-open', 'planned'],
      ['p-prog', 'achieved'],
      ['p-done', 'achieved'],
    ],
  )

  assert.deepEqual(
    describeDayPlans({ ...day, date: '2026-11-20' }, '2026-11-24').map((entry) => [entry.projectId, entry.state]),
    [
      ['p-open', 'missed'],
      ['p-prog', 'achieved'],
      ['p-done', 'achieved'],
    ],
  )
})
