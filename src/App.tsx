import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'
import {
  BranchNodeIcon,
  CalendarDaysIcon,
  CloseIcon,
  KeyboardIcon,
  ListChecksIcon,
  SettingsIcon,
  TrashIcon,
} from './components/icons'
import { ProjectDetailPanel } from './components/ProjectDetailPanel'
import { AppErrorBoundary, errorMessage, LoadError, Tooltip } from './components/ui'
import type { ActionRunner, NoticeConfig } from './components/ui'
import { useAppUpdater } from './hooks/useAppUpdater'
import { useGlobalShortcut } from './hooks/useGlobalShortcut'
import {
  clearLegacyLocalPreferences,
  DEFAULT_APP_SETTINGS,
  loadBootVisualPreferences,
  loadLastVisitedView,
  readLegacyLocalPreferences,
  sanitizeAppSettings,
  saveBootVisualPreferences,
  saveLastVisitedView,
} from './preferences'
import { ALL_QUERY_KEYS, PROJECT_KEYS, SETTINGS_KEYS } from './query-keys'
import { buildRangePreset } from './range-summary'
import type { DateRangeBounds } from './range-summary'
import { SettingsProvider } from './SettingsContext'
import {
  formatTimeZoneDisplayLabel,
  getTimeZoneOffsetLabel,
  resolveEffectiveTimeZone,
  SYSTEM_TIME_ZONE,
} from './timezones'
import type { ApiError, AppSettings, AppSettingsPatch, ISODate } from './types'
import { formatFullDate, getWeekStart, todayIsoDate } from './ui-format'
import { CalendarView } from './views/CalendarView'
import type { CalendarMode } from './views/CalendarView'
import { ProjectView } from './views/ProjectView'
import { TodayView } from './views/TodayView'

const SettingsView = lazy(() => import('./views/SettingsView').then((module) => ({ default: module.SettingsView })))
const TrashView = lazy(() => import('./views/TrashView').then((module) => ({ default: module.TrashView })))
const ProgressCalendarModal = lazy(() => import('./modals/ProgressCalendarModal').then((module) => ({ default: module.ProgressCalendarModal })))
const ShortcutsModal = lazy(() => import('./components/ShortcutsModal').then((module) => ({ default: module.ShortcutsModal })))

function isStartupError(error: unknown): error is ApiError {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false
  const apiError = error as ApiError
  return apiError.code === 'MIGRATION_ERROR' || apiError.details?.startupError === true
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (failureCount, error) => !isStartupError(error) && failureCount < 1,
    },
  },
})

type View = 'project' | 'today' | 'calendar' | 'trash' | 'settings'

