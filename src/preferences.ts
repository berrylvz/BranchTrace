import { isValidTimeZoneSetting, SYSTEM_TIME_ZONE } from './timezones.ts'
import type {
  AccentColor,
  ActivityTimelineDays,
  AppSettings,
  AppSettingsPatch,
  CalendarDisplayMode,
  CompletedAutoArchiveDays,
  DateFormat,
  DefaultProjectFilter,
  DisplayDensity,
  FontScale,
  InactiveThresholdDays,
  MonthlyDisplayMode,
  RangeBreakdownMode,
  RangePresetId,
  ReducedMotion,
  StartupView,
  ThemeMode,
  TrashAutoCleanDays,
  UndoToastDurationMs,
  WeekStartDay,
} from './types'

export type {
  AccentColor,
  ActivityTimelineDays,
  CalendarDisplayMode,
  CompletedAutoArchiveDays,
  DateFormat,
  DefaultProjectFilter,
  DisplayDensity,
  FontScale,
  InactiveThresholdDays,
  MonthlyDisplayMode,
  RangeBreakdownMode,
  RangePresetId,
  ReducedMotion,
  StartupView,
  TrashAutoCleanDays,
  UndoToastDurationMs,
  WeekStartDay,
}

export type LastVisitedView = 'project' | 'today' | 'calendar-month' | 'calendar-range'
export type MonthPresentation = 'event' | 'activity'

export interface BootVisualPreferences {
  themeMode: ThemeMode
  accentColor: AccentColor
  displayDensity: DisplayDensity
  fontScale: FontScale
  reducedMotion: ReducedMotion
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  themeMode: 'system',
  accentColor: 'forest',
  displayDensity: 'comfortable',
  fontScale: 'md',
  reducedMotion: 'system',
  defaultStartupView: 'project',
  defaultProjectFilter: 'all',
  inactiveThresholdDays: 14,
  activityTimelineDays: 7,
  weekStartDay: 'monday',
  dateFormat: 'en-short',
  timeZone: SYSTEM_TIME_ZONE,
  defaultMonthDisplayMode: 'both',
  defaultRangePreset: 'last-7',
  defaultRangeBreakdown: 'projects',
  rangeHideEmptyDays: false,
  overdueBannerDefaultExpanded: false,
  singleKeyShortcuts: true,
  undoToastDurationMs: 5000,
  autoCheckUpdates: true,
  trashAutoCleanDays: 0,
  completedProjectAutoArchiveDays: 30,
}

const LEGACY_KEYS = {
  density: 'branchtrace:ui:density',
  rangeBreakdownMode: 'branchtrace:ui:range-breakdown-mode',
  rangeHideEmpty: 'branchtrace:ui:range-hide-empty',
  legacyWeeklyHideEmpty: 'branchtrace:ui:weekly-hide-empty',
  monthlyDisplayMode: 'branchtrace:ui:monthly-display-mode',
  inactiveThresholdDays: 'branchtrace:ui:inactive-threshold-days',
} as const

const CACHE_KEYS = {
  bootVisual: 'branchtrace:boot:visual-prefs',
  lastView: 'branchtrace:ui:last-view',
  monthPresentation: 'branchtrace:ui:month-presentation',
  monthShowPlans: 'branchtrace:ui:month-show-plans',
  sidebarVisible: 'branchtrace:ui:sidebar-visible',
  lastSettingsSection: 'branchtrace:ui:settings-section',
} as const

const THEME_MODES: readonly ThemeMode[] = ['light', 'dark', 'system']
const ACCENT_COLORS: readonly AccentColor[] = ['forest', 'ocean', 'indigo', 'amber', 'plum']
const DISPLAY_DENSITIES: readonly DisplayDensity[] = ['comfortable', 'compact']
const FONT_SCALES: readonly FontScale[] = ['sm', 'md', 'lg']
const REDUCED_MOTIONS: readonly ReducedMotion[] = ['system', 'on', 'off']
const STARTUP_VIEWS: readonly StartupView[] = ['project', 'today', 'calendar-month', 'calendar-range', 'last']
const PROJECT_FILTERS: readonly DefaultProjectFilter[] = ['all', 'active', 'not-logged-today']
const INACTIVE_DAYS: readonly InactiveThresholdDays[] = [7, 14, 30]
const TIMELINE_DAYS: readonly ActivityTimelineDays[] = [7, 14, 21]
const WEEK_START_DAYS: readonly WeekStartDay[] = ['monday', 'sunday']
const DATE_FORMATS: readonly DateFormat[] = ['en-short', 'iso', 'slash']
const CALENDAR_DISPLAY_MODES: readonly CalendarDisplayMode[] = ['both', 'planned', 'actual']
const RANGE_PRESETS: readonly RangePresetId[] = ['last-7', 'this-week', 'last-14', 'last-30']
const RANGE_BREAKDOWNS: readonly RangeBreakdownMode[] = ['projects', 'days']
const UNDO_DURATIONS: readonly UndoToastDurationMs[] = [3500, 5000, 8000]
const TRASH_CLEAN_DAYS: readonly TrashAutoCleanDays[] = [0, 30, 90]
const COMPLETED_ARCHIVE_DAYS: readonly CompletedAutoArchiveDays[] = [0, 30, 90]

