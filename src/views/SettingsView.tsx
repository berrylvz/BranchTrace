import { useRef, useState } from 'react'
import type { ChangeEvent, CSSProperties, ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api'
import {
  ArchiveIcon,
  BranchNodeIcon,
  CalendarDaysIcon,
  CheckIcon,
  CopyIcon,
  DatabaseIcon,
  DownloadIcon,
  FolderOpenIcon,
  GlobeIcon,
  KeyboardIcon,
  LayoutIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SunIcon,
  UploadIcon,
} from '../components/icons'
import { TimeZonePickerDialog } from '../components/TimeZonePickerDialog'
import { ConfirmDialog, LoadError, SegmentedControl } from '../components/ui'
import type { ActionRunner } from '../components/ui'
import type { AppUpdaterController } from '../hooks/useAppUpdater'
import { ALL_QUERY_KEYS, CALENDAR_PREF_KEYS, PROJECT_KEYS, SETTINGS_KEYS, TRASH_KEYS } from '../query-keys'
import type { SettingsContextValue } from '../SettingsContext'
import {
  formatTimeInTimeZone,
  formatTimeZoneDisplayLabel,
  getSystemTimeZone,
  getTimeZoneOffsetLabel,
  resolveEffectiveTimeZone,
  SYSTEM_TIME_ZONE,
} from '../timezones'
import type {
  AccentColor,
  ActivityTimelineDays,
  AppSettings,
  BackupSnapshotDto,
  CalendarDisplayMode,
  ClockContext,
  CompletedAutoArchiveDays,
  DateFormat,
  DefaultProjectFilter,
  DisplayDensity,
  FontScale,
  InactiveThresholdDays,
  ISODate,
  RangeBreakdownMode,
  RangePresetId,
  ReducedMotion,
  SqliteBackupResultDto,
  StartupView,
  ThemeMode,
  TrashAutoCleanDays,
  UndoToastDurationMs,
  WeekStartDay,
} from '../types'
import { formatFullDate } from '../ui-format'
import { formatBundleLabel, formatByteSize, formatUpdateDate } from '../updater'

type SettingsSectionId = 'appearance' | 'workspace' | 'calendar' | 'interaction' | 'storage' | 'updates'

const themeOptions: { value: ThemeMode; label: string; caption: string; preview: 'system' | 'light' | 'dark' }[] = [
  { value: 'system', label: 'System', caption: 'Automatically match your operating system appearance', preview: 'system' },
  { value: 'light', label: 'Light', caption: 'High-contrast calm surface for daytime focus', preview: 'light' },
  { value: 'dark', label: 'Dark', caption: 'Independently tuned dark palette for night sessions', preview: 'dark' },
]

const accentOptions: { value: AccentColor; label: string; swatch: string; swatchDark: string }[] = [
  { value: 'forest', label: 'Forest', swatch: '#216e57', swatchDark: '#6bc49c' },
  { value: 'ocean', label: 'Ocean', swatch: '#1d5fa7', swatchDark: '#72b3f7' },
  { value: 'indigo', label: 'Indigo', swatch: '#4c4bc0', swatchDark: '#9da0ff' },
  { value: 'amber', label: 'Amber', swatch: '#a65712', swatchDark: '#ebb067' },
  { value: 'plum', label: 'Plum', swatch: '#8b3b6a', swatchDark: '#e08fc0' },
]

const densityOptions: { value: DisplayDensity; label: string; caption: string }[] = [
  { value: 'comfortable', label: 'Comfortable', caption: 'Balanced spacing (36px project rows, 44px root rows) for everyday desktop work' },
  { value: 'compact', label: 'Compact', caption: 'Higher information density (30px project rows, 36px root rows) for large trees' },
]

const fontScaleOptions: readonly { value: FontScale; label: string }[] = [
  { value: 'sm', label: 'Small' },
  { value: 'md', label: 'Standard' },
  { value: 'lg', label: 'Large' },
]

const motionOptions: readonly { value: ReducedMotion; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'on', label: 'Reduce' },
  { value: 'off', label: 'Full' },
]

const startupViewOptions: readonly { value: StartupView; label: string }[] = [
  { value: 'project', label: 'Projects' },
  { value: 'today', label: 'Today' },
  { value: 'calendar-month', label: 'Month' },
  { value: 'calendar-range', label: 'Summary' },
  { value: 'last', label: 'Last View' },
]

const defaultFilterOptions: readonly { value: DefaultProjectFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'not-logged-today', label: 'Not Logged' },
]

const inactiveDaysOptions: readonly { value: string; label: string }[] = [
  { value: '7', label: '7 days' },
  { value: '14', label: '14 days' },
  { value: '30', label: '30 days' },
]

const timelineWindowOptions: readonly { value: string; label: string }[] = [
  { value: '7', label: '7 days' },
  { value: '14', label: '14 days' },
  { value: '21', label: '21 days' },
]

const weekStartOptions: readonly { value: WeekStartDay; label: string }[] = [
  { value: 'monday', label: 'Monday' },
  { value: 'sunday', label: 'Sunday' },
]

const monthDisplayOptions: readonly { value: CalendarDisplayMode; label: string }[] = [
  { value: 'both', label: 'Both' },
  { value: 'planned', label: 'Planned' },
  { value: 'actual', label: 'Actual' },
]

const rangePresetOptions: readonly { value: RangePresetId; label: string }[] = [
  { value: 'last-7', label: 'Last 7d' },
  { value: 'this-week', label: 'This Week' },
  { value: 'last-14', label: 'Last 14d' },
  { value: 'last-30', label: 'Last 30d' },
]

const rangeBreakdownOptions: readonly { value: RangeBreakdownMode; label: string }[] = [
  { value: 'projects', label: 'By Project' },
  { value: 'days', label: 'By Day' },
]

const undoDurationOptions: readonly { value: string; label: string }[] = [
  { value: '3500', label: '3.5s' },
  { value: '5000', label: '5s' },
  { value: '8000', label: '8s' },
]