function AppShell() {
  const client = useQueryClient()
  const [bootVisual] = useState(() => loadBootVisualPreferences())
  const [view, setView] = useState<View>('project')
  const [planDate, setPlanDate] = useState<ISODate | null>(null)
  const [calendarMode, setCalendarMode] = useState<CalendarMode>('month')
  const [month, setMonth] = useState<string | null>(null)
  const [dateRange, setDateRange] = useState<DateRangeBounds | null>(null)
  const [trashKind, setTrashKind] = useState<'project' | 'reminder'>('project')
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
  const [calendarProjectId, setCalendarProjectId] = useState<string | null>(null)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [notice, setNotice] = useState<NoticeConfig | null>(null)
  const [noticePaused, setNoticePaused] = useState(false)
  const [pendingKey, setPendingKey] = useState<string | null>(null)
  const [focusCreateTick, setFocusCreateTick] = useState(0)
  const [focusSearchTick, setFocusSearchTick] = useState(0)
  const [focusCalendarCreateTick, setFocusCalendarCreateTick] = useState(0)
  const [focusTodayReminderTick, setFocusTodayReminderTick] = useState(0)
  const [addChildRequest, setAddChildRequest] = useState<{ parentId: string; tick: number } | null>(null)
  const [locateTarget, setLocateTarget] = useState<{ projectId: string; tick: number } | null>(null)
  const actionLock = useRef(false)
  const previousClock = useRef<{ today: string; weekStart: string; timeZoneId: string } | null>(null)
  const userNavigatedRef = useRef(false)
  const startupAppliedRef = useRef(false)
  const legacyMigratedRef = useRef(false)

  const clock = useQuery({ queryKey: ['clockContext'], queryFn: api.getClockContext, refetchInterval: 60_000 })
  const settingsQuery = useQuery({ queryKey: ['settings'], queryFn: api.getAppSettings })
  const effectiveSettings: AppSettings = useMemo(() => {
    if (settingsQuery.data) return sanitizeAppSettings(settingsQuery.data)
    return {
      ...DEFAULT_APP_SETTINGS,
      ...bootVisual,
    }
  }, [settingsQuery.data, bootVisual])

  const today = clock.data?.today ?? todayIsoDate(effectiveSettings.timeZone)
  const activePlanDate = planDate ?? today
  const projects = useQuery({ queryKey: ['projectTree'], queryFn: api.getProjectTree })
  const dailyPlan = useQuery({
    queryKey: ['dailyPlan', activePlanDate],
    queryFn: () => api.getDailyPlan(planDate ?? undefined),
    enabled: view === 'today',
  })
  const monthly = useQuery({
    queryKey: ['monthCalendar', month],
    queryFn: () => api.getMonthCalendar(month!),
    enabled: view === 'calendar' && calendarMode === 'month' && Boolean(month),
  })
  const dailyRange = useQuery({
    queryKey: ['dailyRange', dateRange?.startDate, dateRange?.endDate],
    queryFn: () => api.getDailyRange(dateRange!.startDate, dateRange!.endDate),
    enabled: view === 'calendar' && calendarMode === 'range' && Boolean(dateRange),
  })
  const trash = useQuery({ queryKey: ['trash', trashKind], queryFn: () => api.listTrash(trashKind), enabled: view === 'trash' })
  const detail = useQuery({ queryKey: ['projectDetail', selectedProjectId], queryFn: () => api.getProjectDetail(selectedProjectId!), enabled: Boolean(selectedProjectId) })

  const updater = useAppUpdater({
    autoCheck: settingsQuery.isSuccess ? effectiveSettings.autoCheckUpdates : false,
    onAvailable: (update) => {
      setNotice({
        message: `BranchTrace v${update.version} is available`,
        durationMs: 7000,
        action: {
          label: 'Review Update',
          onClick: () => {
            userNavigatedRef.current = true
            setView('settings')
          },
        },
      })
    },
  })

  // Apply visual tokens to document root immediately and cache for flicker-free startup.
  useEffect(() => {
    const root = document.documentElement
    root.dataset.density = effectiveSettings.displayDensity
    root.dataset.accent = effectiveSettings.accentColor
    root.dataset.fontScale = effectiveSettings.fontScale
    root.dataset.reducedMotion = effectiveSettings.reducedMotion
    if (settingsQuery.data) {
      saveBootVisualPreferences(effectiveSettings)
    }
  }, [effectiveSettings, settingsQuery.data])

  // Apply theme mode (System / Light / Dark).
  useEffect(() => {
    const mode = effectiveSettings.themeMode
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = mode === 'dark' || (mode === 'system' && media.matches)
      document.documentElement.classList.toggle('dark', dark)
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#121916' : '#f6f8f7')
    }
    apply()
    if (mode !== 'system') return
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [effectiveSettings.themeMode])

  // One-time migration of legacy localStorage UI preferences into SQLite app_settings.
  useEffect(() => {
    if (!settingsQuery.isSuccess || legacyMigratedRef.current) return
    legacyMigratedRef.current = true
    const legacyPatch = readLegacyLocalPreferences()
    if (!legacyPatch) return
    clearLegacyLocalPreferences()
    void api.updateAppSettings(legacyPatch)
      .then((updated) => {
        client.setQueryData(['settings'], updated)
      })
      .catch(() => undefined)
  }, [settingsQuery.isSuccess, client])

  // Apply configured default startup view once after settings load (if user hasn't navigated yet).
  useEffect(() => {
    if (!settingsQuery.isSuccess || startupAppliedRef.current) return
    startupAppliedRef.current = true
    if (userNavigatedRef.current) return
    const startup = effectiveSettings.defaultStartupView
    const resolved = startup === 'last' ? loadLastVisitedView() : startup
    if (resolved === 'today') {
      setPlanDate(null)
      setView('today')
    } else if (resolved === 'calendar-month') {
      setCalendarMode('month')
      setView('calendar')
    } else if (resolved === 'calendar-range') {
      setCalendarMode('range')
      setView('calendar')
    } else {
      setView('project')
    }
  }, [settingsQuery.isSuccess, effectiveSettings.defaultStartupView])

  // Record last visited primary view for the "Remember Last View" startup option.
  useEffect(() => {
    if (view === 'project') {
      saveLastVisitedView('project')
    } else if (view === 'today') {
      saveLastVisitedView('today')
    } else if (view === 'calendar') {
      saveLastVisitedView(calendarMode === 'range' ? 'calendar-range' : 'calendar-month')
    }
  }, [view, calendarMode])

  useEffect(() => {
    const current = clock.data
    if (!current) return
    const previous = previousClock.current
    previousClock.current = { today: current.today, weekStart: current.weekStart, timeZoneId: current.timeZoneId }
    const currentMonthKey = current.today.slice(0, 7)
    const defaultRange = buildRangePreset(effectiveSettings.defaultRangePreset, current.today, current.weekStart)
    if (!previous) {
      setMonth((currentMonth) => currentMonth ?? currentMonthKey)
      setDateRange((currentRange) => currentRange ?? defaultRange)
      return
    }
    if (previous.today !== current.today || previous.weekStart !== current.weekStart || previous.timeZoneId !== current.timeZoneId) {
      const previousMonthKey = previous.today.slice(0, 7)
      const previousDefaultRange = buildRangePreset(effectiveSettings.defaultRangePreset, previous.today, previous.weekStart)
      setMonth((currentMonth) => (!currentMonth || currentMonth === previousMonthKey ? currentMonthKey : currentMonth))
      setPlanDate((currentDate) => (currentDate === previous.today ? null : currentDate))
      setDateRange((currentRange) => (
        !currentRange
        || (currentRange.startDate === previousDefaultRange.startDate && currentRange.endDate === previousDefaultRange.endDate)
          ? defaultRange
          : currentRange
      ))
      const rollover = previous.timeZoneId === current.timeZoneId
        && current.today > previous.today
        && effectiveSettings.completedProjectAutoArchiveDays > 0
      const invalidateViews = () => Promise.all(
        ['projectTree', 'dailyWeek', 'dailyRange', 'monthCalendar', 'dailyPlan', 'projectDetail', 'projectProgressMonth', 'completedArchivePreview', 'storageInfo']
          .map((key) => client.invalidateQueries({ queryKey: [key] })),
      )
      if (rollover) {
        void api
          .archiveExpiredCompletedProjects(effectiveSettings.completedProjectAutoArchiveDays)
          .catch(() => undefined)
          .finally(() => {
            void Promise.all(PROJECT_KEYS.map((key) => client.invalidateQueries({ queryKey: [key] })))
          })
      }
      void invalidateViews()
    }
  }, [clock.data, client, effectiveSettings.defaultRangePreset, effectiveSettings.completedProjectAutoArchiveDays])

  useEffect(() => {
    const syncClock = () => {
      if (document.visibilityState === 'hidden') return
      void client.invalidateQueries({ queryKey: ['clockContext'] })
    }
    window.addEventListener('focus', syncClock)
    document.addEventListener('visibilitychange', syncClock)
    return () => {
      window.removeEventListener('focus', syncClock)
      document.removeEventListener('visibilitychange', syncClock)
    }
  }, [client])

  useEffect(() => {
    if (!notice || notice.error || noticePaused) return
    const timeoutMs = notice.action
      ? (notice.durationMs ?? effectiveSettings.undoToastDurationMs)
      : (notice.durationMs ?? 3500)
    const timeout = window.setTimeout(() => setNotice(null), timeoutMs)
    return () => window.clearTimeout(timeout)
  }, [notice, noticePaused, effectiveSettings.undoToastDurationMs])

  const openTodayView = useCallback(() => {
    userNavigatedRef.current = true
    setPlanDate(null)
    setView('today')
    void client
      .fetchQuery({ queryKey: ['clockContext'], queryFn: api.getClockContext, staleTime: 0 })
      .then(() => Promise.all([
        client.invalidateQueries({ queryKey: ['dailyPlan'] }),
        client.invalidateQueries({ queryKey: ['projectTree'] }),
      ]))
      .catch(() => undefined)
  }, [client])

  const openCalendarView = useCallback(() => {
    userNavigatedRef.current = true
    setCalendarMode('month')
    setView('calendar')
    void client
      .fetchQuery({ queryKey: ['clockContext'], queryFn: api.getClockContext, staleTime: 0 })
      .then((fresh) => {
        const freshMonth = fresh.today.slice(0, 7)
        setMonth((current) => current ?? freshMonth)
        setDateRange((current) => current ?? buildRangePreset(effectiveSettings.defaultRangePreset, fresh.today, fresh.weekStart))
        return Promise.all([
          client.invalidateQueries({ queryKey: ['monthCalendar'] }),
          client.invalidateQueries({ queryKey: ['dailyRange'] }),
          client.invalidateQueries({ queryKey: ['projectTree'] }),
        ])
      })
      .catch(() => {
        if (clock.data) {
          setMonth((current) => current ?? clock.data!.today.slice(0, 7))
          setDateRange((current) => current ?? buildRangePreset(effectiveSettings.defaultRangePreset, clock.data!.today, clock.data!.weekStart))
        }
      })
  }, [client, clock.data, effectiveSettings.defaultRangePreset])

  const locateProject = useCallback((projectId: string) => {
    userNavigatedRef.current = true
    setView('project')
    setSelectedProjectId(projectId)
    setLocateTarget({ projectId, tick: Date.now() })
  }, [])

  const startAddChildFromPanel = useCallback((parentId: string) => {
    userNavigatedRef.current = true
    setView('project')
    setAddChildRequest({ parentId, tick: Date.now() })
  }, [])

  useGlobalShortcut((event) => {
    const mod = event.ctrlKey || event.metaKey
    const lower = event.key.toLowerCase()
    const allowSingleKey = effectiveSettings.singleKeyShortcuts

    if (!mod && !event.altKey && event.key === '?') {
      event.preventDefault()
      setShortcutsOpen(true)
      return
    }
    if (mod && !event.altKey && !event.shiftKey && event.key === ',') {
      event.preventDefault()
      userNavigatedRef.current = true
      setView('settings')
      return
    }
    if (mod && !event.altKey && !event.shiftKey && (lower === 'k' || lower === 'f')) {
      event.preventDefault()
      userNavigatedRef.current = true
      setView('project')
      setFocusSearchTick((tick) => tick + 1)
      return
    }
    if (mod && !event.altKey && !event.shiftKey && lower === 'n') {
      event.preventDefault()
      if (view === 'calendar') {
        setFocusCalendarCreateTick((tick) => tick + 1)
      } else if (view === 'today') {
        setFocusTodayReminderTick((tick) => tick + 1)
      } else {
        userNavigatedRef.current = true
        setView('project')
        setFocusCreateTick((tick) => tick + 1)
      }
      return
    }
    if (!event.altKey && !event.shiftKey && (event.key === '1' || event.key === '2' || event.key === '3')) {
      if (!mod && !allowSingleKey) return
      event.preventDefault()
      if (event.key === '1') {
        userNavigatedRef.current = true
        setView('project')
      } else if (event.key === '2') {
        openTodayView()
      } else {
        openCalendarView()
      }
      return
    }
    if (allowSingleKey && !mod && !event.altKey && !event.shiftKey && lower === 'n') {
      event.preventDefault()
      if (view === 'calendar') {
        setFocusCalendarCreateTick((tick) => tick + 1)
      } else if (view === 'today') {
        setFocusTodayReminderTick((tick) => tick + 1)
      } else {
        userNavigatedRef.current = true
        setView('project')
        setFocusCreateTick((tick) => tick + 1)
      }
    }
  }, { allowModifiers: true })

  const invalidateKeys = useCallback((keys: readonly string[]) => Promise.all(
    keys.map((key) => client.invalidateQueries({ queryKey: [key] }, { throwOnError: true })),
  ), [client])

  const perform: ActionRunner = useCallback(async (action, success, options) => {
    if (actionLock.current) return { ok: false, message: 'Another action is in progress. Please wait.' }
    actionLock.current = true
    setPendingKey(options?.key ?? 'global')
    if (!options?.keepNotice) {
      setNotice(null)
      setNoticePaused(false)
    }
    const keys = options?.invalidate ?? ALL_QUERY_KEYS
    try {
      let data: Awaited<ReturnType<typeof action>>
      try {
        data = await action()
      } catch (error) {
        const message = errorMessage(error)
        setNotice({ message, error: true })
        await invalidateKeys(ALL_QUERY_KEYS).catch(() => undefined)
        return { ok: false, message }
      }
      try {
        await invalidateKeys(keys)
        if (success) {
          const resolved = typeof success === 'function' ? success(data) : success
          if (typeof resolved === 'string') setNotice({ message: resolved })
          else if (resolved) setNotice(resolved)
        }
      } catch {
        setNotice({ message: 'Saved, but refreshing the view failed. Please reopen this page.', error: true })
      }
      return { ok: true, data }
    } finally {
      actionLock.current = false
      setPendingKey(null)
    }
  }, [invalidateKeys])

  const updateSettings = useCallback(async (
    patch: AppSettingsPatch,
    options?: {
      successMessage?: string
      invalidate?: readonly string[]
      keepNotice?: boolean
      key?: string
    },
  ) => {
    const result = await perform(
      () => api.updateAppSettings(patch),
      options?.successMessage,
      {
        key: options?.key ?? 'settings:update',
        invalidate: options?.invalidate ?? SETTINGS_KEYS,
        keepNotice: options?.keepNotice ?? !options?.successMessage,
      },
    )
    if (result.ok && patch.defaultRangePreset && clock.data) {
      setDateRange(buildRangePreset(patch.defaultRangePreset, clock.data.today, clock.data.weekStart))
    }
  }, [perform, clock.data])

  const settingsContextValue = useMemo(
    () => ({ settings: effectiveSettings, updateSettings }),
    [effectiveSettings, updateSettings],
  )

  const startupError = ([projects.error, settingsQuery.error, dailyPlan.error, monthly.error, dailyRange.error, trash.error] as unknown[]).find(isStartupError)
  if (startupError) {
    return <StartupErrorView error={startupError} />
  }

  const projectList = projects.data ?? []
  const currentWeekStart = clock.data?.weekStart ?? getWeekStart(today, effectiveSettings.weekStartDay)
  const currentMonth = today.slice(0, 7)
  const effectiveRange = dateRange ?? buildRangePreset(effectiveSettings.defaultRangePreset, today, currentWeekStart)
  const calendarProject = projectList.find((project) => project.id === calendarProjectId)
  const effectiveTimeZoneId = clock.data?.timeZoneId ?? resolveEffectiveTimeZone(effectiveSettings.timeZone)
  const effectiveTimeZoneOffset = clock.data?.timeZoneOffset ?? getTimeZoneOffsetLabel(effectiveTimeZoneId)
  const effectiveTimeZoneLabel = clock.data?.timeZoneLabel ?? formatTimeZoneDisplayLabel(effectiveTimeZoneId, effectiveTimeZoneOffset)
  const todayTitle = effectiveSettings.timeZone === SYSTEM_TIME_ZONE
    ? `Today: ${today} · System (${effectiveTimeZoneLabel})`
    : `Today: ${today} · ${effectiveTimeZoneLabel}`

  return <SettingsProvider value={settingsContextValue}>
    <div className={`app-shell ${view === 'calendar' ? 'view-calendar' : ''}`}>
      <header className="topbar">
        <div className="brand-block">
          <span className="brand-mark" aria-hidden="true"><BranchNodeIcon size={15} /></span>
          <span className="brand-name">BranchTrace</span>
        </div>
        <nav className="main-nav" aria-label="Primary views">
          <Tooltip content="Projects" shortcut={effectiveSettings.singleKeyShortcuts ? '1' : '⌘/Ctrl+1'} side="bottom">
            <button
              type="button"
              data-focus-fallback
              className={`nav-item ${view === 'project' ? 'active' : ''}`}
              aria-current={view === 'project' ? 'page' : undefined}
              onClick={() => { userNavigatedRef.current = true; setView('project') }}
            >
              <BranchNodeIcon size={15} /><span>Projects</span>
            </button>
          </Tooltip>
          <Tooltip content="Today's Daily Plan" shortcut={effectiveSettings.singleKeyShortcuts ? '2' : '⌘/Ctrl+2'} side="bottom">
            <button
              type="button"
              className={`nav-item ${view === 'today' ? 'active' : ''}`}
              aria-current={view === 'today' ? 'page' : undefined}
              onClick={openTodayView}
            >
              <ListChecksIcon size={15} /><span>Today</span>
            </button>
          </Tooltip>
          <Tooltip content="Calendar & Summary" shortcut={effectiveSettings.singleKeyShortcuts ? '3' : '⌘/Ctrl+3'} side="bottom">
            <button
              type="button"
              className={`nav-item ${view === 'calendar' ? 'active' : ''}`}
              aria-current={view === 'calendar' ? 'page' : undefined}
              onClick={openCalendarView}
            >
              <CalendarDaysIcon size={15} /><span>Calendar</span>
            </button>
          </Tooltip>
        </nav>
        <div className="top-actions">
          <Tooltip content={todayTitle} side="bottom">
            <time className="today-text" dateTime={today}>
              <span>{formatFullDate(today, effectiveSettings.dateFormat)}</span>
              <span className="today-tz" aria-label={`Time zone ${effectiveTimeZoneLabel}`}>{effectiveTimeZoneOffset}</span>
            </time>
          </Tooltip>
          <span className="top-divider" aria-hidden="true" />
          <div className="utility-nav" role="group" aria-label="Utilities">
            <Tooltip content="Keyboard Shortcuts" shortcut="?" side="bottom">
              <button
                type="button"
                className={`utility-button ${shortcutsOpen ? 'active' : ''}`}
                aria-label="Keyboard shortcuts"
                aria-expanded={shortcutsOpen}
                onClick={() => setShortcutsOpen(true)}
              ><KeyboardIcon size={16} /></button>
            </Tooltip>
            <Tooltip content="Trash" side="bottom">
              <button
                type="button"
                className={`utility-button ${view === 'trash' ? 'active' : ''}`}
                aria-label="Trash"
                aria-current={view === 'trash' ? 'page' : undefined}
                onClick={() => { userNavigatedRef.current = true; setView('trash') }}
              ><TrashIcon size={16} /></button>
            </Tooltip>
            <Tooltip content={updater.hasUpdateAvailable ? 'Settings — Update available' : 'Settings'} shortcut="⌘/Ctrl+," side="bottom">
              <button
                type="button"
                className={`utility-button ${view === 'settings' ? 'active' : ''}`}
                aria-label={updater.hasUpdateAvailable ? 'Settings (update available)' : 'Settings'}
                aria-current={view === 'settings' ? 'page' : undefined}
                onClick={() => { userNavigatedRef.current = true; setView('settings') }}
              >
                <SettingsIcon size={16} />
                {updater.hasUpdateAvailable && <span className="utility-badge-dot" aria-hidden="true" />}
              </button>
            </Tooltip>
          </div>
        </div>
      </header>

      {notice && createPortal(<div
        className={`notice ${notice.error ? 'notice-error' : ''}`}
        role={notice.error ? 'alert' : 'status'}
        onMouseEnter={() => setNoticePaused(true)}
        onMouseLeave={() => setNoticePaused(false)}
        onFocus={() => setNoticePaused(true)}
        onBlur={() => setNoticePaused(false)}
      >
        <span>{notice.message}</span>
        {notice.action && <button type="button" className="text-button notice-action" disabled={pendingKey === 'undo'} onClick={() => { const handler = notice.action!.onClick; setNotice(null); handler() }}>{notice.action.label}</button>}
        <button type="button" className="icon-button" onClick={() => setNotice(null)} aria-label="Dismiss notification"><CloseIcon size={14} /></button>
      </div>, document.body)}

      <div className="workspace-body">
        <main className="main-content">
          {view === 'project' && <>
            {projects.isError && <LoadError error={projects.error} retry={() => void projects.refetch()} />}
            <ProjectView
              projects={projectList}
              loading={projects.isLoading}
              pendingKey={pendingKey}
              today={today}
              selectedProjectId={selectedProjectId}
              focusCreateTick={focusCreateTick}
              focusSearchTick={focusSearchTick}
              addChildRequest={addChildRequest}
              locateTarget={locateTarget}
              onClearAddChildRequest={() => setAddChildRequest(null)}
              onAction={perform}
              onOpenDetail={setSelectedProjectId}
              onOpenCalendar={setCalendarProjectId}
            />
          </>}
          {view === 'today' && <>
            {clock.isError && <LoadError error={clock.error} retry={() => void clock.refetch()} />}
            {dailyPlan.isError && <LoadError error={dailyPlan.error} retry={() => void dailyPlan.refetch()} />}
            <TodayView
              plan={dailyPlan.data}
              projects={projectList}
              date={activePlanDate}
              today={today}
              loading={dailyPlan.isLoading}
              pendingKey={pendingKey}
              focusReminderTick={focusTodayReminderTick}
              onDateChange={(nextDate) => setPlanDate(nextDate === today ? null : nextDate)}
              onOpenProjectDetail={setSelectedProjectId}
              onAction={perform}
            />
          </>}
          {view === 'calendar' && <>
            {clock.isError && <LoadError error={clock.error} retry={() => void clock.refetch()} />}
            {calendarMode === 'month' && monthly.isError && <LoadError error={monthly.error} retry={() => void monthly.refetch()} />}
            {calendarMode === 'range' && dailyRange.isError && <LoadError error={dailyRange.error} retry={() => void dailyRange.refetch()} />}
            <CalendarView
              mode={calendarMode}
              calendar={monthly.data}
              rangeData={dailyRange.data}
              month={month ?? currentMonth}
              currentMonth={currentMonth}
              rangeBounds={effectiveRange}
              today={today}
              weekStart={currentWeekStart}
              pendingKey={pendingKey}
              focusCreateTick={focusCalendarCreateTick}
              onModeChange={setCalendarMode}
              onMonthChange={setMonth}
              onRangeChange={setDateRange}
              onOpenProjectDetail={setSelectedProjectId}
              onAction={perform}
            />
          </>}
          {view === 'trash' && <>
            {trash.isError && <LoadError error={trash.error} retry={() => void trash.refetch()} />}
            <Suspense fallback={<div className="loading-state">Loading Trash…</div>}>
              <TrashView kind={trashKind} entries={trash.data ?? []} loading={trash.isLoading} pendingKey={pendingKey} onKindChange={setTrashKind} onAction={perform} />
            </Suspense>
          </>}
          {view === 'settings' && <>
            {settingsQuery.isError && <LoadError error={settingsQuery.error} retry={() => void settingsQuery.refetch()} />}
            <Suspense fallback={<div className="loading-state">Loading Settings…</div>}>
              <SettingsView
                settings={effectiveSettings}
                clock={clock.data}
                today={today}
                pendingKey={pendingKey}
                loading={settingsQuery.isLoading}
                updater={updater}
                onUpdateSettings={updateSettings}
                onAction={perform}
              />
            </Suspense>
          </>}
        </main>

        {selectedProjectId && <ProjectDetailPanel
          detail={detail.data}
          projects={projectList}
          loading={detail.isLoading}
          error={detail.error}
          today={today}
          pendingKey={pendingKey}
          showLocateButton={view !== 'project'}
          overlay={view === 'calendar'}
          retry={() => void detail.refetch()}
          onClose={() => setSelectedProjectId(null)}
          onLocate={locateProject}
          onOpenCalendar={setCalendarProjectId}
          onStartAddChild={startAddChildFromPanel}
          onAction={perform}
        />}
      </div>

      {calendarProject && <Suspense fallback={null}>
        <ProgressCalendarModal project={calendarProject} today={today} pending={pendingKey === `calendar:${calendarProject.id}`} onAction={perform} onClose={() => setCalendarProjectId(null)} />
      </Suspense>}
      {shortcutsOpen && <Suspense fallback={null}>
        <ShortcutsModal singleKeyEnabled={effectiveSettings.singleKeyShortcuts} onClose={() => setShortcutsOpen(false)} />
      </Suspense>}
    </div>
  </SettingsProvider>
}

function StartupErrorView({ error }: { error: ApiError }) {
  const dbPath = typeof error.details?.dbPath === 'string' ? error.details.dbPath : null
  return <div className="fatal-shell" role="alert">
    <section className="fatal-card card">
      <div className="brand-block"><span className="brand-mark" aria-hidden="true"><BranchNodeIcon size={15} /></span><span className="brand-name">BranchTrace</span></div>
      <h1>Database Initialization Failed</h1>
      <p className="fatal-message">{error.message}</p>
      <p className="muted">Error code: {error.code}</p>
      {dbPath && <p className="fatal-path">Database path: <code>{dbPath}</code></p>}
      <p className="muted">To protect your data, the app will not overwrite or delete existing database files. Please back up this file, resolve the issue, and restart.</p>
    </section>
  </div>
}

export default function App() { return <AppErrorBoundary><QueryClientProvider client={queryClient}><AppShell /></QueryClientProvider></AppErrorBoundary> }