function pickAllowed<T>(value: unknown, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly unknown[]).includes(value) ? (value as T) : fallback
}

function safeGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
  } catch {
    return null
  }
}

function safeSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value)
  } catch {
    // Ignore storage quota or private-mode restrictions for non-critical UI caches.
  }
}

function safeRemove(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key)
  } catch {
    // Ignore storage errors.
  }
}

export function sanitizeAppSettings(raw: Partial<AppSettings> | null | undefined): AppSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_APP_SETTINGS }
  return {
    themeMode: pickAllowed(raw.themeMode, THEME_MODES, DEFAULT_APP_SETTINGS.themeMode),
    accentColor: pickAllowed(raw.accentColor, ACCENT_COLORS, DEFAULT_APP_SETTINGS.accentColor),
    displayDensity: pickAllowed(raw.displayDensity, DISPLAY_DENSITIES, DEFAULT_APP_SETTINGS.displayDensity),
    fontScale: pickAllowed(raw.fontScale, FONT_SCALES, DEFAULT_APP_SETTINGS.fontScale),
    reducedMotion: pickAllowed(raw.reducedMotion, REDUCED_MOTIONS, DEFAULT_APP_SETTINGS.reducedMotion),
    defaultStartupView: pickAllowed(raw.defaultStartupView, STARTUP_VIEWS, DEFAULT_APP_SETTINGS.defaultStartupView),
    defaultProjectFilter: pickAllowed(raw.defaultProjectFilter, PROJECT_FILTERS, DEFAULT_APP_SETTINGS.defaultProjectFilter),
    inactiveThresholdDays: pickAllowed(Number(raw.inactiveThresholdDays), INACTIVE_DAYS, DEFAULT_APP_SETTINGS.inactiveThresholdDays),
    activityTimelineDays: pickAllowed(Number(raw.activityTimelineDays), TIMELINE_DAYS, DEFAULT_APP_SETTINGS.activityTimelineDays),
    weekStartDay: pickAllowed(raw.weekStartDay, WEEK_START_DAYS, DEFAULT_APP_SETTINGS.weekStartDay),
    dateFormat: pickAllowed(raw.dateFormat, DATE_FORMATS, DEFAULT_APP_SETTINGS.dateFormat),
    timeZone: isValidTimeZoneSetting(raw.timeZone) ? raw.timeZone.trim() : DEFAULT_APP_SETTINGS.timeZone,
    defaultMonthDisplayMode: pickAllowed(raw.defaultMonthDisplayMode, CALENDAR_DISPLAY_MODES, DEFAULT_APP_SETTINGS.defaultMonthDisplayMode),
    defaultRangePreset: pickAllowed(raw.defaultRangePreset, RANGE_PRESETS, DEFAULT_APP_SETTINGS.defaultRangePreset),
    defaultRangeBreakdown: pickAllowed(raw.defaultRangeBreakdown, RANGE_BREAKDOWNS, DEFAULT_APP_SETTINGS.defaultRangeBreakdown),
    rangeHideEmptyDays: typeof raw.rangeHideEmptyDays === 'boolean' ? raw.rangeHideEmptyDays : DEFAULT_APP_SETTINGS.rangeHideEmptyDays,
    overdueBannerDefaultExpanded: typeof raw.overdueBannerDefaultExpanded === 'boolean' ? raw.overdueBannerDefaultExpanded : DEFAULT_APP_SETTINGS.overdueBannerDefaultExpanded,
    singleKeyShortcuts: typeof raw.singleKeyShortcuts === 'boolean' ? raw.singleKeyShortcuts : DEFAULT_APP_SETTINGS.singleKeyShortcuts,
    undoToastDurationMs: pickAllowed(Number(raw.undoToastDurationMs), UNDO_DURATIONS, DEFAULT_APP_SETTINGS.undoToastDurationMs),
    autoCheckUpdates: typeof raw.autoCheckUpdates === 'boolean' ? raw.autoCheckUpdates : DEFAULT_APP_SETTINGS.autoCheckUpdates,
    trashAutoCleanDays: pickAllowed(Number(raw.trashAutoCleanDays), TRASH_CLEAN_DAYS, DEFAULT_APP_SETTINGS.trashAutoCleanDays),
    completedProjectAutoArchiveDays: pickAllowed(Number(raw.completedProjectAutoArchiveDays), COMPLETED_ARCHIVE_DAYS, DEFAULT_APP_SETTINGS.completedProjectAutoArchiveDays),
  }
}

