export type ProjectStatus = 'active' | 'completed' | 'canceled'
export type ReminderStatus = ProjectStatus
export type ThemeMode = 'light' | 'dark' | 'system'
export type AccentColor = 'forest' | 'ocean' | 'indigo' | 'amber' | 'plum'
export type DisplayDensity = 'comfortable' | 'compact'
export type FontScale = 'sm' | 'md' | 'lg'
export type ReducedMotion = 'system' | 'on' | 'off'
export type StartupView = 'project' | 'today' | 'calendar-month' | 'calendar-range' | 'last'
export type DefaultProjectFilter = 'all' | 'active' | 'not-logged-today'
export type InactiveThresholdDays = 7 | 14 | 30
export type ActivityTimelineDays = 7 | 14 | 21
export type WeekStartDay = 'monday' | 'sunday'
export type DateFormat = 'en-short' | 'iso' | 'slash'
export type CalendarDisplayMode = 'both' | 'planned' | 'actual'
export type MonthlyDisplayMode = CalendarDisplayMode
export type RangePresetId = 'this-week' | 'last-7' | 'last-14' | 'last-30'
export type RangeBreakdownMode = 'projects' | 'days'
export type UndoToastDurationMs = 3500 | 5000 | 8000
export type TrashAutoCleanDays = 0 | 30 | 90
export type CompletedAutoArchiveDays = 0 | 30 | 90
export type ISODate = string

export interface AppSettings {
  themeMode: ThemeMode
  accentColor: AccentColor
  displayDensity: DisplayDensity
  fontScale: FontScale
  reducedMotion: ReducedMotion
  defaultStartupView: StartupView
  defaultProjectFilter: DefaultProjectFilter
  inactiveThresholdDays: InactiveThresholdDays
  activityTimelineDays: ActivityTimelineDays
  weekStartDay: WeekStartDay
  dateFormat: DateFormat
  timeZone: string
  defaultMonthDisplayMode: CalendarDisplayMode
  defaultRangePreset: RangePresetId
  defaultRangeBreakdown: RangeBreakdownMode
  rangeHideEmptyDays: boolean
  overdueBannerDefaultExpanded: boolean
  singleKeyShortcuts: boolean
  undoToastDurationMs: UndoToastDurationMs
  autoCheckUpdates: boolean
  trashAutoCleanDays: TrashAutoCleanDays
  completedProjectAutoArchiveDays: CompletedAutoArchiveDays
}

export type AppSettingsPatch = Partial<AppSettings>
export type ThemeSettings = AppSettings

export interface StorageInfoDto {
  dbPath: string
  backupsDir: string
  dbSizeBytes: number
  projectCount: number
  activeProjectCount: number
  archivedProjectCount: number
  progressRecordCount: number
  reminderCount: number
  planEntryCount: number
  trashCount: number
  schemaVersion: number
}

export interface BackupProjectRecord {
  id: string
  parentId: string | null
  title: string
  status: ProjectStatus
  completedDate: ISODate | null
  canceledDate: ISODate | null
  archivedAt?: string | null
  archiveExempt?: boolean
  sortOrder: number
  version: number
  isExpanded: boolean
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  trashEntryId: string | null
}

export interface BackupProgressRecord {
  projectId: string
  progressDate: ISODate
  createdAt: string
}

export interface BackupReminderRecord {
  id: string
  title: string
  scheduledDate: ISODate
  status: ReminderStatus
  completedDate: ISODate | null
  completedActionAt: string | null
  canceledDate: ISODate | null
  sortOrder: number
  version: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  trashEntryId: string | null
}

export interface BackupTrashEntryRecord {
  id: string
  kind: 'project' | 'reminder'
  rootEntityId: string
  titleSnapshot: string
  affectedCount: number
  deletedAt: string
}

export interface BackupPlanEntryRecord {
  projectId: string
  planDate: ISODate
  sortOrder: number
  createdAt: string
}

export interface BackupSnapshotDto {
  format: string
  schemaVersion: number
  exportedAt: string
  appVersion: string
  projects: BackupProjectRecord[]
  progressRecords: BackupProgressRecord[]
  reminders: BackupReminderRecord[]
  dailyPlanEntries?: BackupPlanEntryRecord[]
  trashEntries: BackupTrashEntryRecord[]
  settings?: Partial<AppSettings>
}

export interface SqliteBackupResultDto {
  path: string
  sizeBytes: number
  createdAt: string
}

