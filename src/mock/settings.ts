import { DEFAULT_APP_SETTINGS, sanitizeAppSettings } from '../preferences.ts'
import { isValidTimeZoneSetting, todayInTimeZone } from '../timezones.ts'
import type {
  AppSettings,
  AppSettingsPatch,
  BackupPlanEntryRecord,
  BackupProgressRecord,
  BackupProjectRecord,
  BackupReminderRecord,
  BackupSnapshotDto,
  BackupTrashEntryRecord,
  ImportBackupResultDto,
  ProjectDto,
  ReminderDto,
  StorageInfoDto,
  ThemeMode,
  TrashEntryDto,
} from '../types'
import {
  mockFail,
  projectIsTrashed,
  projectSubtree,
  reminderIsTrashed,
  resolveMockSettings,
  sortedDates,
  validateIsoDate,
  validateTitle,
} from './store.ts'
import type { MockCommandHandler, MockState } from './store.ts'

const VALID_THEME_MODES = new Set(['light', 'dark', 'system'])
const VALID_ACCENTS = new Set(['forest', 'ocean', 'indigo', 'amber', 'plum'])
const VALID_DENSITIES = new Set(['comfortable', 'compact'])
const VALID_FONT_SCALES = new Set(['sm', 'md', 'lg'])
const VALID_MOTIONS = new Set(['system', 'on', 'off'])
const VALID_STARTUP_VIEWS = new Set(['project', 'today', 'calendar-month', 'calendar-range', 'last'])
const VALID_PROJECT_FILTERS = new Set(['all', 'active', 'not-logged-today'])
const VALID_INACTIVE_DAYS = new Set([7, 14, 30])
const VALID_TIMELINE_DAYS = new Set([7, 14, 21])
const VALID_WEEK_STARTS = new Set(['monday', 'sunday'])
const VALID_DATE_FORMATS = new Set(['en-short', 'iso', 'slash'])
const VALID_MONTH_MODES = new Set(['both', 'planned', 'actual'])
const VALID_RANGE_PRESETS = new Set(['last-7', 'this-week', 'last-14', 'last-30'])
const VALID_RANGE_BREAKDOWNS = new Set(['projects', 'days'])
const VALID_UNDO_DURATIONS = new Set([3500, 5000, 8000])
const VALID_TRASH_CLEAN_DAYS = new Set([0, 30, 90])
const VALID_COMPLETED_ARCHIVE_DAYS = new Set([0, 30, 90])

