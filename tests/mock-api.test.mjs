import assert from 'node:assert/strict'
import test from 'node:test'

let moduleId = 0
async function createMockApi(initial = {}) {
  let saved = JSON.stringify({ projects: [], progress: {}, reminders: [], trash: [], themeMode: 'system', ...initial })
  let failSave = false
  globalThis.localStorage = {
    getItem: () => saved,
    setItem: (_key, value) => {
      if (failSave) throw new Error('模拟存储失败')
      saved = value
    },
  }
  const load = async () => (await import(`../src/api.ts?mock-api-test=${moduleId++}`)).api
  return {
    api: await load(),
    load,
    state: () => JSON.parse(saved),
    failSave: (next = true) => { failSave = next },
  }
}

function shiftDate(iso, days) {
  const date = new Date(`${iso}T12:00:00`)
  date.setDate(date.getDate() + days)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

test('updateReminderCompletedDate updates completedDate via date param and preserves completedActionAt', async () => {
  const { api } = await createMockApi()
  const { today } = await api.getClockContext()
  const yesterday = shiftDate(today, -1)
  const tomorrow = shiftDate(today, 1)

  const created = await api.createReminder('写周报', today)
  const completed = await api.completeReminder(created.id, created.version)
  assert.equal(completed.status, 'completed')
  assert.equal(completed.completedDate, today)
  assert.ok(completed.completedActionAt)

  const updated = await api.updateReminderCompletedDate(completed.id, yesterday, completed.version)
  assert.equal(updated.completedDate, yesterday)
  assert.equal(updated.completedActionAt, completed.completedActionAt)
  assert.equal(updated.version, completed.version + 1)

  await assert.rejects(
    api.updateReminderCompletedDate(updated.id, tomorrow, updated.version),
    (error) => error.code === 'FUTURE_DATE_FORBIDDEN',
  )
})

test('setProjectProgress sorts historical dates ascending, validates state/future, and keeps version on no-op', async () => {
  const { api } = await createMockApi()
  const { today } = await api.getClockContext()
  const d1 = shiftDate(today, -5)
  const d2 = shiftDate(today, -3)
  const d3 = shiftDate(today, -1)
  const tomorrow = shiftDate(today, 1)

  const p = await api.createProject('长期目标')
  const p1 = await api.setProjectProgress(p.id, d3, true, p.version)
  const p2 = await api.setProjectProgress(p.id, d1, true, p1.version)
  const p3 = await api.setProjectProgress(p.id, d2, true, p2.version)
  assert.deepEqual(p3.recentProgressDates, [d1, d2, d3])

  const noop = await api.setProjectProgress(p.id, d2, true, p3.version)
  assert.equal(noop.version, p3.version)

  await assert.rejects(
    api.setProjectProgress(p.id, tomorrow, true, p3.version),
    (error) => error.code === 'FUTURE_DATE_FORBIDDEN',
  )

  const done = await api.completeProject(p.id, p3.version)
  await assert.rejects(
    api.setProjectProgress(p.id, today, true, done.version),
    (error) => error.code === 'INVALID_STATUS_TRANSITION',
  )
  // Terminal project can still remove existing historical progress.
  const removed = await api.setProjectProgress(p.id, d3, false, done.version)
  assert.deepEqual(removed.recentProgressDates, [d1, d2])
})

test('nested project trash batches isolate restore and clean up descendants on permanent delete', async () => {
  const { api } = await createMockApi()
  const parent = await api.createProject('父项目')
  const child = await api.createProject('子项目', parent.id)

  const childEntry = await api.trashProject(child.id)
  assert.equal(childEntry.affectedCountAtDelete, 1)

  const preview = await api.previewProjectTrash(parent.id)
  assert.equal(preview.activeNodeCount, 1)

  const parentEntry = await api.trashProject(parent.id)
  assert.equal(parentEntry.affectedCountAtDelete, 1)
  assert.equal(parentEntry.currentDescendantCount, 2)

  // Cannot restore child while parent is in trash.
  await assert.rejects(
    api.restoreTrashEntry(childEntry.id),
    (error) => error.code === 'PARENT_IN_TRASH',
  )

  // Restoring parent does not implicitly restore previously trashed child.
  const restored = await api.restoreTrashEntry(parentEntry.id)
  assert.equal(restored.restoredCount, 1)
  const activeTree = await api.getProjectTree()
  assert.deepEqual(activeTree.map((item) => item.id), [parent.id])
  const remainingTrash = await api.listTrash('project')
  assert.deepEqual(remainingTrash.map((item) => item.id), [childEntry.id])

  // Trash parent again and permanently delete: both parent and child + both trash entries must be removed.
  const parentEntry2 = await api.trashProject(parent.id)
  const deleted = await api.permanentlyDeleteTrashEntry(parentEntry2.id)
  assert.equal(deleted.deletedProjectCount, 2)
  assert.deepEqual(await api.listTrash('project'), [])
  assert.deepEqual(await api.getProjectTree(), [])
})

test('version conflict blocks stale undo and moveProject validates version and cycles', async () => {
  const { api } = await createMockApi()
  const root = await api.createProject('根')
  const child = await api.createProject('子', root.id)

  await assert.rejects(
    api.moveProject(root.id, child.id, root.version),
    (error) => error.code === 'INVALID_PARENT',
  )
  await assert.rejects(
    api.moveProject(root.id, root.id, root.version),
    (error) => error.code === 'INVALID_PARENT',
  )

  const completed = await api.completeProject(root.id, root.version)
  await api.renameProject(root.id, '已改名', completed.version)
  await assert.rejects(
    api.restoreProject(root.id, completed.version),
    (error) => error.code === 'VERSION_CONFLICT',
  )
})

test('daily week computes progressedSameDay, shortIds, overdue, and cross-day completion', async () => {
  const { api } = await createMockApi()
  const { today, weekStart } = await api.getClockContext()
  const a = await api.createProject('同名任务')
  const b = await api.createProject('同名任务')

  const aProgressed = await api.setProjectProgress(a.id, today, true, a.version)
  await api.completeProject(a.id, aProgressed.version)
  await api.setProjectProgress(b.id, today, true, b.version)

  const week = await api.getDailyWeek(weekStart)
  const todayCol = week.days.find((day) => day.date === today)
  assert.ok(todayCol)
  assert.equal(todayCol.completedProjects.length, 1)
  assert.equal(todayCol.completedProjects[0].progressedSameDay, true)
  assert.equal(todayCol.progressedProjects.length, 1)
  assert.ok(todayCol.completedProjects[0].shortId)
  assert.ok(todayCol.progressedProjects[0].shortId)
  assert.notEqual(todayCol.completedProjects[0].shortId, todayCol.progressedProjects[0].shortId)
})

test('daily range enforces 30-day limit, validates ordering, and always returns global overdue reminders', async () => {
  const { api: baseApi } = await createMockApi()
  const { today } = await baseApi.getClockContext()
  const pastOverdue = shiftDate(today, -20)
  const windowStart = shiftDate(today, -10)
  const windowEnd = shiftDate(today, -5)

  const { api } = await createMockApi({
    reminders: [{
      id: 'old-overdue',
      title: 'Overdue outside window',
      scheduledDate: pastOverdue,
      status: 'active',
      completedDate: null,
      completedActionAt: null,
      canceledDate: null,
      sortOrder: 1024,
      version: 0,
    }],
  })

  const p = await api.createProject('Range project')
  await api.setProjectProgress(p.id, windowStart, true, p.version)

  const range = await api.getDailyRange(windowStart, windowEnd)
  assert.equal(range.startDate, windowStart)
  assert.equal(range.endDate, windowEnd)
  assert.equal(range.days.length, 6)
  assert.equal(range.days[0].progressedProjects.length, 1)
  assert.deepEqual(range.overdueReminders.map((item) => item.reminder.id), ['old-overdue'])

  // 30 inclusive days succeeds
  const maxRange = await api.getDailyRange('2026-11-01', '2026-11-30')
  assert.equal(maxRange.days.length, 30)

  // 31 inclusive days fails with INVALID_DATE
  await assert.rejects(
    api.getDailyRange('2026-11-01', '2026-12-01'),
    (error) => error.code === 'INVALID_DATE',
  )

  // Reversed range fails with INVALID_DATE
  await assert.rejects(
    api.getDailyRange('2026-11-20', '2026-11-19'),
    (error) => error.code === 'INVALID_DATE',
  )
})

test('month calendar returns full Mon-Sun grid, project counts, planned, cross-day completed, and overdue reminders', async () => {
  const { api } = await createMockApi()
  const { today } = await api.getClockContext()
  const currentMonth = today.slice(0, 7)
  const tomorrow = shiftDate(today, 1)
  const pastDate = shiftDate(today, -40)

  const { api: seededApi } = await createMockApi({
    reminders: [{
      id: 'overdue-past',
      title: 'Old overdue reminder',
      scheduledDate: pastDate,
      status: 'active',
      completedDate: null,
      completedActionAt: null,
      canceledDate: null,
      sortOrder: 1024,
      version: 0,
    }],
  })

  const parent = await seededApi.createProject('Parent')
  const p1 = await seededApi.createProject('Completed and progressed', parent.id)
  const p1Prog = await seededApi.setProjectProgress(p1.id, today, true, p1.version)
  await seededApi.completeProject(p1.id, p1Prog.version)

  const dupDone = await seededApi.createProject('Duplicate work')
  await seededApi.completeProject(dupDone.id, dupDone.version)

  const dupProg = await seededApi.createProject('Duplicate work')
  await seededApi.setProjectProgress(dupProg.id, today, true, dupProg.version)

  const p2 = await seededApi.createProject('Progressed only')
  await seededApi.setProjectProgress(p2.id, today, true, p2.version)

  const rToday = await seededApi.createReminder('Due today', today)
  const rTomorrow = await seededApi.createReminder('Done early', tomorrow)
  await seededApi.completeReminder(rTomorrow.id, rTomorrow.version)

  const cal = await seededApi.getMonthCalendar(currentMonth)
  assert.equal(cal.month, currentMonth)
  assert.equal(cal.today, today)
  assert.equal(cal.days.length % 7, 0)
  assert.equal(new Date(`${cal.gridStart}T12:00:00`).getDay(), 1)
  assert.equal(new Date(`${cal.gridEnd}T12:00:00`).getDay(), 0)

  const todayCell = cal.days.find((day) => day.date === today)
  assert.ok(todayCell)
  assert.equal(todayCell.inCurrentMonth, true)
  assert.equal(todayCell.completedProjectCount, 2)
  assert.equal(todayCell.progressedProjectCount, 2)
  assert.deepEqual(
    todayCell.completedProjects.map((item) => item.title),
    ['Completed and progressed', 'Duplicate work'],
  )
  assert.deepEqual(todayCell.completedProjects[0].parentPath, ['Parent'])
  assert.equal(todayCell.completedProjects[0].progressedSameDay, true)
  assert.equal(todayCell.completedProjects[1].progressedSameDay, false)
  assert.deepEqual(
    todayCell.progressedProjects.map((item) => item.title),
    ['Duplicate work', 'Progressed only'],
  )
  assert.ok(todayCell.completedProjects[1].shortId)
  assert.ok(todayCell.progressedProjects[0].shortId)
  assert.notEqual(todayCell.completedProjects[1].shortId, todayCell.progressedProjects[0].shortId)
  assert.deepEqual(todayCell.plannedReminders.map((item) => item.reminder.id), [rToday.id])
  assert.deepEqual(todayCell.crossDayCompletedReminders.map((item) => item.reminder.id), [rTomorrow.id])
  assert.deepEqual(cal.overdueReminders.map((item) => item.reminder.id), ['overdue-past'])

  const dec = await api.getMonthCalendar('2026-12')
  assert.equal(dec.gridStart, '2026-11-30')
  assert.equal(dec.gridEnd, '2027-01-03')
  assert.equal(dec.days.length, 35)
  assert.equal(dec.days[0].inCurrentMonth, false)
  assert.equal(dec.days[1].inCurrentMonth, true)
  assert.equal(dec.days[34].inCurrentMonth, false)

  await assert.rejects(
    api.getMonthCalendar('2026-13'),
    (error) => error.code === 'INVALID_DATE',
  )
})

test('invalid trash category and theme mode return INVALID_INPUT', async () => {
  const { api } = await createMockApi()
  await assert.rejects(
    api.listTrash('unknown'),
    (error) => error.code === 'INVALID_INPUT',
  )
  await assert.rejects(
    api.setThemeMode('sepia'),
    (error) => error.code === 'INVALID_INPUT',
  )
})

test('default browser mock initializes with complete showcase demo dataset', async () => {
  let saved = null
  globalThis.localStorage = {
    getItem: () => saved,
    setItem: (_key, value) => { saved = value },
  }
  const { api } = await import(`../src/api.ts?mock-demo-test=${moduleId++}`)
  const { today, weekStart } = await api.getClockContext()

  const projects = await api.getProjectTree()
  assert.equal(projects.length, 26)
  assert.ok(projects.some((p) => !p.isExpanded))
  assert.ok(projects.some((p) => p.progressCount > 3))
  assert.ok(projects.some((p) => p.status === 'canceled'))

  const week = await api.getDailyWeek(weekStart)
  const todayCol = week.days.find((day) => day.date === today)
  assert.ok(todayCol)
  assert.ok(todayCol.completedProjects.some((item) => item.progressedSameDay === true))
  assert.ok(todayCol.completedProjects.some((item) => item.shortId === 'a4c1f'))
  assert.ok(todayCol.progressedProjects.some((item) => item.shortId === 'a4c1e'))
  assert.equal(todayCol.overdueReminders.length, 3)
  assert.equal(todayCol.crossDayCompletedReminders.length, 2)

  const month = await api.getMonthCalendar(today.slice(0, 7))
  assert.equal(month.overdueReminders.length, 3)
  assert.equal(month.overdueReminders[0].reminder.title, 'Renew annual SSL certificate')
  const monthToday = month.days.find((day) => day.date === today)
  assert.ok(monthToday)
  assert.equal(monthToday.completedProjects.length, monthToday.completedProjectCount)
  assert.equal(monthToday.progressedProjects.length, monthToday.progressedProjectCount)
  assert.ok(monthToday.completedProjects.some((item) => item.progressedSameDay === true))
  assert.ok(monthToday.completedProjects.some((item) => item.shortId === 'a4c1f'))
  assert.ok(monthToday.progressedProjects.some((item) => item.shortId === 'a4c1e'))

  const projectTrash = await api.listTrash('project')
  assert.equal(projectTrash.length, 4)
  const nestedParent = projectTrash.find((e) => e.titleSnapshot === 'Old Mobile Companion Idea')
  const nestedChild = projectTrash.find((e) => e.titleSnapshot === 'Push Notification Spike')
  assert.equal(nestedParent.affectedCountAtDelete, 2)
  assert.equal(nestedParent.currentDescendantCount, 3)
  await assert.rejects(
    api.restoreTrashEntry(nestedChild.id),
    (error) => error.code === 'PARENT_IN_TRASH',
  )
  const restored = await api.restoreTrashEntry(nestedParent.id)
  assert.equal(restored.restoredCount, 2)
  assert.ok((await api.listTrash('project')).some((e) => e.id === nestedChild.id))

  // Showcase demo dataset includes daily plans with yesterday carry-over candidates.
  const todayPlan = await api.getDailyPlan()
  assert.equal(todayPlan.items.length, 4)
  assert.equal(todayPlan.editable, true)
  assert.equal(todayPlan.carryOverCandidateCount, 2)
  assert.equal(todayPlan.overdueReminders.length, 3)
  assert.ok(todayPlan.unplannedProgressed.length > 0)
})

test('daily plan mock commands enforce date/status guards, reorder, carry-over, and trash visibility', async () => {
  const { api } = await createMockApi()
  const { today } = await api.getClockContext()
  const yesterday = shiftDate(today, -1)
  const tomorrow = shiftDate(today, 1)

  const p1 = await api.createProject('Alpha')
  const p2 = await api.createProject('Beta')
  const done = await api.createProject('Done')
  await api.completeProject(done.id, done.version)

  // Past date and terminal project rejected.
  await assert.rejects(
    api.addProjectsToPlan(yesterday, [p1.id]),
    (error) => error.code === 'SCHEDULE_IN_PAST',
  )
  await assert.rejects(
    api.addProjectsToPlan(today, [done.id]),
    (error) => error.code === 'INVALID_STATUS_TRANSITION',
  )

  // Add idempotently and reflect plannedToday in project tree.
  const added = await api.addProjectsToPlan(undefined, [p1.id, p2.id, p1.id])
  assert.deepEqual(added.items.map((i) => i.project.projectId), [p1.id, p2.id])
  const tree = await api.getProjectTree()
  assert.equal(tree.find((p) => p.id === p1.id).plannedToday, true)

  // Reorder requires exact membership.
  await assert.rejects(
    api.reorderDailyPlan(today, [p1.id]),
    (error) => error.code === 'REORDER_MEMBERSHIP_MISMATCH',
  )
  const reordered = await api.reorderDailyPlan(today, [p2.id, p1.id])
  assert.deepEqual(reordered.items.map((i) => i.project.projectId), [p2.id, p1.id])

  // Trashing hides from plan; restoring brings it back.
  const trashed = await api.trashProject(p2.id)
  assert.deepEqual((await api.getDailyPlan()).items.map((i) => i.project.projectId), [p1.id])
  await api.restoreTrashEntry(trashed.id)
  assert.equal((await api.getDailyPlan()).items.length, 2)

  // Carry over from today to tomorrow skips progressed projects.
  await api.setProjectProgress(p1.id, today, true, p1.version)
  const carried = await api.carryOverDailyPlan(today, tomorrow)
  assert.equal(carried.carriedCount, 1)
  assert.deepEqual(carried.plan.items.map((i) => i.project.projectId), [p2.id])

  // Project detail exposes sorted upcomingPlanDates and updates when future plan is removed.
  const nextWeek = shiftDate(today, 7)
  await api.addProjectsToPlan(nextWeek, [p2.id])
  const detailBefore = await api.getProjectDetail(p2.id)
  assert.deepEqual(detailBefore.upcomingPlanDates, [today, tomorrow, nextWeek])
  await api.removeProjectFromPlan(tomorrow, p2.id)
  const detailAfter = await api.getProjectDetail(p2.id)
  assert.deepEqual(detailAfter.upcomingPlanDates, [today, nextWeek])

  // Remove from today's plan updates plannedToday.
  await api.removeProjectFromPlan(today, p1.id)
  assert.equal((await api.getProjectTree()).find((p) => p.id === p1.id).plannedToday, false)
})

test('mock archiving protects subtrees, exempts unarchived projects, and preserves calendar history', async () => {
  const { api } = await createMockApi()
  const { today } = await api.getClockContext()
  const oldDate = shiftDate(today, -40)
  const recentDate = shiftDate(today, -10)

  const activeParent = await api.createProject('Active Parent')
  const oldChild = await api.createProject('Old Completed Child', activeParent.id)
  const oldChildDone = await api.completeProject(oldChild.id, oldChild.version)
  await api.updateProjectTerminalDate(oldChild.id, oldDate, oldChildDone.version)

  const protectedParent = await api.createProject('Protected Completed Parent')
  const ppDone = await api.completeProject(protectedParent.id, protectedParent.version)
  await api.updateProjectTerminalDate(protectedParent.id, oldDate, ppDone.version)
  const ppActiveChild = await api.createProject('Active Sub', protectedParent.id)

  const recentCompleted = await api.createProject('Recent Completed')
  const rcDone = await api.completeProject(recentCompleted.id, recentCompleted.version)
  await api.updateProjectTerminalDate(recentCompleted.id, recentDate, rcDone.version)

  const preview = await api.previewAutoArchiveCompleted(30)
  assert.equal(preview.eligibleProjectCount, 1)
  assert.equal(preview.eligibleRootCount, 0)
  assert.equal(preview.eligibleSubprojectCount, 1)
  assert.equal(preview.protectedParentCount, 1)

  const archived = await api.archiveExpiredCompletedProjects(30)
  assert.equal(archived.archivedProjectCount, 1)

  const tree = await api.getProjectTree()
  const oldChildAfter = tree.find((p) => p.id === oldChild.id)
  assert.ok(oldChildAfter.archivedAt)
  assert.equal(tree.find((p) => p.id === protectedParent.id).archivedAt, null)
  assert.equal(tree.find((p) => p.id === recentCompleted.id).archivedAt, null)

  // Calendar history still shows archived project's completion date.
  const oldMonth = await api.getMonthCalendar(oldDate.slice(0, 7))
  const oldDay = oldMonth.days.find((d) => d.date === oldDate)
  assert.ok(oldDay.completedProjects.some((item) => item.projectId === oldChild.id))

  // Creating a child under an archived project is rejected.
  await assert.rejects(
    api.createProject('Blocked Child', oldChild.id),
    (error) => error.code === 'INVALID_PARENT',
  )

  // Reordering visible siblings under activeParent succeeds (excludes archived oldChild).
  const activeSiblingA = await api.createProject('Visible A', activeParent.id)
  const activeSiblingB = await api.createProject('Visible B', activeParent.id)
  const reordered = await api.reorderProjectSiblings(activeParent.id, [activeSiblingB.id, activeSiblingA.id])
  assert.deepEqual(reordered.map((p) => p.id), [activeSiblingB.id, activeSiblingA.id])

  // Unarchiving exempts the project from subsequent bulk archive operations.
  const unarchived = await api.unarchiveProject(oldChild.id, oldChildAfter.version)
  assert.equal(unarchived.archivedAt, null)
  const previewAfterUnarchive = await api.previewAutoArchiveCompleted(30)
  assert.equal(previewAfterUnarchive.eligibleProjectCount, 0)

  // Manual archive rejects parent with active child, succeeds once child is completed.
  const ppCurrent = (await api.getProjectTree()).find((p) => p.id === protectedParent.id)
  await assert.rejects(
    api.archiveProject(protectedParent.id, ppCurrent.version),
    (error) => error.code === 'INVALID_STATUS_TRANSITION',
  )
  await api.completeProject(ppActiveChild.id, ppActiveChild.version)
  const manuallyArchived = await api.archiveProject(protectedParent.id, ppCurrent.version)
  assert.ok(manuallyArchived.archivedAt)
  assert.ok((await api.getProjectTree()).find((p) => p.id === ppActiveChild.id).archivedAt)
})

test('mock timezone setting updates clock context and today across views', async () => {
  const { api } = await createMockApi()
  await api.updateAppSettings({ timeZone: 'Pacific/Kiritimati' })
  const east = await api.getClockContext()
  assert.equal(east.timeZoneId, 'Pacific/Kiritimati')
  assert.equal(east.timeZoneOffset, 'UTC+14')
  assert.equal(east.configuredTimeZone, 'Pacific/Kiritimati')

  await api.updateAppSettings({ timeZone: 'Pacific/Niue' })
  const west = await api.getClockContext()
  assert.equal(west.timeZoneId, 'Pacific/Niue')
  assert.equal(west.timeZoneOffset, 'UTC-11')
  assert.ok(east.today > west.today)

  const plan = await api.getDailyPlan()
  assert.equal(plan.today, west.today)
  assert.equal(plan.date, west.today)
})

test('mock startup leaves eligible completed projects visible until an explicit archive command', async () => {
  const { api: clockApi } = await createMockApi()
  const { today } = await clockApi.getClockContext()
  const oldDate = shiftDate(today, -45)

  const { api } = await createMockApi({
    projects: [
      {
        id: 'old-done',
        parentId: null,
        title: 'Old Done',
        status: 'completed',
        completedDate: oldDate,
        canceledDate: null,
        archivedAt: null,
        sortOrder: 1024,
        version: 0,
        isExpanded: true,
        recentProgressDates: [],
        progressCount: 0,
        progressedToday: false,
        plannedToday: false,
      },
    ],
  })

  const tree = await api.getProjectTree()
  assert.equal(tree.length, 1)
  assert.equal(tree[0].archivedAt, null)
  assert.equal((await api.previewAutoArchiveCompleted(30)).eligibleProjectCount, 1)

  assert.equal((await api.archiveExpiredCompletedProjects(30)).archivedProjectCount, 1)
  assert.ok((await api.getProjectDetail('old-done')).archivedAt)
})

test('mock month calendar and daily range include future planned projects in sort order and exclude trashed ones', async () => {
  const { api } = await createMockApi()
  const { today } = await api.getClockContext()
  const futureDate = shiftDate(today, 3)

  const parent = await api.createProject('Roadmap')
  const childA = await api.createProject('Design Spec', parent.id)
  const childB = await api.createProject('Build Prototype', parent.id)

  await api.addProjectsToPlan(futureDate, [childB.id, childA.id])

  const month = await api.getMonthCalendar(futureDate.slice(0, 7))
  const futureMonthDay = month.days.find((day) => day.date === futureDate)
  assert.ok(futureMonthDay)
  assert.deepEqual(
    futureMonthDay.plannedProjects.map((item) => item.projectId),
    [childB.id, childA.id],
  )
  assert.deepEqual(futureMonthDay.plannedProjects[0].parentPath, ['Roadmap'])
  assert.equal(futureMonthDay.plannedProjects[0].shortId, null)

  const range = await api.getDailyRange(today, futureDate)
  const futureRangeDay = range.days.find((day) => day.date === futureDate)
  assert.ok(futureRangeDay)
  assert.deepEqual(
    futureRangeDay.plannedProjects.map((item) => item.projectId),
    [childB.id, childA.id],
  )

  // Trashing a planned project hides it from calendar plannedProjects.
  await api.trashProject(childB.id)
  const monthAfterTrash = await api.getMonthCalendar(futureDate.slice(0, 7))
  const dayAfterTrash = monthAfterTrash.days.find((day) => day.date === futureDate)
  assert.deepEqual(
    dayAfterTrash.plannedProjects.map((item) => item.projectId),
    [childA.id],
  )
})