const trashCleanOptions: readonly { value: string; label: string }[] = [
  { value: '0', label: 'Never' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
]

const completedArchiveOptions: readonly { value: string; label: string }[] = [
  { value: '0', label: 'Never' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
]

const shortcuts: { keys: string[]; label: string; singleKey?: boolean }[] = [
  { keys: ['⌘/Ctrl+,'], label: 'Open Settings from any view' },
  { keys: ['⌘/Ctrl+1–3'], label: 'Switch between Projects, Today, and Calendar views' },
  { keys: ['1', '2', '3'], label: 'Single-key switch between Projects, Today, and Calendar', singleKey: true },
  { keys: ['P'], label: 'Add projects to Daily Plan in Today view', singleKey: true },
  { keys: ['M', 'S'], label: 'Switch between Month and Summary modes in Calendar', singleKey: true },
  { keys: ['⌘/Ctrl+K', '⌘/Ctrl+F'], label: 'Search projects in the Projects tree' },
  { keys: ['⌘/Ctrl+N'], label: 'Create a new project or add a reminder' },
  { keys: ['N'], label: 'Single-key create project / reminder', singleKey: true },
  { keys: ['↑', '↓', '←', '→', 'Home', 'End'], label: 'Navigate, expand, and collapse nodes in the Projects tree' },
  { keys: ['←', '→', '[', ']'], label: 'Navigate previous / next day in Today or month / range in Calendar', singleKey: true },
  { keys: ['T'], label: 'Jump to Today in Today view or This Month / latest range in Calendar', singleKey: true },
  { keys: ['F2'], label: 'Inline rename the focused project or reminder' },
  { keys: ['Right-click'], label: 'Open context menu on a project or reminder' },
  { keys: ['Enter', 'Esc'], label: 'Confirm edits, open details, or close side panels & dialogs' },
]

function triggerJsonDownload(snapshot: BackupSnapshotDto, today: ISODate) {
  const json = JSON.stringify(snapshot, null, 2)
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `branchtrace-backup-${today}.json`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function parseBackupFileText(text: string): BackupSnapshotDto {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('Selected file is not valid JSON.')
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Backup file must contain a JSON object.')
  }
  const candidate = parsed as Partial<BackupSnapshotDto>
  if (candidate.format !== 'branchtrace-backup') {
    throw new Error('This JSON file is not a BranchTrace backup (invalid format field).')
  }
  if (candidate.schemaVersion !== 1 && candidate.schemaVersion !== 2 && candidate.schemaVersion !== 3) {
    throw new Error(`Unsupported backup schema version: ${String(candidate.schemaVersion ?? 'missing')}.`)
  }
  if (!Array.isArray(candidate.projects) || !Array.isArray(candidate.progressRecords) || !Array.isArray(candidate.reminders) || !Array.isArray(candidate.trashEntries)) {
    throw new Error('Backup file is missing required data arrays.')
  }
  if (candidate.dailyPlanEntries !== undefined && !Array.isArray(candidate.dailyPlanEntries)) {
    throw new Error('Backup file contains an invalid dailyPlanEntries field.')
  }
  return candidate as BackupSnapshotDto
}

export function SettingsView({
  settings,
  clock,
  today,
  pendingKey,
  loading,
  updater,
  onUpdateSettings,
  onAction,
}: {
  settings: AppSettings
  clock?: ClockContext
  today: ISODate
  pendingKey: string | null
  loading: boolean
  updater: AppUpdaterController
  onUpdateSettings: SettingsContextValue['updateSettings']
  onAction: ActionRunner
}) {
  const [section, setSection] = useState<SettingsSectionId>('appearance')
  const [confirmPurgeTrash, setConfirmPurgeTrash] = useState(false)
  const [confirmArchiveCompleted, setConfirmArchiveCompleted] = useState(false)
  const [timeZonePickerOpen, setTimeZonePickerOpen] = useState(false)
  const [confirmResetPrefs, setConfirmResetPrefs] = useState(false)
  const [pendingImport, setPendingImport] = useState<{ fileName: string; snapshot: BackupSnapshotDto } | null>(null)
  const [importParseError, setImportParseError] = useState<string | null>(null)
  const [lastSqliteBackup, setLastSqliteBackup] = useState<SqliteBackupResultDto | null>(null)
  const [copiedPath, setCopiedPath] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const { runtime, state } = updater
  const updateBusy = state.status === 'checking' || state.status === 'downloading' || state.status === 'installing'
  const bundleLabel = formatBundleLabel(runtime.bundleType, runtime.isDesktop)
  const canCheckNow = runtime.isDesktop && runtime.canAutoUpdate && !updateBusy
  const updateDetail = state.status === 'available' || state.status === 'downloading' || state.status === 'installing' || state.status === 'installed'
    ? state.update
    : state.status === 'error'
      ? state.update
      : null
  const formattedUpdateDate = updateDetail ? formatUpdateDate(updateDetail.date, settings.timeZone) : null
  const settingsBusy = loading || Boolean(pendingKey?.startsWith('settings:'))

  const effectiveTimeZoneId = clock?.timeZoneId ?? resolveEffectiveTimeZone(settings.timeZone)
  const effectiveTimeZoneOffset = clock?.timeZoneOffset ?? getTimeZoneOffsetLabel(effectiveTimeZoneId)
  const effectiveTimeZoneLabel = clock?.timeZoneLabel ?? formatTimeZoneDisplayLabel(effectiveTimeZoneId, effectiveTimeZoneOffset)
  const currentTimePreview = `${formatFullDate(today, settings.dateFormat)} · ${formatTimeInTimeZone(settings.timeZone)}`

  const storageQuery = useQuery({
    queryKey: ['storageInfo'],
    queryFn: api.getStorageInfo,
    enabled: section === 'storage',
  })

  const purgePreviewQuery = useQuery({
    queryKey: ['trashPurgePreview', settings.trashAutoCleanDays],
    queryFn: () => api.previewExpiredTrash(settings.trashAutoCleanDays),
    enabled: section === 'interaction' && settings.trashAutoCleanDays > 0,
  })

  const completedArchivePreviewQuery = useQuery({
    queryKey: ['completedArchivePreview', settings.completedProjectAutoArchiveDays],
    queryFn: () => api.previewAutoArchiveCompleted(settings.completedProjectAutoArchiveDays),
    enabled: section === 'interaction' && settings.completedProjectAutoArchiveDays > 0,
  })

  const navItems: { id: SettingsSectionId; label: string; icon: ReactNode; badge?: boolean }[] = [
    { id: 'appearance', label: 'Appearance', icon: <PaletteIcon size={15} /> },
    { id: 'workspace', label: 'Workspace', icon: <LayoutIcon size={15} /> },
    { id: 'calendar', label: 'Calendar & Dates', icon: <CalendarDaysIcon size={15} /> },
    { id: 'interaction', label: 'Interaction', icon: <KeyboardIcon size={15} /> },
    { id: 'storage', label: 'Data & Storage', icon: <DatabaseIcon size={15} /> },
    { id: 'updates', label: 'Updates & About', icon: <DownloadIcon size={15} />, badge: updater.hasUpdateAvailable },
  ]

  const dateFormatOptions: readonly { value: DateFormat; label: string }[] = [
    { value: 'en-short', label: formatFullDate(today, 'en-short') },
    { value: 'iso', label: formatFullDate(today, 'iso') },
    { value: 'slash', label: formatFullDate(today, 'slash') },
  ]

  const copyDbPath = async (path: string) => {
    try {
      await navigator.clipboard.writeText(path)
      setCopiedPath(true)
      window.setTimeout(() => setCopiedPath(false), 1800)
    } catch {
      // Ignore clipboard permission failures.
    }
  }

  const handleExportJson = () => {
    void onAction(
      async () => {
        const snapshot = await api.exportJsonBackup()
        triggerJsonDownload(snapshot, today)
        return snapshot
      },
      'JSON backup exported',
      { key: 'storage:export-json', invalidate: [] },
    )
  }

  const handleCreateSqliteBackup = () => {
    void onAction(
      async () => {
        const result = await api.createSqliteBackup()
        setLastSqliteBackup(result)
        return result
      },
      'SQLite snapshot saved',
      { key: 'storage:sqlite-backup', invalidate: [] },
    )
  }

  const handleFileSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setImportParseError(null)
    try {
      const text = await file.text()
      const snapshot = parseBackupFileText(text)
      setPendingImport({ fileName: file.name, snapshot })
    } catch (error) {
      setImportParseError(error instanceof Error ? error.message : 'Unable to read backup file.')
    }
  }

  return <section className="view-stack settings-view" aria-label="Settings">
    <div className="page-toolbar">
      <h1>Settings</h1>
      <span className="muted">All preferences are stored locally in SQLite and included in backups.</span>
    </div>

    <div className="settings-layout">
      <nav className="settings-nav" aria-label="Settings sections">
        {navItems.map((item) => <button
          key={item.id}
          type="button"
          className={`settings-nav-item ${section === item.id ? 'active' : ''}`}
          aria-current={section === item.id ? 'page' : undefined}
          onClick={() => setSection(item.id)}
        >
          {item.icon}
          <span>{item.label}</span>
          {item.badge && <span className="settings-nav-dot" aria-label="Update available" />}
        </button>)}
      </nav>

      <div className="settings-stack">
        {section === 'appearance' && <>
          <section className="settings-card card">
            <div className="settings-card-header">
              <h2>Theme</h2>
              <p className="muted">Choose your interface color mode. Changes apply immediately and are saved to SQLite.</p>
            </div>
            <div className="theme-grid" role="group" aria-label="Theme">
              {themeOptions.map((option) => {
                const active = settings.themeMode === option.value
                return <button
                  key={option.value}
                  type="button"
                  className={`theme-option-card ${active ? 'active' : ''}`}
                  aria-pressed={active}
                  disabled={settingsBusy}
                  onClick={() => {
                    if (settings.themeMode !== option.value) {
                      void onUpdateSettings({ themeMode: option.value }, { key: 'settings:theme', successMessage: 'Theme updated' })
                    }
                  }}
                >
                  <span className={`theme-preview preview-${option.preview}`} aria-hidden="true">
                    <span className="preview-bar"><span className="preview-dot" /><span className="preview-line short" /></span>
                    <span className="preview-body">
                      <span className="preview-row"><span className="preview-line" /><span className="preview-pill" /></span>
                      <span className="preview-row indent"><span className="preview-line mid" /><span className="preview-pill done" /></span>
                      <span className="preview-row indent"><span className="preview-line short" /></span>
                    </span>
                  </span>
                  <span className="theme-option-meta">
                    <span className="theme-option-title">
                      {option.value === 'system' ? <MonitorIcon size={14} /> : option.value === 'light' ? <SunIcon size={14} /> : <MoonIcon size={14} />}
                      <strong>{option.label}</strong>
                      {active && <span className="theme-active-check" aria-hidden="true"><CheckIcon size={11} strokeWidth={2.4} /></span>}
                    </span>
                    <small>{option.caption}</small>
                  </span>
                </button>
              })}
            </div>
          </section>

          <section className="settings-card card">
            <div className="settings-card-header">
              <h2>Accent Color</h2>
              <p className="muted">Customize the primary highlight color across buttons, active navigation, and today indicators.</p>
            </div>
            <div className="accent-grid" role="group" aria-label="Accent color">
              {accentOptions.map((option) => {
                const active = settings.accentColor === option.value
                return <button
                  key={option.value}
                  type="button"
                  className={`accent-option-btn ${active ? 'active' : ''}`}
                  aria-pressed={active}
                  disabled={settingsBusy}
                  onClick={() => {
                    if (!active) void onUpdateSettings({ accentColor: option.value }, { key: 'settings:accent' })
                  }}
                >
                  <span
                    className="accent-swatch"
                    style={{ '--swatch-light': option.swatch, '--swatch-dark': option.swatchDark } as CSSProperties}
                    aria-hidden="true"
                  >
                    {active && <CheckIcon size={11} strokeWidth={2.6} />}
                  </span>
                  <span>{option.label}</span>
                </button>
              })}
            </div>
          </section>

          <section className="settings-card card">
            <div className="settings-card-header">
              <h2>Layout & Readability</h2>
              <p className="muted">Adjust information density, typography scale, and interface motion.</p>
            </div>
            <div className="density-grid" role="group" aria-label="Display density">
              {densityOptions.map((option) => {
                const active = settings.displayDensity === option.value
                return <button
                  key={option.value}
                  type="button"
                  className={`theme-option-card ${active ? 'active' : ''}`}
                  aria-pressed={active}
                  disabled={settingsBusy}
                  onClick={() => {
                    if (!active) void onUpdateSettings({ displayDensity: option.value }, { key: 'settings:density' })
                  }}
                >
                  <span className="theme-option-meta">
                    <span className="theme-option-title">
                      <strong>{option.label}</strong>
                      {active && <span className="theme-active-check" aria-hidden="true"><CheckIcon size={11} strokeWidth={2.4} /></span>}
                    </span>
                    <small>{option.caption}</small>
                  </span>
                </button>
              })}
            </div>
            <div className="settings-rows">
              <SettingRow
                title="Text Size"
                description="Scale interface typography for high-DPI monitors or compact laptops."
              >
                <SegmentedControl
                  label="Text size"
                  value={settings.fontScale}
                  options={fontScaleOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings({ fontScale: value }, { key: 'settings:font-scale' })}
                />
              </SettingRow>
              <SettingRow
                title="Motion & Transitions"
                description="Follow your OS reduced-motion setting, or explicitly disable or enable animations."
              >
                <SegmentedControl
                  label="Motion preference"
                  value={settings.reducedMotion}
                  options={motionOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings({ reducedMotion: value }, { key: 'settings:motion' })}
                />
              </SettingRow>
            </div>
          </section>
        </>}

        {section === 'workspace' && <>
          <section className="settings-card card">
            <div className="settings-card-header">
              <h2>Workspace Defaults</h2>
              <p className="muted">Configure where BranchTrace opens and how the Projects view filters and highlights activity.</p>
            </div>
            <div className="settings-rows">
              <SettingRow
                title="Startup View"
                description="Choose which page opens automatically when BranchTrace launches."
              >
                <SegmentedControl
                  label="Startup view"
                  value={settings.defaultStartupView}
                  options={startupViewOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings({ defaultStartupView: value }, { key: 'settings:startup-view' })}
                />
              </SettingRow>
              <SettingRow
                title="Default Project Filter"
                description="Initial filter applied when opening the Projects tree."
              >
                <SegmentedControl
                  label="Default project filter"
                  value={settings.defaultProjectFilter}
                  options={defaultFilterOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings({ defaultProjectFilter: value }, { key: 'settings:project-filter' })}
                />
              </SettingRow>
              <SettingRow
                title="Inactivity Threshold"
                description="Mark active projects as inactive in both the Inactive filter and Project Details panel after this many quiet days."
              >
                <SegmentedControl
                  label="Inactivity threshold"
                  value={String(settings.inactiveThresholdDays)}
                  options={inactiveDaysOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings({ inactiveThresholdDays: Number(value) as InactiveThresholdDays }, { key: 'settings:inactive-days' })}
                />
              </SettingRow>
              <SettingRow
                title="Activity Heatmap Window"
                description="Number of recent days shown in each project row's inline activity strip and the Project Details panel."
              >
                <SegmentedControl
                  label="Activity heatmap window"
                  value={String(settings.activityTimelineDays)}
                  options={timelineWindowOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings({ activityTimelineDays: Number(value) as ActivityTimelineDays }, { key: 'settings:timeline-days' })}
                />
              </SettingRow>
            </div>
          </section>
        </>}

        {section === 'calendar' && <>
          <section className="settings-card card">
            <div className="settings-card-header">
              <h2>Calendar & Date Format</h2>
              <p className="muted">Control how weeks, dates, reminders, and range summaries are structured across Calendar views.</p>
            </div>
            <div className="settings-rows">
              <SettingRow
                title="Week Starts On"
                description="Applies to the Month grid, Project progress calendar modal, and the This Week summary preset."
              >
                <SegmentedControl
                  label="Week starts on"
                  value={settings.weekStartDay}
                  options={weekStartOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings(
                    { weekStartDay: value },
                    { key: 'settings:week-start', invalidate: CALENDAR_PREF_KEYS, successMessage: `Week now starts on ${value === 'sunday' ? 'Sunday' : 'Monday'}` },
                  )}
                />
              </SettingRow>
              <SettingRow
                title="Date Display Format"
                description="Choose how dates appear in the topbar, project details, calendar panels, and Trash."
              >
                <SegmentedControl
                  label="Date display format"
                  value={settings.dateFormat}
                  options={dateFormatOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings({ dateFormat: value }, { key: 'settings:date-format' })}
                />
              </SettingRow>
              <SettingRow
                title="Time Zone"
                description="Controls which date counts as Today, overdue and auto-archive cutoffs, and UTC timestamp display. Existing calendar dates are never rewritten."
              >
                <div className="tz-control-group">
                  <div className="tz-current-summary">
                    <span className="tz-current-label">
                      <GlobeIcon size={13} />
                      <span>
                        {settings.timeZone === SYSTEM_TIME_ZONE
                          ? `System (${effectiveTimeZoneLabel})`
                          : effectiveTimeZoneLabel}
                      </span>
                    </span>
                    <small className="muted tabular-nums">Now: {currentTimePreview}</small>
                  </div>
                  <div className="tz-control-actions">
                    {settings.timeZone !== SYSTEM_TIME_ZONE && <button
                      type="button"
                      className="ghost-button btn-sm"
                      disabled={settingsBusy}
                      onClick={() => void onUpdateSettings(
                        { timeZone: SYSTEM_TIME_ZONE },
                        {
                          key: 'settings:time-zone',
                          invalidate: ALL_QUERY_KEYS,
                          successMessage: 'Time zone reset to System Default',
                        },
                      )}
                    >Use System</button>}
                    <button
                      type="button"
                      className="secondary-button btn-sm"
                      disabled={settingsBusy}
                      onClick={() => setTimeZonePickerOpen(true)}
                    >Change…</button>
                  </div>
                </div>
              </SettingRow>
              <SettingRow
                title="Month Reminder Display"
                description="Choose whether month cells show scheduled dates, actual completion dates, or both."
              >
                <SegmentedControl
                  label="Month reminder display"
                  value={settings.defaultMonthDisplayMode}
                  options={monthDisplayOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings({ defaultMonthDisplayMode: value }, { key: 'settings:month-display' })}
                />
              </SettingRow>
              <SettingRow
                title="Default Summary Range"
                description="Initial date span when opening Calendar Summary."
              >
                <SegmentedControl
                  label="Default summary range"
                  value={settings.defaultRangePreset}
                  options={rangePresetOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings({ defaultRangePreset: value }, { key: 'settings:range-preset' })}
                />
              </SettingRow>
              <SettingRow
                title="Default Summary Breakdown"
                description="Aggregate range activity by project or inspect day-by-day cards."
              >
                <SegmentedControl
                  label="Default summary breakdown"
                  value={settings.defaultRangeBreakdown}
                  options={rangeBreakdownOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings({ defaultRangeBreakdown: value }, { key: 'settings:range-breakdown' })}
                />
              </SettingRow>
              <SettingRow
                title="Hide Empty Days in By-Day Timeline"
                description="Only show dates with activity (plus today) when viewing Summary by day."
              >
                <ToggleSwitch
                  checked={settings.rangeHideEmptyDays}
                  disabled={settingsBusy}
                  label="Hide empty days in by-day timeline"
                  onChange={(checked) => void onUpdateSettings({ rangeHideEmptyDays: checked }, { key: 'settings:range-hide-empty' })}
                />
              </SettingRow>
              <SettingRow
                title="Expand Overdue Reminders Banner by Default"
                description="Show the full overdue reminders list automatically instead of the single-row strip."
              >
                <ToggleSwitch
                  checked={settings.overdueBannerDefaultExpanded}
                  disabled={settingsBusy}
                  label="Expand overdue reminders banner by default"
                  onChange={(checked) => void onUpdateSettings({ overdueBannerDefaultExpanded: checked }, { key: 'settings:overdue-banner' })}
                />
              </SettingRow>
            </div>
          </section>
        </>}

        {section === 'interaction' && <>
          <section className="settings-card card">
            <div className="settings-card-header">
              <h2>Interaction & Maintenance</h2>
              <p className="muted">Tune keyboard ergonomics, Undo toast timing, and Trash retention.</p>
            </div>
            <div className="settings-rows">
              <SettingRow
                title="Single-Key Shortcuts"
                description="Allow bare keys (1, 2, 3, P, N, M, S, T, ←/→) when no text field is focused. Modifier shortcuts (⌘/Ctrl+K, ⌘/Ctrl+N, ⌘/Ctrl+,) always remain active."
              >
                <ToggleSwitch
                  checked={settings.singleKeyShortcuts}
                  disabled={settingsBusy}
                  label="Enable single-key shortcuts"
                  onChange={(checked) => void onUpdateSettings({ singleKeyShortcuts: checked }, { key: 'settings:single-key' })}
                />
              </SettingRow>
              <SettingRow
                title="Undo Notification Duration"
                description="How long action notifications with an Undo button remain visible before auto-dismissing."
              >
                <SegmentedControl
                  label="Undo notification duration"
                  value={String(settings.undoToastDurationMs)}
                  options={undoDurationOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings({ undoToastDurationMs: Number(value) as UndoToastDurationMs }, { key: 'settings:undo-duration' })}
                />
              </SettingRow>
              <SettingRow
                title="Completed Project Auto-Archive"
                description="Automatically archive completed projects and subprojects older than the selected age on app launch. Archived projects stay hidden from Projects while preserving full Calendar history. Completed parents with active or newer subprojects are kept visible."
              >
                <SegmentedControl
                  label="Completed project auto-archive"
                  value={String(settings.completedProjectAutoArchiveDays)}
                  options={completedArchiveOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings(
                    { completedProjectAutoArchiveDays: Number(value) as CompletedAutoArchiveDays },
                    { key: 'settings:completed-archive', invalidate: [...SETTINGS_KEYS, 'completedArchivePreview'] },
                  )}
                />
              </SettingRow>
              <SettingRow
                title="Trash Auto-Cleanup"
                description="Automatically permanently delete Trash entries older than the selected age on future app launches."
              >
                <SegmentedControl
                  label="Trash auto-cleanup"
                  value={String(settings.trashAutoCleanDays)}
                  options={trashCleanOptions}
                  disabled={settingsBusy}
                  onChange={(value) => void onUpdateSettings(
                    { trashAutoCleanDays: Number(value) as TrashAutoCleanDays },
                    { key: 'settings:trash-clean', invalidate: [...SETTINGS_KEYS, 'trashPurgePreview'] },
                  )}
                />
              </SettingRow>
            </div>

            {settings.completedProjectAutoArchiveDays > 0 && completedArchivePreviewQuery.data && completedArchivePreviewQuery.data.eligibleProjectCount > 0 && <div className="settings-callout">
              <div className="settings-callout-text">
                <strong>
                  {completedArchivePreviewQuery.data.eligibleProjectCount} completed {completedArchivePreviewQuery.data.eligibleProjectCount === 1 ? 'project' : 'projects'} ready to archive
                </strong>
                <p className="muted">
                  Completed on or before {formatFullDate(completedArchivePreviewQuery.data.cutoffDate, settings.dateFormat)} ({completedArchivePreviewQuery.data.eligibleRootCount} top-level, {completedArchivePreviewQuery.data.eligibleSubprojectCount} {completedArchivePreviewQuery.data.eligibleSubprojectCount === 1 ? 'subproject' : 'subprojects'}).
                  {completedArchivePreviewQuery.data.protectedParentCount > 0 && ` ${completedArchivePreviewQuery.data.protectedParentCount} completed ${completedArchivePreviewQuery.data.protectedParentCount === 1 ? 'parent is' : 'parents are'} kept visible due to active or recent subprojects.`}
                  {' '}They will be archived on next launch, or you can archive them now.
                </p>
              </div>
              <button
                type="button"
                className="secondary-button btn-sm"
                disabled={pendingKey === 'projects:auto-archive'}
                onClick={() => setConfirmArchiveCompleted(true)}
              >
                <ArchiveIcon size={13} />
                <span>Archive Eligible Now</span>
              </button>
            </div>}

            {settings.completedProjectAutoArchiveDays > 0
              && completedArchivePreviewQuery.data
              && completedArchivePreviewQuery.data.eligibleProjectCount === 0
              && completedArchivePreviewQuery.data.protectedParentCount > 0 && <div className="settings-callout">
              <div className="settings-callout-text">
                <strong>No projects ready to auto-archive right now</strong>
                <p className="muted">
                  {completedArchivePreviewQuery.data.protectedParentCount} completed {completedArchivePreviewQuery.data.protectedParentCount === 1 ? 'parent older' : 'parents older'} than {settings.completedProjectAutoArchiveDays} days {completedArchivePreviewQuery.data.protectedParentCount === 1 ? 'is' : 'are'} kept visible because they still contain active, canceled, recent, or pinned subprojects.
                </p>
              </div>
            </div>}

            {settings.trashAutoCleanDays > 0 && purgePreviewQuery.data && purgePreviewQuery.data.totalExpiredEntries > 0 && <div className="settings-callout">
              <div className="settings-callout-text">
                <strong>
                  {purgePreviewQuery.data.totalExpiredEntries} expired {purgePreviewQuery.data.totalExpiredEntries === 1 ? 'entry' : 'entries'} in Trash
                </strong>
                <p className="muted">
                  Older than {settings.trashAutoCleanDays} days ({purgePreviewQuery.data.expiredProjectEntries} project, {purgePreviewQuery.data.expiredReminderEntries} reminder). They will be cleaned on next launch, or you can clean them now.
                </p>
              </div>
              <button
                type="button"
                className="secondary-button btn-sm danger-text"
                disabled={pendingKey === 'trash:purge-expired'}
                onClick={() => setConfirmPurgeTrash(true)}
              >Clean Expired Now</button>
            </div>}
          </section>

          <section className="settings-card card">
            <div className="settings-card-header">
              <h2 className="heading-with-icon"><KeyboardIcon size={16} />Keyboard Shortcuts</h2>
              <p className="muted">Quick navigation and editing commands when no text field is focused.</p>
            </div>
            <div className="shortcut-list">
              {shortcuts.map((item) => <div key={item.label} className={`shortcut-row ${item.singleKey && !settings.singleKeyShortcuts ? 'is-muted' : ''}`}>
                <span className="shortcut-label">
                  {item.label}
                  {item.singleKey && !settings.singleKeyShortcuts && <span className="shortcut-disabled-tag">Disabled</span>}
                </span>
                <span className="shortcut-keys">{item.keys.map((key) => <kbd key={key}>{key}</kbd>)}</span>
              </div>)}
            </div>
          </section>
        </>}

        {section === 'storage' && <>
          <section className="settings-card card">
            <div className="settings-card-header">
              <h2 className="heading-with-icon"><DatabaseIcon size={16} />Local Database</h2>
              <p className="muted">BranchTrace stores all projects, progress history, reminders, and settings in a single local SQLite file.</p>
            </div>

            {storageQuery.isError && <LoadError error={storageQuery.error} retry={() => void storageQuery.refetch()} />}

            {storageQuery.isLoading ? <div className="loading-state">Loading storage details…</div> : storageQuery.data && <>
              <div className="storage-path-box">
                <code className="storage-path-code" title={storageQuery.data.dbPath}>{storageQuery.data.dbPath}</code>
                <div className="storage-path-actions">
                  <button type="button" className="secondary-button btn-sm" onClick={() => void copyDbPath(storageQuery.data!.dbPath)}>
                    {copiedPath ? <CheckIcon size={13} strokeWidth={2.4} /> : <CopyIcon size={13} />}
                    <span>{copiedPath ? 'Copied' : 'Copy Path'}</span>
                  </button>
                  {runtime.isDesktop && <button
                    type="button"
                    className="secondary-button btn-sm"
                    disabled={pendingKey === 'storage:open-folder'}
                    onClick={() => void onAction(() => api.openDataFolder(), undefined, { key: 'storage:open-folder', invalidate: [], keepNotice: true })}
                  >
                    <FolderOpenIcon size={13} />
                    <span>Open Folder</span>
                  </button>}
                </div>
              </div>

              <div className="storage-stats-grid">
                <div className="storage-stat">
                  <strong className="tabular-nums">{formatByteSize(storageQuery.data.dbSizeBytes)}</strong>
                  <span>Database Size</span>
                </div>
                <div className="storage-stat">
                  <strong className="tabular-nums">{storageQuery.data.projectCount}</strong>
                  <span>
                    Projects ({storageQuery.data.activeProjectCount} active
                    {storageQuery.data.archivedProjectCount > 0 ? ` · ${storageQuery.data.archivedProjectCount} archived` : ''})
                  </span>
                </div>
                <div className="storage-stat">
                  <strong className="tabular-nums">{storageQuery.data.progressRecordCount}</strong>
                  <span>Progress Logs</span>
                </div>
                <div className="storage-stat">
                  <strong className="tabular-nums">{storageQuery.data.reminderCount}</strong>
                  <span>Reminders</span>
                </div>
                <div className="storage-stat">
                  <strong className="tabular-nums">{storageQuery.data.planEntryCount}</strong>
                  <span>Daily Plans</span>
                </div>
                <div className="storage-stat">
                  <strong className="tabular-nums">{storageQuery.data.trashCount}</strong>
                  <span>Trash Entries</span>
                </div>
                <div className="storage-stat">
                  <strong className="tabular-nums">v{storageQuery.data.schemaVersion}</strong>
                  <span>Schema Version</span>
                </div>
              </div>
            </>}
          </section>

          <section className="settings-card card">
            <div className="settings-card-header">
              <h2>Backup & Restore</h2>
              <p className="muted">Export portable JSON backups or create WAL-safe SQLite snapshots. Restoring a JSON backup automatically saves a safety copy first.</p>
            </div>

            <div className="settings-rows">
              <SettingRow
                title="Export JSON Backup"
                description="Download a readable snapshot of all projects, progress records, reminders, Trash, and settings."
              >
                <button
                  type="button"
                  className="secondary-button btn-sm"
                  disabled={pendingKey === 'storage:export-json'}
                  onClick={handleExportJson}
                >
                  <DownloadIcon size={13} />
                  <span>Export JSON</span>
                </button>
              </SettingRow>

              <SettingRow
                title="Save SQLite Snapshot"
                description={runtime.isDesktop
                  ? 'Write a standalone, WAL-checkpointed .sqlite3 snapshot into your local backups folder using SQLite VACUUM INTO.'
                  : 'Available in the installed desktop app. Use JSON Export in web preview.'}
              >
                <button
                  type="button"
                  className="secondary-button btn-sm"
                  disabled={!runtime.isDesktop || pendingKey === 'storage:sqlite-backup'}
                  onClick={handleCreateSqliteBackup}
                >
                  <DatabaseIcon size={13} />
                  <span>{pendingKey === 'storage:sqlite-backup' ? 'Saving…' : 'Save Snapshot'}</span>
                </button>
              </SettingRow>

              <SettingRow
                title="Import JSON Backup"
                description="Replace current data from a BranchTrace JSON backup file after validation and confirmation."
              >
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    className="sr-only-input"
                    aria-label="Choose JSON backup file"
                    onChange={(event) => void handleFileSelected(event)}
                  />
                  <button
                    type="button"
                    className="secondary-button btn-sm"
                    disabled={pendingKey === 'storage:import-json'}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <UploadIcon size={13} />
                    <span>Choose File…</span>
                  </button>
                </>
              </SettingRow>
            </div>

            {lastSqliteBackup && <div className="settings-callout">
              <div className="settings-callout-text">
                <strong>Snapshot saved ({formatByteSize(lastSqliteBackup.sizeBytes)})</strong>
                <code className="storage-path-inline">{lastSqliteBackup.path}</code>
              </div>
              {runtime.isDesktop && <button
                type="button"
                className="secondary-button btn-sm"
                onClick={() => void onAction(() => api.openDataFolder('backups'), undefined, { key: 'storage:open-backups', invalidate: [], keepNotice: true })}
              >
                <FolderOpenIcon size={13} />
                <span>Open Backups</span>
              </button>}
            </div>}

            {importParseError && <div className="update-banner update-banner-error" role="alert">
              <span>{importParseError}</span>
            </div>}
          </section>

          <section className="settings-card card">
            <div className="settings-card-header">
              <h2>Reset Preferences</h2>
              <p className="muted">Restore appearance, workspace, calendar, and interaction settings to factory defaults. Your projects, progress history, and reminders are never modified.</p>
            </div>
            <div>
              <button
                type="button"
                className="secondary-button btn-sm"
                disabled={settingsBusy}
                onClick={() => setConfirmResetPrefs(true)}
              >
                <RotateCcwIcon size={13} />
                <span>Reset Preferences to Defaults</span>
              </button>
            </div>
          </section>
        </>}

        {section === 'updates' && <>
          <section className="settings-card card">
            <div className="settings-card-header">
              <h2 className="heading-with-icon"><DownloadIcon size={16} />Software Updates</h2>
              <p className="muted">Check GitHub Releases for signed BranchTrace updates. On Debian/Ubuntu, installing a .deb update prompts for system authentication via dpkg.</p>
            </div>

            <div className="settings-rows">
              <SettingRow
                title="Check for Updates on Startup"
                description="Automatically check GitHub Releases shortly after launch. Turn off for strictly offline operation."
              >
                <ToggleSwitch
                  checked={settings.autoCheckUpdates}
                  disabled={settingsBusy}
                  label="Check for updates automatically on startup"
                  onChange={(checked) => void onUpdateSettings({ autoCheckUpdates: checked }, { key: 'settings:auto-update' })}
                />
              </SettingRow>
            </div>

            <div className="update-status-row">
              <div className="update-version-meta">
                <div className="update-version-line">
                  <strong>BranchTrace v{runtime.version}</strong>
                  <span className="meta-pill">{bundleLabel}</span>
                </div>
                <p className="muted update-caption">
                  {!runtime.isDesktop
                    ? 'In-app updates are available in the installed desktop app.'
                    : !runtime.canAutoUpdate
                      ? 'Install BranchTrace from a signed .deb package to enable one-click dpkg updates.'
                      : state.status === 'checking'
                        ? 'Checking GitHub Releases for a newer signed package…'
                        : state.status === 'up-to-date'
                          ? 'You are running the latest published version.'
                          : state.status === 'available'
                            ? `Version v${state.update.version} is ready to download and install.`
                            : state.status === 'downloading'
                              ? `Downloading BranchTrace v${state.update.version}…`
                              : state.status === 'installing'
                                ? 'Installing .deb package via dpkg… Approve the system password prompt to continue.'
                                : state.status === 'installed'
                                  ? `BranchTrace v${state.update.version} has been installed via dpkg.`
                                  : 'Updates are checked against signed GitHub Releases manifests.'}
                </p>
              </div>
              <button
                type="button"
                className="secondary-button"
                disabled={!canCheckNow}
                onClick={() => void updater.checkForUpdates()}
              >
                <RefreshCwIcon size={14} className={state.status === 'checking' ? 'spin-icon' : undefined} />
                <span>{state.status === 'checking' ? 'Checking…' : 'Check for Updates'}</span>
              </button>
            </div>

            {updateDetail && state.status !== 'installed' && <div className="update-panel">
              <div className="update-panel-head">
                <div className="update-panel-title">
                  <span className="ui-badge tone-primary">New version</span>
                  <strong>v{updateDetail.version}</strong>
                  {formattedUpdateDate && <span className="muted">Released {formattedUpdateDate}</span>}
                </div>
                {(state.status === 'available' || state.status === 'error') && <button
                  type="button"
                  className="primary-button btn-sm"
                  disabled={!runtime.canAutoUpdate || updateBusy}
                  onClick={() => void updater.installUpdate()}
                >
                  <DownloadIcon size={14} />
                  <span>{state.status === 'error' ? 'Retry Install' : 'Download & Install'}</span>
                </button>}
              </div>

              {updateDetail.body && <pre className="update-notes">{updateDetail.body}</pre>}

              {state.status === 'downloading' && <div className="update-progress-block" aria-live="polite">
                <div className="update-progress-meta">
                  <span>{formatByteSize(state.progress.downloadedBytes)}{state.progress.totalBytes !== null ? ` / ${formatByteSize(state.progress.totalBytes)}` : ''}</span>
                  {state.progress.percent !== null && <span>{state.progress.percent}%</span>}
                </div>
                <div
                  className="update-progress-track"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={state.progress.percent ?? undefined}
                >
                  <div
                    className={`update-progress-fill ${state.progress.percent === null ? 'indeterminate' : ''}`}
                    style={state.progress.percent !== null ? { width: `${state.progress.percent}%` } : undefined}
                  />
                </div>
              </div>}

              {state.status === 'installing' && <p className="update-installing-note" role="status">
                Verifying signature and installing the .deb package with dpkg… Your local SQLite database is preserved.
              </p>}
            </div>}

            {state.status === 'installed' && <div className="update-banner update-banner-success" role="status">
              <div>
                <strong>Update v{state.update.version} installed</strong>
                <p className="muted">Restart BranchTrace to cleanly flush your SQLite database and launch the new version.</p>
              </div>
              <button type="button" className="primary-button btn-sm" onClick={() => void updater.relaunch()}>
                Restart Now
              </button>
            </div>}

            {state.status === 'error' && <div className="update-banner update-banner-error" role="alert">
              <span>{state.message}</span>
            </div>}
          </section>

          <section className="settings-card card about-card">
            <div className="about-header">
              <span className="brand-mark about-mark" aria-hidden="true"><BranchNodeIcon size={20} /></span>
              <div>
                <h2>BranchTrace</h2>
                <p className="muted">Track progress, not just completion — organize long-term goals as project trees.</p>
              </div>
            </div>
            <div className="about-badges">
              <span className="meta-pill">v{runtime.version}</span>
              <span className="meta-pill">{bundleLabel}</span>
              <span className="meta-pill">Offline-first</span>
              <span className="meta-pill">SQLite Transactions</span>
            </div>
          </section>
        </>}
      </div>
    </div>

    {confirmArchiveCompleted && completedArchivePreviewQuery.data && <ConfirmDialog
      title="Archive Eligible Completed Projects"
      description={`Archive ${completedArchivePreviewQuery.data.eligibleProjectCount} completed ${completedArchivePreviewQuery.data.eligibleProjectCount === 1 ? 'project' : 'projects'} finished on or before ${formatFullDate(completedArchivePreviewQuery.data.cutoffDate, settings.dateFormat)} (${completedArchivePreviewQuery.data.eligibleRootCount} top-level, ${completedArchivePreviewQuery.data.eligibleSubprojectCount} ${completedArchivePreviewQuery.data.eligibleSubprojectCount === 1 ? 'subproject' : 'subprojects'})? Archived projects stay hidden from the default Projects tree while keeping full Calendar history, and can be unarchived anytime.`}
      confirmLabel="Archive Now"
      onClose={() => setConfirmArchiveCompleted(false)}
      onConfirm={() => onAction(
        () => api.archiveExpiredCompletedProjects(settings.completedProjectAutoArchiveDays),
        (res) => `Archived ${res.archivedProjectCount} completed ${res.archivedProjectCount === 1 ? 'project' : 'projects'}`,
        { key: 'projects:auto-archive', invalidate: PROJECT_KEYS },
      )}
    />}

    {timeZonePickerOpen && <TimeZonePickerDialog
      currentValue={settings.timeZone}
      dateFormat={settings.dateFormat}
      systemTimeZoneId={settings.timeZone === SYSTEM_TIME_ZONE ? effectiveTimeZoneId : getSystemTimeZone()}
      busy={settingsBusy}
      onClose={() => setTimeZonePickerOpen(false)}
      onSelect={(nextTimeZone) => onUpdateSettings(
        { timeZone: nextTimeZone },
        {
          key: 'settings:time-zone',
          invalidate: ALL_QUERY_KEYS,
          successMessage: nextTimeZone === SYSTEM_TIME_ZONE
            ? 'Time zone set to System Default'
            : `Time zone set to ${nextTimeZone}`,
        },
      )}
    />}

    {confirmPurgeTrash && purgePreviewQuery.data && <ConfirmDialog
      title="Clean Expired Trash Entries"
      description={`Permanently delete ${purgePreviewQuery.data.totalExpiredEntries} Trash ${purgePreviewQuery.data.totalExpiredEntries === 1 ? 'entry' : 'entries'} older than ${settings.trashAutoCleanDays} days (${purgePreviewQuery.data.expiredProjectEntries} project, ${purgePreviewQuery.data.expiredReminderEntries} reminder)? This action cannot be undone.`}
      confirmLabel="Delete Permanently"
      onClose={() => setConfirmPurgeTrash(false)}
      onConfirm={() => onAction(
        () => api.purgeExpiredTrash(settings.trashAutoCleanDays),
        (res) => `Cleaned ${res.purgedEntryCount} expired ${res.purgedEntryCount === 1 ? 'entry' : 'entries'}`,
        { key: 'trash:purge-expired', invalidate: TRASH_KEYS },
      )}
    />}

    {confirmResetPrefs && <ConfirmDialog
      title="Reset Preferences to Defaults"
      description="Reset theme, accent color, density, startup view, calendar preferences, time zone, and interaction settings back to defaults? Your projects, progress history, and reminders will remain untouched."
      confirmLabel="Reset Preferences"
      onClose={() => setConfirmResetPrefs(false)}
      onConfirm={() => onAction(
        () => api.resetAppSettings(),
        'Preferences reset to defaults',
        { key: 'settings:reset', invalidate: ALL_QUERY_KEYS },
      )}
    />}

    {pendingImport && <ConfirmDialog
      title="Restore from JSON Backup"
      description={<>
        Restore from <strong>{pendingImport.fileName}</strong>? This replaces all current projects, progress history, reminders, Trash entries, and settings.
        {runtime.isDesktop && ' A pre-restore SQLite safety snapshot will be saved automatically first.'}
      </>}
      confirmLabel="Restore Backup"
      onClose={() => setPendingImport(null)}
      onConfirm={() => onAction(
        () => api.importJsonBackup(pendingImport.snapshot),
        (res) => `Restored ${res.projectCount} projects, ${res.progressRecordCount} progress logs, ${res.planEntryCount} daily plans, and ${res.reminderCount} reminders`,
        { key: 'storage:import-json', invalidate: ALL_QUERY_KEYS },
      )}
    >
      <div className="backup-preview-meta">
        <span>{pendingImport.snapshot.projects.length} projects</span>
        <span>{pendingImport.snapshot.progressRecords.length} progress logs</span>
        <span>{pendingImport.snapshot.dailyPlanEntries?.length ?? 0} daily plans</span>
        <span>{pendingImport.snapshot.reminders.length} reminders</span>
        <span>{pendingImport.snapshot.trashEntries.length} Trash entries</span>
      </div>
    </ConfirmDialog>}
  </section>
}

function SettingRow({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children: ReactNode
}) {
  return <div className="setting-row">
    <div className="setting-row-copy">
      <strong>{title}</strong>
      <p className="muted">{description}</p>
    </div>
    <div className="setting-row-control">
      {children}
    </div>
  </div>
}

function ToggleSwitch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean
  disabled?: boolean
  label: string
  onChange: (checked: boolean) => void
}) {
  return <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    className={`toggle-switch ${checked ? 'is-on' : ''}`}
    onClick={() => onChange(!checked)}
  >
    <span className="toggle-switch-thumb" aria-hidden="true" />
  </button>
}