function applyValidatedPatch(current: AppSettings, patch: AppSettingsPatch): AppSettings {
  const next: AppSettings = { ...current }
  if (patch.themeMode !== undefined) {
    if (!VALID_THEME_MODES.has(patch.themeMode)) mockFail('INVALID_INPUT', 'Invalid theme mode')
    next.themeMode = patch.themeMode
  }
  if (patch.accentColor !== undefined) {
    if (!VALID_ACCENTS.has(patch.accentColor)) mockFail('INVALID_INPUT', 'Invalid accent color')
    next.accentColor = patch.accentColor
  }
  if (patch.displayDensity !== undefined) {
    if (!VALID_DENSITIES.has(patch.displayDensity)) mockFail('INVALID_INPUT', 'Invalid display density')
    next.displayDensity = patch.displayDensity
  }
  if (patch.fontScale !== undefined) {
    if (!VALID_FONT_SCALES.has(patch.fontScale)) mockFail('INVALID_INPUT', 'Invalid font scale')
    next.fontScale = patch.fontScale
  }
  if (patch.reducedMotion !== undefined) {
    if (!VALID_MOTIONS.has(patch.reducedMotion)) mockFail('INVALID_INPUT', 'Invalid reduced motion preference')
    next.reducedMotion = patch.reducedMotion
  }
  if (patch.defaultStartupView !== undefined) {
    if (!VALID_STARTUP_VIEWS.has(patch.defaultStartupView)) mockFail('INVALID_INPUT', 'Invalid default startup view')
    next.defaultStartupView = patch.defaultStartupView
  }
  if (patch.defaultProjectFilter !== undefined) {
    if (!VALID_PROJECT_FILTERS.has(patch.defaultProjectFilter)) mockFail('INVALID_INPUT', 'Invalid default project filter')
    next.defaultProjectFilter = patch.defaultProjectFilter
  }
  if (patch.inactiveThresholdDays !== undefined) {
    if (!VALID_INACTIVE_DAYS.has(Number(patch.inactiveThresholdDays))) mockFail('INVALID_INPUT', 'Inactivity threshold must be 7, 14, or 30 days')
    next.inactiveThresholdDays = Number(patch.inactiveThresholdDays) as AppSettings['inactiveThresholdDays']
  }
  if (patch.activityTimelineDays !== undefined) {
    if (!VALID_TIMELINE_DAYS.has(Number(patch.activityTimelineDays))) mockFail('INVALID_INPUT', 'Activity timeline window must be 7, 14, or 21 days')
    next.activityTimelineDays = Number(patch.activityTimelineDays) as AppSettings['activityTimelineDays']
  }
  if (patch.weekStartDay !== undefined) {
    if (!VALID_WEEK_STARTS.has(patch.weekStartDay)) mockFail('INVALID_INPUT', 'Invalid week start day')
    next.weekStartDay = patch.weekStartDay
  }
  if (patch.dateFormat !== undefined) {
    if (!VALID_DATE_FORMATS.has(patch.dateFormat)) mockFail('INVALID_INPUT', 'Invalid date format')
    next.dateFormat = patch.dateFormat
  }
  if (patch.timeZone !== undefined) {
    if (!isValidTimeZoneSetting(patch.timeZone)) mockFail('INVALID_INPUT', `Invalid IANA time zone: ${String(patch.timeZone)}`)
    next.timeZone = patch.timeZone.trim()
  }
  if (patch.defaultMonthDisplayMode !== undefined) {
    if (!VALID_MONTH_MODES.has(patch.defaultMonthDisplayMode)) mockFail('INVALID_INPUT', 'Invalid calendar display mode')
    next.defaultMonthDisplayMode = patch.defaultMonthDisplayMode
  }
  if (patch.defaultRangePreset !== undefined) {
    if (!VALID_RANGE_PRESETS.has(patch.defaultRangePreset)) mockFail('INVALID_INPUT', 'Invalid range preset')
    next.defaultRangePreset = patch.defaultRangePreset
  }
  if (patch.defaultRangeBreakdown !== undefined) {
    if (!VALID_RANGE_BREAKDOWNS.has(patch.defaultRangeBreakdown)) mockFail('INVALID_INPUT', 'Invalid range breakdown mode')
    next.defaultRangeBreakdown = patch.defaultRangeBreakdown
  }
  if (patch.rangeHideEmptyDays !== undefined) {
    next.rangeHideEmptyDays = Boolean(patch.rangeHideEmptyDays)
  }
  if (patch.overdueBannerDefaultExpanded !== undefined) {
    next.overdueBannerDefaultExpanded = Boolean(patch.overdueBannerDefaultExpanded)
  }
  if (patch.singleKeyShortcuts !== undefined) {
    next.singleKeyShortcuts = Boolean(patch.singleKeyShortcuts)
  }
  if (patch.undoToastDurationMs !== undefined) {
    if (!VALID_UNDO_DURATIONS.has(Number(patch.undoToastDurationMs))) mockFail('INVALID_INPUT', 'Undo notification duration must be 3500, 5000, or 8000 ms')
    next.undoToastDurationMs = Number(patch.undoToastDurationMs) as AppSettings['undoToastDurationMs']
  }
  if (patch.autoCheckUpdates !== undefined) {
    next.autoCheckUpdates = Boolean(patch.autoCheckUpdates)
  }
  if (patch.trashAutoCleanDays !== undefined) {
    if (!VALID_TRASH_CLEAN_DAYS.has(Number(patch.trashAutoCleanDays))) mockFail('INVALID_INPUT', 'Trash auto-clean retention must be 0 (never), 30, or 90 days')
    next.trashAutoCleanDays = Number(patch.trashAutoCleanDays) as AppSettings['trashAutoCleanDays']
  }
  if (patch.completedProjectAutoArchiveDays !== undefined) {
    if (!VALID_COMPLETED_ARCHIVE_DAYS.has(Number(patch.completedProjectAutoArchiveDays))) {
      mockFail('INVALID_INPUT', 'Completed project auto-archive retention must be 0 (never), 30, or 90 days')
    }
    next.completedProjectAutoArchiveDays = Number(patch.completedProjectAutoArchiveDays) as AppSettings['completedProjectAutoArchiveDays']
  }
  return next
}