export function loadBootVisualPreferences(): BootVisualPreferences {
  const fallback: BootVisualPreferences = {
    themeMode: DEFAULT_APP_SETTINGS.themeMode,
    accentColor: DEFAULT_APP_SETTINGS.accentColor,
    displayDensity: DEFAULT_APP_SETTINGS.displayDensity,
    fontScale: DEFAULT_APP_SETTINGS.fontScale,
    reducedMotion: DEFAULT_APP_SETTINGS.reducedMotion,
  }
  const raw = safeGet(CACHE_KEYS.bootVisual)
  if (!raw) {
    const legacyDensity = safeGet(LEGACY_KEYS.density)
    if (legacyDensity === 'compact') fallback.displayDensity = 'compact'
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Partial<BootVisualPreferences>
    return {
      themeMode: pickAllowed(parsed.themeMode, THEME_MODES, fallback.themeMode),
      accentColor: pickAllowed(parsed.accentColor, ACCENT_COLORS, fallback.accentColor),
      displayDensity: pickAllowed(parsed.displayDensity, DISPLAY_DENSITIES, fallback.displayDensity),
      fontScale: pickAllowed(parsed.fontScale, FONT_SCALES, fallback.fontScale),
      reducedMotion: pickAllowed(parsed.reducedMotion, REDUCED_MOTIONS, fallback.reducedMotion),
    }
  } catch {
    return fallback
  }
}

export function saveBootVisualPreferences(settings: Pick<AppSettings, 'themeMode' | 'accentColor' | 'displayDensity' | 'fontScale' | 'reducedMotion'>): void {
  const payload: BootVisualPreferences = {
    themeMode: settings.themeMode,
    accentColor: settings.accentColor,
    displayDensity: settings.displayDensity,
    fontScale: settings.fontScale,
    reducedMotion: settings.reducedMotion,
  }
  safeSet(CACHE_KEYS.bootVisual, JSON.stringify(payload))
}

export function loadLastVisitedView(): LastVisitedView {
  const raw = safeGet(CACHE_KEYS.lastView)
  if (raw === 'project' || raw === 'today' || raw === 'calendar-month' || raw === 'calendar-range') return raw
  return 'project'
}

export function saveLastVisitedView(view: LastVisitedView): void {
  safeSet(CACHE_KEYS.lastView, view)
}

export function loadMonthPresentation(): MonthPresentation {
  return safeGet(CACHE_KEYS.monthPresentation) === 'activity' ? 'activity' : 'event'
}

export function saveMonthPresentation(presentation: MonthPresentation): void {
  safeSet(CACHE_KEYS.monthPresentation, presentation)
}

export function loadShowMonthPlans(): boolean {
  return safeGet(CACHE_KEYS.monthShowPlans) !== 'false'
}

export function saveShowMonthPlans(show: boolean): void {
  safeSet(CACHE_KEYS.monthShowPlans, show ? 'true' : 'false')
}

export function loadSidebarVisible(): boolean {
  return safeGet(CACHE_KEYS.sidebarVisible) !== 'false'
}

export function saveSidebarVisible(visible: boolean): void {
  safeSet(CACHE_KEYS.sidebarVisible, visible ? 'true' : 'false')
}

export type SettingsPaneId = 'general' | 'workspace' | 'storage' | 'updates'

export function loadLastSettingsSection(): SettingsPaneId {
  const raw = safeGet(CACHE_KEYS.lastSettingsSection)
  if (raw === 'general' || raw === 'workspace' || raw === 'storage' || raw === 'updates') {
    return raw
  }
  return 'general'
}

export function saveLastSettingsSection(section: SettingsPaneId): void {
  safeSet(CACHE_KEYS.lastSettingsSection, section)
}

export function readLegacyLocalPreferences(): AppSettingsPatch | null {
  const patch: AppSettingsPatch = {}
  let hasAny = false

  const density = safeGet(LEGACY_KEYS.density)
  if (density === 'comfortable' || density === 'compact') {
    patch.displayDensity = density
    hasAny = true
  }

  const breakdown = safeGet(LEGACY_KEYS.rangeBreakdownMode)
  if (breakdown === 'projects' || breakdown === 'days') {
    patch.defaultRangeBreakdown = breakdown
    hasAny = true
  }

  const hideEmpty = safeGet(LEGACY_KEYS.rangeHideEmpty) ?? safeGet(LEGACY_KEYS.legacyWeeklyHideEmpty)
  if (hideEmpty === 'true' || hideEmpty === 'false') {
    patch.rangeHideEmptyDays = hideEmpty === 'true'
    hasAny = true
  }

  const monthlyMode = safeGet(LEGACY_KEYS.monthlyDisplayMode)
  if (monthlyMode === 'both' || monthlyMode === 'planned' || monthlyMode === 'actual') {
    patch.defaultMonthDisplayMode = monthlyMode
    hasAny = true
  }

  const inactiveRaw = safeGet(LEGACY_KEYS.inactiveThresholdDays)
  if (inactiveRaw !== null) {
    const parsed = Number(inactiveRaw)
    if (parsed === 7 || parsed === 14 || parsed === 30) {
      patch.inactiveThresholdDays = parsed
      hasAny = true
    }
  }

  return hasAny ? patch : null
}

export function clearLegacyLocalPreferences(): void {
  for (const key of Object.values(LEGACY_KEYS)) {
    safeRemove(key)
  }
}