export interface ImportBackupResultDto {
  projectCount: number
  progressRecordCount: number
  reminderCount: number
  planEntryCount: number
  trashEntryCount: number
  safetyBackupPath: string | null
}

export interface TrashPurgePreviewDto {
  retentionDays: number
  expiredProjectEntries: number
  expiredReminderEntries: number
  totalExpiredEntries: number
}

export interface TrashPurgeResultDto {
  deletedProjectCount: number
  deletedReminderCount: number
  purgedEntryCount: number
}

export interface CompletedArchivePreviewDto {
  retentionDays: number
  cutoffDate: ISODate
  eligibleProjectCount: number
  eligibleRootCount: number
  eligibleSubprojectCount: number
  protectedParentCount: number
}

export interface CompletedArchiveResultDto {
  archivedProjectCount: number
  cutoffDate: ISODate
}

export interface ProjectDto {
  id: string
  parentId: string | null
  title: string
  status: ProjectStatus
  completedDate: ISODate | null
  canceledDate: ISODate | null
  archivedAt: string | null
  sortOrder: number
  version: number
  isExpanded: boolean
  recentProgressDates: ISODate[]
  progressCount: number
  progressedToday: boolean
  plannedToday: boolean
}

export interface ProjectDetailDto extends ProjectDto {
  parentPath: string[]
  progressDates: ISODate[]
  upcomingPlanDates: ISODate[]
}

export interface ReminderDto {
  id: string
  title: string
  scheduledDate: ISODate
  status: ReminderStatus
  completedDate: ISODate | null
  completedActionAt: string | null
  canceledDate: ISODate | null
  sortOrder: number
  version: number
}

export interface ProjectDailyItem {
  projectId: string
  title: string
  parentPath: string[]
  shortId: string | null
  status: ProjectStatus
  progressedSameDay?: boolean
}

export type ReminderDisplayType = 'planned' | 'completed' | 'overdue'

export interface ReminderDailyItem {
  reminder: ReminderDto
  displayType: ReminderDisplayType
  isPlannedAndCompletedSameDay: boolean
}

export interface DailyDayDto {
  date: ISODate
  completedProjects: ProjectDailyItem[]
  progressedProjects: ProjectDailyItem[]
  plannedProjects: ProjectDailyItem[]
  plannedReminders: ReminderDailyItem[]
  overdueReminders: ReminderDailyItem[]
  crossDayCompletedReminders: ReminderDailyItem[]
}

export interface DailyWeekDto {
  weekStart: ISODate
  today: ISODate
  days: DailyDayDto[]
}

export interface DailyRangeDto {
  startDate: ISODate
  endDate: ISODate
  today: ISODate
  overdueReminders: ReminderDailyItem[]
  days: DailyDayDto[]
}

export interface MonthDayDto {
  date: ISODate
  inCurrentMonth: boolean
  completedProjectCount: number
  progressedProjectCount: number
  completedProjects: ProjectDailyItem[]
  progressedProjects: ProjectDailyItem[]
  plannedProjects: ProjectDailyItem[]
  plannedReminders: ReminderDailyItem[]
  crossDayCompletedReminders: ReminderDailyItem[]
}

export interface MonthCalendarDto {
  month: string
  gridStart: ISODate
  gridEnd: ISODate
  today: ISODate
  overdueReminders: ReminderDailyItem[]
  days: MonthDayDto[]
}

export interface DailyPlanItemDto {
  project: ProjectDailyItem
  projectVersion: number
  sortOrder: number
  progressedOnDate: boolean
}

export interface DailyPlanDto {
  date: ISODate
  today: ISODate
  editable: boolean
  items: DailyPlanItemDto[]
  unplannedProgressed: ProjectDailyItem[]
  reminders: ReminderDailyItem[]
  overdueReminders: ReminderDailyItem[]
  carryOverCandidateCount: number
}

export interface CarryOverResultDto {
  carriedCount: number
  plan: DailyPlanDto
}

export interface TrashEntryDto {
  id: string
  kind: 'project' | 'reminder'
  rootEntityId: string
  titleSnapshot: string
  deletedAt: string
  affectedCountAtDelete: number
  currentDescendantCount: number | null
}

export interface ClockContext {
  today: ISODate
  weekStart: ISODate
  timeZoneLabel: string
  timeZoneId: string
  timeZoneOffset: string
  configuredTimeZone: string
}

export interface ApiError {
  code: string
  message: string
  details?: Record<string, unknown>
}