function buildMockStorageInfo(state: MockState): StorageInfoDto {
  const visibleProjects = state.projects.filter((p) => !projectIsTrashed(p, state))
  const visibleProjectIds = new Set(visibleProjects.map((p) => p.id))
  const visibleReminders = state.reminders.filter((r) => !reminderIsTrashed(r.id, state))
  let progressRecordCount = 0
  for (const [projectId, dates] of Object.entries(state.progress)) {
    if (visibleProjectIds.has(projectId)) progressRecordCount += sortedDates(dates).length
  }
  let planEntryCount = 0
  for (const entries of Object.values(state.dailyPlans ?? {})) {
    for (const entry of entries) {
      if (visibleProjectIds.has(entry.projectId)) planEntryCount += 1
    }
  }
  const serializedSize = new TextEncoder().encode(JSON.stringify(state)).length
  return {
    dbPath: 'Browser localStorage (web preview)',
    backupsDir: 'Browser Downloads',
    dbSizeBytes: serializedSize,
    projectCount: visibleProjects.length,
    activeProjectCount: visibleProjects.filter((p) => p.status === 'active').length,
    archivedProjectCount: visibleProjects.filter((p) => Boolean(p.archivedAt)).length,
    progressRecordCount,
    reminderCount: visibleReminders.length,
    planEntryCount,
    trashCount: state.trash.length,
    schemaVersion: 3,
  }
}

function buildMockBackupSnapshot(state: MockState): BackupSnapshotDto {
  const now = new Date().toISOString()
  const trashByProject = new Map<string, TrashEntryDto>()
  const trashByReminder = new Map<string, TrashEntryDto>()
  for (const entry of state.trash) {
    if (entry.kind === 'project') {
      const members = state.trashBatches?.[entry.id] ?? projectSubtree(entry.rootEntityId, state).map((p) => p.id)
      for (const projectId of members) trashByProject.set(projectId, entry)
    } else {
      trashByReminder.set(entry.rootEntityId, entry)
    }
  }

  const exemptSet = new Set(state.archiveExemptIds ?? [])
  const projects: BackupProjectRecord[] = state.projects.map((p) => {
    const entry = trashByProject.get(p.id)
    return {
      id: p.id,
      parentId: p.parentId,
      title: p.title,
      status: p.status,
      completedDate: p.completedDate,
      canceledDate: p.canceledDate,
      archivedAt: p.archivedAt ?? null,
      archiveExempt: exemptSet.has(p.id),
      sortOrder: p.sortOrder,
      version: p.version,
      isExpanded: p.isExpanded,
      createdAt: now,
      updatedAt: now,
      deletedAt: entry ? entry.deletedAt : null,
      trashEntryId: entry ? entry.id : null,
    }
  })

  const progressRecords: BackupProgressRecord[] = []
  for (const [projectId, dates] of Object.entries(state.progress)) {
    for (const progressDate of sortedDates(dates)) {
      progressRecords.push({ projectId, progressDate, createdAt: now })
    }
  }

  const reminders: BackupReminderRecord[] = state.reminders.map((r) => {
    const entry = trashByReminder.get(r.id)
    return {
      id: r.id,
      title: r.title,
      scheduledDate: r.scheduledDate,
      status: r.status,
      completedDate: r.completedDate,
      completedActionAt: r.completedActionAt,
      canceledDate: r.canceledDate,
      sortOrder: r.sortOrder,
      version: r.version,
      createdAt: now,
      updatedAt: now,
      deletedAt: entry ? entry.deletedAt : null,
      trashEntryId: entry ? entry.id : null,
    }
  })

  const trashEntries: BackupTrashEntryRecord[] = state.trash.map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    rootEntityId: entry.rootEntityId,
    titleSnapshot: entry.titleSnapshot,
    affectedCount: entry.affectedCountAtDelete,
    deletedAt: entry.deletedAt,
  }))

  const dailyPlanEntries: BackupPlanEntryRecord[] = []
  for (const [planDate, entries] of Object.entries(state.dailyPlans ?? {})) {
    for (const entry of entries) {
      dailyPlanEntries.push({
        projectId: entry.projectId,
        planDate,
        sortOrder: entry.sortOrder,
        createdAt: entry.createdAt || now,
      })
    }
  }
  dailyPlanEntries.sort((a, b) => (
    a.planDate.localeCompare(b.planDate)
    || a.sortOrder - b.sortOrder
    || a.projectId.localeCompare(b.projectId)
  ))

  return {
    format: 'branchtrace-backup',
    schemaVersion: 3,
    exportedAt: now,
    appVersion: 'web-preview',
    projects,
    progressRecords,
    reminders,
    dailyPlanEntries,
    trashEntries,
    settings: resolveMockSettings(state),
  }
}

function importMockBackup(snapshot: BackupSnapshotDto): { nextState: MockState; result: ImportBackupResultDto } {
  if (!snapshot || typeof snapshot !== 'object') {
    mockFail('INVALID_INPUT', 'Invalid backup payload')
  }
  if (snapshot.format !== 'branchtrace-backup') {
    mockFail('INVALID_INPUT', `Unsupported backup format: ${String(snapshot.format)}`)
  }
  if (snapshot.schemaVersion !== 1 && snapshot.schemaVersion !== 2 && snapshot.schemaVersion !== 3) {
    mockFail('INVALID_INPUT', `Unsupported backup schema version: ${String(snapshot.schemaVersion)}`)
  }

  const projectsRaw = Array.isArray(snapshot.projects) ? snapshot.projects : mockFail('INVALID_INPUT', 'Backup is missing projects array')
  const progressRaw = Array.isArray(snapshot.progressRecords) ? snapshot.progressRecords : mockFail('INVALID_INPUT', 'Backup is missing progressRecords array')
  const remindersRaw = Array.isArray(snapshot.reminders) ? snapshot.reminders : mockFail('INVALID_INPUT', 'Backup is missing reminders array')
  const planEntriesRaw = snapshot.dailyPlanEntries === undefined
    ? []
    : Array.isArray(snapshot.dailyPlanEntries)
      ? snapshot.dailyPlanEntries
      : mockFail('INVALID_INPUT', 'Backup has invalid dailyPlanEntries array')
  const trashRaw = Array.isArray(snapshot.trashEntries) ? snapshot.trashEntries : mockFail('INVALID_INPUT', 'Backup is missing trashEntries array')

  const projectIds = new Set<string>()
  const rawProjectById = new Map<string, BackupProjectRecord>()
  for (const p of projectsRaw) {
    if (!p.id || projectIds.has(p.id)) mockFail('INVALID_INPUT', 'Invalid or duplicate project id in backup')
    validateTitle(p.title)
    if (p.completedDate) validateIsoDate(p.completedDate)
    if (p.canceledDate) validateIsoDate(p.canceledDate)
    if (p.archivedAt !== undefined && p.archivedAt !== null) {
      if (!String(p.archivedAt).trim()) mockFail('INVALID_INPUT', `Backup contains an empty project archivedAt on ${p.id}`)
      if (p.status !== 'completed') mockFail('INVALID_INPUT', `Only completed project ${p.id} can have archivedAt`)
    }
    projectIds.add(p.id)
    rawProjectById.set(p.id, p)
  }
  for (const p of projectsRaw) {
    if (p.parentId) {
      if (p.parentId === p.id || !projectIds.has(p.parentId)) {
        mockFail('INVALID_PARENT', `Project ${p.id} references invalid parent`)
      }
      const parent = rawProjectById.get(p.parentId)
      if (!p.deletedAt && !p.archivedAt && parent && !parent.deletedAt && parent.archivedAt) {
        mockFail('INVALID_INPUT', `Unarchived project ${p.id} cannot have archived parent ${p.parentId}`)
      }
    }
  }

  const progressMap: Record<string, string[]> = {}
  for (const record of progressRaw) {
    if (!projectIds.has(record.projectId)) mockFail('INVALID_INPUT', `Progress record references missing project ${record.projectId}`)
    const date = validateIsoDate(record.progressDate)
    const bucket = progressMap[record.projectId]
    if (bucket) bucket.push(date)
    else progressMap[record.projectId] = [date]
  }
  for (const key of Object.keys(progressMap)) {
    progressMap[key] = sortedDates(progressMap[key])
  }

  const dailyPlans: NonNullable<MockState['dailyPlans']> = {}
  const planKeys = new Set<string>()
  for (const entry of planEntriesRaw) {
    if (!projectIds.has(entry.projectId)) {
      mockFail('INVALID_INPUT', `Daily plan entry references missing project ${entry.projectId}`)
    }
    const planDate = validateIsoDate(entry.planDate)
    if (entry.sortOrder < 0) {
      mockFail('INVALID_INPUT', `Invalid sortOrder on daily plan entry for ${entry.projectId} on ${planDate}`)
    }
    const key = `${entry.projectId}:${planDate}`
    if (planKeys.has(key)) {
      mockFail('INVALID_INPUT', `Duplicate daily plan entry for ${entry.projectId} on ${planDate}`)
    }
    planKeys.add(key)
    const bucket = dailyPlans[planDate]
    const record = { projectId: entry.projectId, sortOrder: entry.sortOrder, createdAt: entry.createdAt || new Date().toISOString() }
    if (bucket) bucket.push(record)
    else dailyPlans[planDate] = [record]
  }

  const settings = sanitizeAppSettings(snapshot.settings)
  const today = todayInTimeZone(settings.timeZone)
  const todayPlannedIds = new Set((dailyPlans[today] ?? []).map((entry) => entry.projectId))
  const archiveExemptIds: string[] = []
  const projects: ProjectDto[] = projectsRaw.map((p) => {
    const dates = progressMap[p.id] ?? []
    if (p.archiveExempt) archiveExemptIds.push(p.id)
    return {
      id: p.id,
      parentId: p.parentId,
      title: p.title.trim(),
      status: p.status,
      completedDate: p.completedDate,
      canceledDate: p.canceledDate,
      archivedAt: p.archivedAt ?? null,
      sortOrder: p.sortOrder,
      version: p.version,
      isExpanded: p.isExpanded,
      recentProgressDates: dates.slice(-3),
      progressCount: dates.length,
      progressedToday: dates.includes(today),
      plannedToday: todayPlannedIds.has(p.id),
    }
  })

  const reminders: ReminderDto[] = remindersRaw.map((r) => {
    validateTitle(r.title)
    validateIsoDate(r.scheduledDate)
    if (r.completedDate) validateIsoDate(r.completedDate)
    if (r.canceledDate) validateIsoDate(r.canceledDate)
    return {
      id: r.id,
      title: r.title.trim(),
      scheduledDate: r.scheduledDate,
      status: r.status,
      completedDate: r.completedDate,
      completedActionAt: r.completedActionAt,
      canceledDate: r.canceledDate,
      sortOrder: r.sortOrder,
      version: r.version,
    }
  })

  const trashBatches: Record<string, string[]> = {}
  for (const p of projectsRaw) {
    if (p.trashEntryId) {
      const batch = trashBatches[p.trashEntryId]
      if (batch) batch.push(p.id)
      else trashBatches[p.trashEntryId] = [p.id]
    }
  }

  const trash: TrashEntryDto[] = trashRaw.map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    rootEntityId: entry.rootEntityId,
    titleSnapshot: entry.titleSnapshot,
    deletedAt: entry.deletedAt,
    affectedCountAtDelete: entry.affectedCount,
    currentDescendantCount: entry.kind === 'project' ? (trashBatches[entry.id]?.length ?? 1) : null,
  }))

  const nextState: MockState = {
    projects,
    progress: progressMap,
    dailyPlans,
    reminders,
    trash,
    ...(Object.keys(trashBatches).length > 0 ? { trashBatches } : {}),
    ...(archiveExemptIds.length > 0 ? { archiveExemptIds } : {}),
    themeMode: settings.themeMode,
    settings,
  }

  return {
    nextState,
    result: {
      projectCount: projects.length,
      progressRecordCount: progressRaw.length,
      reminderCount: reminders.length,
      planEntryCount: planEntriesRaw.length,
      trashEntryCount: trash.length,
      safetyBackupPath: null,
    },
  }
}

export const settingsHandlers: Record<string, MockCommandHandler> = {
  get_app_settings: (_store, state) => resolveMockSettings(state),

  set_theme_mode: (store, state, args) => {
    const mode = String(args.mode)
    if (!VALID_THEME_MODES.has(mode)) {
      mockFail('INVALID_INPUT', 'Invalid theme mode')
    }
    const nextSettings: AppSettings = { ...resolveMockSettings(state), themeMode: mode as ThemeMode }
    const nextState: MockState = { ...state, themeMode: nextSettings.themeMode, settings: nextSettings }
    store.saveState(nextState)
    return nextSettings
  },

  update_app_settings: (store, state, args) => {
    const patch = (args.patch ?? {}) as AppSettingsPatch
    const nextSettings = applyValidatedPatch(resolveMockSettings(state), patch)
    const nextState: MockState = { ...state, themeMode: nextSettings.themeMode, settings: nextSettings }
    store.saveState(nextState)
    return nextSettings
  },

  reset_app_settings: (store, state) => {
    const nextSettings: AppSettings = { ...DEFAULT_APP_SETTINGS }
    const nextState: MockState = { ...state, themeMode: nextSettings.themeMode, settings: nextSettings }
    store.saveState(nextState)
    return nextSettings
  },

  get_storage_info: (_store, state) => buildMockStorageInfo(state),

  open_data_folder: () => {
    mockFail('INVALID_INPUT', 'Opening a local folder is only available in the desktop app.')
  },

  create_sqlite_backup: () => {
    mockFail('INVALID_INPUT', 'SQLite snapshots are only available in the desktop app. Use JSON Backup in web preview.')
  },

  export_json_backup: (_store, state) => buildMockBackupSnapshot(state),

  import_json_backup: (store, _state, args) => {
    const snapshot = args.snapshot as BackupSnapshotDto
    const { nextState, result } = importMockBackup(snapshot)
    store.saveState(nextState)
    return result
  },
}
