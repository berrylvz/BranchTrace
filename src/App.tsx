import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'
import { BranchNodeIcon, CloseIcon, SidebarIcon } from './components/icons'
import { ProjectDetailPanel } from './components/ProjectDetailPanel'
import { Sidebar } from './components/Sidebar'
import type { SidebarSection } from './components/Sidebar'
import { AppErrorBoundary, errorMessage, isEditableElement, LoadError, Tooltip } from './components/ui'
import type { ActionRunner, NoticeConfig } from './components/ui'
import { useAppUpdater } from './hooks/useAppUpdater'
import { useGlobalShortcut } from './hooks/useGlobalShortcut'
import { useUndoStack } from './hooks/useUndoStack'
import {
  detectPlatformOs,
  formatShortcut,
  getInitialSettingsSectionParam,
  isSettingsWindowMode,
} from './platform'
import type { DesktopPlatformInfo } from './platform'
import {
  clearLegacyLocalPreferences,
  DEFAULT_APP_SETTINGS,
  loadBootVisualPreferences,
  loadLastVisitedView,
  loadSidebarVisible,
  readLegacyLocalPreferences,
  sanitizeAppSettings,
  saveBootVisualPreferences,
  saveLastVisitedView,
  saveSidebarVisible,
} from './preferences'
import type { SettingsPaneId } from './preferences'
import type { ProjectFilter } from './project-filters'
import { ALL_QUERY_KEYS, CALENDAR_PREF_KEYS, PROJECT_KEYS, SETTINGS_KEYS } from './query-keys'
import { buildRangePreset } from './range-summary'
import type { DateRangeBounds } from './range-summary'
import { SettingsProvider } from './SettingsContext'
import {
  formatTimeZoneDisplayLabel,
  getTimeZoneOffsetLabel,
  resolveEffectiveTimeZone,
  SYSTEM_TIME_ZONE,
} from './timezones'
import type { ApiError, AppSettings, AppSettingsPatch, BackupSnapshotDto, ISODate } from './types'
import { formatDateRangeLabel, formatFullDate, formatMonthLabel, getWeekStart, todayIsoDate } from './ui-format'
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

function parseSettingsPaneId(raw: string | null | undefined): SettingsPaneId | null {
  if (raw === 'general' || raw === 'workspace' || raw === 'storage' || raw === 'updates') {
    return raw
  }
  return null
}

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

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (failureCount, error) => !isStartupError(error) && failureCount < 1,
    },
  },
})

function useDocumentVisualSync(effectiveSettings: AppSettings, settingsLoaded: boolean): DesktopPlatformInfo {
  const [platformInfo, setPlatformInfo] = useState<DesktopPlatformInfo>(() => ({
    os: detectPlatformOs(),
    reduceTransparency: false,
    vibrancyActive: false,
  }))

  useEffect(() => {
    let active = true
    void api.getDesktopPlatformInfo().then((info) => {
      if (active) setPlatformInfo(info)
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.platform = platformInfo.os
    root.dataset.reduceTransparency = platformInfo.reduceTransparency ? 'on' : 'off'
    root.dataset.vibrancy = platformInfo.vibrancyActive ? 'on' : 'off'
  }, [platformInfo])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.density = effectiveSettings.displayDensity
    root.dataset.accent = effectiveSettings.accentColor
    root.dataset.fontScale = effectiveSettings.fontScale
    root.dataset.reducedMotion = effectiveSettings.reducedMotion === 'on' ? 'on' : 'system'
    if (settingsLoaded) {
      saveBootVisualPreferences(effectiveSettings)
    }
  }, [effectiveSettings, settingsLoaded])

  useEffect(() => {
    const isMacDesktop = api.isTauri && platformInfo.os === 'macos'
    const mode = isMacDesktop ? 'system' : effectiveSettings.themeMode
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
  }, [effectiveSettings.themeMode, platformInfo.os])

  useEffect(() => {
    const syncActive = () => {
      document.documentElement.classList.toggle('window-inactive', !document.hasFocus())
    }
    syncActive()
    window.addEventListener('focus', syncActive)
    window.addEventListener('blur', syncActive)
    return () => {
      window.removeEventListener('focus', syncActive)
      window.removeEventListener('blur', syncActive)
    }
  }, [])

  return platformInfo
}

function useCrossWindowDataSync() {
  const client = useQueryClient()
  useEffect(() => {
    if (!api.isTauri) return
    let unlisten: (() => void) | null = null
    let disposed = false
    void import('@tauri-apps/api/event').then(({ listen }) => listen<string>('app-data-changed', (event) => {
      const scope = event.payload
      const keys = scope === 'settings'
        ? SETTINGS_KEYS
        : scope === 'calendar-prefs'
          ? CALENDAR_PREF_KEYS
          : ALL_QUERY_KEYS
      void Promise.all(keys.map((key) => client.invalidateQueries({ queryKey: [key] })))
    })).then((fn) => {
      if (disposed) fn()
      else unlisten = fn
    }).catch(() => undefined)
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [client])
}

type View = 'project' | 'today' | 'calendar' | 'trash' | 'settings'

function AppShell() {
  const client = useQueryClient()
  const [bootVisual] = useState(() => loadBootVisualPreferences())
  const [view, setView] = useState<View>('project')
  const [projectFilter, setProjectFilter] = useState<ProjectFilter>('all')
  const [settingsInitialSection, setSettingsInitialSection] = useState<SettingsPaneId | null>(null)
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
  const [externalFilterRequest, setExternalFilterRequest] = useState<{ filter: ProjectFilter; tick: number } | null>(null)
  const [expandAllRequest, setExpandAllRequest] = useState<{ expanded: boolean; tick: number } | null>(null)
  const [isNarrow, setIsNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches)
  const [sidebarOpenDesktop, setSidebarOpenDesktop] = useState(() => loadSidebarVisible())
  const [sidebarOpenNarrow, setSidebarOpenNarrow] = useState(false)
  const [isScrolled, setIsScrolled] = useState(false)
  const mainContentRef = useRef<HTMLElement>(null)
  const actionLock = useRef(false)
  const previousClock = useRef<{ today: string; weekStart: string; timeZoneId: string } | null>(null)
  const userNavigatedRef = useRef(false)
  const startupAppliedRef = useRef(false)
  const legacyMigratedRef = useRef(false)
  const undoStack = useUndoStack()

  useCrossWindowDataSync()

  const clock = useQuery({ queryKey: ['clockContext'], queryFn: api.getClockContext, refetchInterval: 60_000 })
  const settingsQuery = useQuery({ queryKey: ['settings'], queryFn: api.getAppSettings })
  const effectiveSettings: AppSettings = useMemo(() => {
    if (settingsQuery.data) return sanitizeAppSettings(settingsQuery.data)
    return {
      ...DEFAULT_APP_SETTINGS,
      ...bootVisual,
    }
  }, [settingsQuery.data, bootVisual])

  const platformInfo = useDocumentVisualSync(effectiveSettings, Boolean(settingsQuery.data))
  const isMacDesktop = api.isTauri && platformInfo.os === 'macos'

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

  const openSettings = useCallback((section?: SettingsPaneId) => {
    void api.openSettingsWindow(section).then((openedNative) => {
      if (!openedNative) {
        userNavigatedRef.current = true
        setSettingsInitialSection(section ?? null)
        setView('settings')
        if (isNarrow) setSidebarOpenNarrow(false)
      }
    })
  }, [isNarrow])

  const updater = useAppUpdater({
    autoCheck: settingsQuery.isSuccess ? effectiveSettings.autoCheckUpdates : false,
    onAvailable: (update) => {
      setNotice({
        message: `BranchTrace v${update.version} is available`,
        durationMs: 7000,
        action: {
          label: 'Review Update',
          onClick: () => openSettings('updates'),
        },
      })
    },
  })

  // Track responsive narrow viewport for collapsible sidebar drawer.
  useEffect(() => {
    const media = window.matchMedia('(max-width: 900px)')
    const onChange = (event: MediaQueryListEvent) => {
      setIsNarrow(event.matches)
      if (!event.matches) setSidebarOpenNarrow(false)
    }
    setIsNarrow(media.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  const effectiveSidebarVisible = isNarrow ? sidebarOpenNarrow : sidebarOpenDesktop
  const toggleSidebar = useCallback(() => {
    if (isNarrow) {
      setSidebarOpenNarrow((prev) => !prev)
    } else {
      setSidebarOpenDesktop((prev) => {
        const next = !prev
        saveSidebarVisible(next)
        return next
      })
    }
  }, [isNarrow])

  // Sync dynamic native menu item labels (Undo / Redo / Show or Hide Sidebar).
  useEffect(() => {
    void api.syncMenuState({
      undoLabel: undoStack.undoLabel,
      redoLabel: undoStack.redoLabel,
      sidebarVisible: effectiveSidebarVisible,
    })
  }, [undoStack.undoLabel, undoStack.redoLabel, effectiveSidebarVisible])

  // Reset scroll edge state when switching views.
  useEffect(() => {
    setIsScrolled(false)
    if (mainContentRef.current) {
      mainContentRef.current.scrollTop = 0
    }
  }, [view, calendarMode])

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

  const openProjectsView = useCallback((resetFromArchived = false) => {
    userNavigatedRef.current = true
    setView('project')
    if (resetFromArchived && projectFilter === 'archived') {
      setExternalFilterRequest({ filter: effectiveSettings.defaultProjectFilter, tick: Date.now() })
    }
    if (isNarrow) setSidebarOpenNarrow(false)
  }, [projectFilter, effectiveSettings.defaultProjectFilter, isNarrow])

  const openArchivedView = useCallback(() => {
    userNavigatedRef.current = true
    setView('project')
    setExternalFilterRequest({ filter: 'archived', tick: Date.now() })
    if (isNarrow) setSidebarOpenNarrow(false)
  }, [isNarrow])

  const openTodayView = useCallback(() => {
    userNavigatedRef.current = true
    setPlanDate(null)
    setView('today')
    if (isNarrow) setSidebarOpenNarrow(false)
    void client
      .fetchQuery({ queryKey: ['clockContext'], queryFn: api.getClockContext, staleTime: 0 })
      .then(() => Promise.all([
        client.invalidateQueries({ queryKey: ['dailyPlan'] }),
        client.invalidateQueries({ queryKey: ['projectTree'] }),
      ]))
      .catch(() => undefined)
  }, [client, isNarrow])

  const openCalendarView = useCallback(() => {
    userNavigatedRef.current = true
    setCalendarMode('month')
    setView('calendar')
    if (isNarrow) setSidebarOpenNarrow(false)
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
  }, [client, clock.data, effectiveSettings.defaultRangePreset, isNarrow])

  const openTrashView = useCallback(() => {
    userNavigatedRef.current = true
    setView('trash')
    if (isNarrow) setSidebarOpenNarrow(false)
  }, [isNarrow])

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
          if (typeof resolved === 'string') {
            setNotice({ message: resolved })
          } else if (resolved) {
            setNotice(resolved)
            if (resolved.action?.label === 'Undo' && options?.key !== 'undo') {
              const undoFn = resolved.action.onClick
              const redoFn = resolved.action.redo
              undoStack.push({
                label: resolved.action.undoTitle ?? resolved.message,
                undo: async () => { await undoFn() },
                redo: redoFn ? async () => { await redoFn() } : undefined,
              })
            }
          }
        }
      } catch {
        setNotice({ message: 'Saved, but refreshing the view failed. Please reopen this page.', error: true })
      }
      return { ok: true, data }
    } finally {
      actionLock.current = false
      setPendingKey(null)
    }
  }, [invalidateKeys, undoStack])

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

  const handleMenuActionRef = useRef<(menuId: string) => void>(() => undefined)
  handleMenuActionRef.current = (menuId: string) => {
    switch (menuId) {
      case 'menu:new-project':
        openProjectsView(true)
        setFocusCreateTick((tick) => tick + 1)
        break
      case 'menu:new-reminder':
        if (view === 'today') {
          setFocusTodayReminderTick((tick) => tick + 1)
        } else {
          openCalendarView()
          setFocusCalendarCreateTick((tick) => tick + 1)
        }
        break
      case 'menu:export-backup':
        void perform(
          async () => {
            const snapshot = await api.exportJsonBackup()
            triggerJsonDownload(snapshot, today)
            return snapshot
          },
          'JSON backup exported',
          { key: 'storage:export-json', invalidate: [] },
        )
        break
      case 'menu:open-data-folder':
        void perform(() => api.openDataFolder(), undefined, { key: 'storage:open-folder', invalidate: [], keepNotice: true })
        break
      case 'menu:undo':
        if (isEditableElement(document.activeElement)) {
          document.execCommand('undo')
        } else if (undoStack.canUndo) {
          setNotice(null)
          void undoStack.undo()
        }
        break
      case 'menu:redo':
        if (isEditableElement(document.activeElement)) {
          document.execCommand('redo')
        } else if (undoStack.canRedo) {
          setNotice(null)
          void undoStack.redo()
        }
        break
      case 'menu:find':
        openProjectsView(false)
        setFocusSearchTick((tick) => tick + 1)
        break
      case 'menu:view-project':
        openProjectsView(true)
        break
      case 'menu:view-today':
        openTodayView()
        break
      case 'menu:view-calendar':
        openCalendarView()
        break
      case 'menu:view-archived':
        openArchivedView()
        break
      case 'menu:view-trash':
        openTrashView()
        break
      case 'menu:toggle-sidebar':
        toggleSidebar()
        break
      case 'menu:toggle-inspector':
        setSelectedProjectId(null)
        break
      case 'menu:expand-all':
        openProjectsView(false)
        setExpandAllRequest({ expanded: true, tick: Date.now() })
        break
      case 'menu:collapse-all':
        openProjectsView(false)
        setExpandAllRequest({ expanded: false, tick: Date.now() })
        break
      case 'menu:shortcuts':
        setShortcutsOpen((prev) => !prev)
        break
      default:
        break
    }
  }

  // Listen to native OS menu bar events emitted by Rust.
  useEffect(() => {
    if (!api.isTauri) return
    let unlisten: (() => void) | null = null
    let disposed = false
    void import('@tauri-apps/api/event').then(({ listen }) => listen<string>('menu-action', (event) => {
      handleMenuActionRef.current(event.payload)
    })).then((fn) => {
      if (disposed) fn()
      else unlisten = fn
    }).catch(() => undefined)
    return () => {
      disposed = true
      unlisten?.()
    }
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
    if (mod && !event.altKey && !event.shiftKey && event.key === '/') {
      event.preventDefault()
      setShortcutsOpen((prev) => !prev)
      return
    }
    if (mod && !event.altKey && !event.shiftKey && event.key === ',') {
      event.preventDefault()
      openSettings()
      return
    }
    if (mod && !event.altKey && lower === 'z') {
      if (event.shiftKey) {
        if (undoStack.canRedo) {
          event.preventDefault()
          setNotice(null)
          void undoStack.redo()
        }
      } else if (undoStack.canUndo) {
        event.preventDefault()
        setNotice(null)
        void undoStack.undo()
      }
      return
    }
    if (mod && event.altKey && !event.shiftKey && lower === 's') {
      event.preventDefault()
      toggleSidebar()
      return
    }
    if (mod && event.altKey && !event.shiftKey && lower === 'i') {
      event.preventDefault()
      setSelectedProjectId(null)
      return
    }
    if (mod && !event.altKey && !event.shiftKey && (event.key === '=' || event.key === '+')) {
      event.preventDefault()
      void api.adjustZoom('in')
      return
    }
    if (mod && !event.altKey && !event.shiftKey && event.key === '-') {
      event.preventDefault()
      void api.adjustZoom('out')
      return
    }
    if (mod && !event.altKey && !event.shiftKey && event.key === '0') {
      event.preventDefault()
      void api.adjustZoom('reset')
      return
    }
    if (mod && !event.altKey && !event.shiftKey && (lower === 'k' || lower === 'f')) {
      event.preventDefault()
      openProjectsView(false)
      setFocusSearchTick((tick) => tick + 1)
      return
    }
    if (mod && !event.altKey && event.shiftKey && lower === 'n') {
      event.preventDefault()
      if (view === 'today') {
        setFocusTodayReminderTick((tick) => tick + 1)
      } else {
        openCalendarView()
        setFocusCalendarCreateTick((tick) => tick + 1)
      }
      return
    }
    if (mod && !event.altKey && !event.shiftKey && lower === 'n') {
      event.preventDefault()
      if (view === 'calendar') {
        setFocusCalendarCreateTick((tick) => tick + 1)
      } else if (view === 'today') {
        setFocusTodayReminderTick((tick) => tick + 1)
      } else {
        openProjectsView(true)
        setFocusCreateTick((tick) => tick + 1)
      }
      return
    }
    if (mod && !event.altKey && !event.shiftKey && event.key === '4') {
      event.preventDefault()
      openTrashView()
      return
    }
    if (!event.altKey && !event.shiftKey && (event.key === '1' || event.key === '2' || event.key === '3')) {
      if (!mod && !allowSingleKey) return
      event.preventDefault()
      if (event.key === '1') {
        openProjectsView(true)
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
        openProjectsView(true)
        setFocusCreateTick((tick) => tick + 1)
      }
    }
  }, { allowModifiers: true })

  const settingsContextValue = useMemo(
    () => ({ settings: effectiveSettings, updateSettings }),
    [effectiveSettings, updateSettings],
  )

  const currentWeekStart = clock.data?.weekStart ?? getWeekStart(today, effectiveSettings.weekStartDay)
  const currentMonth = today.slice(0, 7)
  const effectiveRange = dateRange ?? buildRangePreset(effectiveSettings.defaultRangePreset, today, currentWeekStart)

  // Dynamically update native window title to reflect the active workspace context.
  useEffect(() => {
    let nextTitle = 'Projects'
    if (view === 'project') {
      nextTitle = projectFilter === 'archived' ? 'Archived Projects' : 'Projects'
    } else if (view === 'today') {
      nextTitle = `Today — ${formatFullDate(activePlanDate, effectiveSettings.dateFormat)}`
    } else if (view === 'calendar') {
      const period = calendarMode === 'month'
        ? formatMonthLabel(month ?? currentMonth)
        : formatDateRangeLabel(effectiveRange.startDate, effectiveRange.endDate, effectiveSettings.dateFormat)
      nextTitle = `Calendar — ${period}`
    } else if (view === 'trash') {
      nextTitle = 'Trash'
    } else if (view === 'settings') {
      nextTitle = 'Settings'
    }
    void api.setWindowTitle(nextTitle)
  }, [view, projectFilter, activePlanDate, calendarMode, month, currentMonth, effectiveRange, effectiveSettings.dateFormat])

  const startupError = ([projects.error, settingsQuery.error, dailyPlan.error, monthly.error, dailyRange.error, trash.error] as unknown[]).find(isStartupError)
  if (startupError) {
    return <StartupErrorView error={startupError} />
  }

  const projectList = projects.data ?? []
  const activeProjectCount = projectList.filter((project) => !project.archivedAt).length
  const archivedProjectCount = projectList.filter((project) => Boolean(project.archivedAt)).length
  const todayPlanSummary = dailyPlan.data && dailyPlan.data.items.length > 0
    ? `${dailyPlan.data.items.filter((item) => item.progressedOnDate).length}/${dailyPlan.data.items.length}`
    : null
  const calendarProject = projectList.find((project) => project.id === calendarProjectId)
  const effectiveTimeZoneId = clock.data?.timeZoneId ?? resolveEffectiveTimeZone(effectiveSettings.timeZone)
  const effectiveTimeZoneOffset = clock.data?.timeZoneOffset ?? getTimeZoneOffsetLabel(effectiveTimeZoneId)
  const effectiveTimeZoneLabel = clock.data?.timeZoneLabel ?? formatTimeZoneDisplayLabel(effectiveTimeZoneId, effectiveTimeZoneOffset)
  const customTimeZoneLabel = effectiveSettings.timeZone === SYSTEM_TIME_ZONE ? null : effectiveTimeZoneLabel

  const activeSidebarSection: SidebarSection = view === 'project' && projectFilter === 'archived' ? 'archived' : view

  const sidebarToggleButton = !effectiveSidebarVisible ? <Tooltip
    content="Show Sidebar"
    shortcut={formatShortcut('Mod+Alt+S', platformInfo.os)}
    side="bottom"
  >
    <button
      type="button"
      className="icon-button sidebar-toggle-btn"
      aria-label="Show sidebar"
      onClick={toggleSidebar}
    >
      <SidebarIcon size={16} />
    </button>
  </Tooltip> : null

  return <SettingsProvider value={settingsContextValue}>
    <div className={`app-shell ${view === 'calendar' ? 'view-calendar' : ''} ${!effectiveSidebarVisible ? 'sidebar-collapsed' : ''}`}>
      <Sidebar
        activeSection={activeSidebarSection}
        visible={effectiveSidebarVisible}
        isOverlay={isNarrow}
        os={platformInfo.os}
        isMacDesktop={isMacDesktop}
        singleKeyShortcuts={effectiveSettings.singleKeyShortcuts}
        projectCount={activeProjectCount}
        archivedCount={archivedProjectCount}
        todayPlanSummary={todayPlanSummary}
        hasUpdateAvailable={updater.hasUpdateAvailable}
        customTimeZoneLabel={customTimeZoneLabel}
        onSelectView={(target) => {
          if (target === 'project') openProjectsView(true)
          else if (target === 'today') openTodayView()
          else if (target === 'calendar') openCalendarView()
          else openTrashView()
        }}
        onOpenArchived={openArchivedView}
        onOpenSettings={() => openSettings()}
        onOpenShortcuts={() => {
          setShortcutsOpen(true)
          if (isNarrow) setSidebarOpenNarrow(false)
        }}
        onToggleSidebar={toggleSidebar}
      />

      {notice && createPortal(<div
        className={`notice ${notice.error ? 'notice-error' : ''}`}
        role={notice.error ? 'alert' : 'status'}
        onMouseEnter={() => setNoticePaused(true)}
        onMouseLeave={() => setNoticePaused(false)}
        onFocus={() => setNoticePaused(true)}
        onBlur={() => setNoticePaused(false)}
      >
        <span>{notice.message}</span>
        {notice.action && <button
          type="button"
          className="text-button notice-action"
          disabled={pendingKey === 'undo'}
          onClick={() => {
            const action = notice.action!
            setNotice(null)
            if (action.label === 'Undo' && undoStack.canUndo) {
              void undoStack.undo()
            } else {
              action.onClick()
            }
          }}
        >{notice.action.label}</button>}
        <button type="button" className="icon-button" onClick={() => setNotice(null)} aria-label="Dismiss notification"><CloseIcon size={14} /></button>
      </div>, document.body)}

      <div className="workspace-body">
        <main
          ref={mainContentRef}
          className="main-content"
          data-scrolled={isScrolled ? 'true' : undefined}
          onScroll={(event) => {
            const scrolled = event.currentTarget.scrollTop > 4
            setIsScrolled((prev) => (prev === scrolled ? prev : scrolled))
          }}
        >
          {view === 'project' && <>
            {projects.isError && <LoadError error={projects.error} retry={() => void projects.refetch()} />}
            <ProjectView
              projects={projectList}
              loading={projects.isLoading}
              pendingKey={pendingKey}
              today={today}
              os={platformInfo.os}
              selectedProjectId={selectedProjectId}
              focusCreateTick={focusCreateTick}
              focusSearchTick={focusSearchTick}
              addChildRequest={addChildRequest}
              locateTarget={locateTarget}
              externalFilterRequest={externalFilterRequest}
              expandAllRequest={expandAllRequest}
              sidebarToggle={sidebarToggleButton}
              onFilterChange={setProjectFilter}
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
              os={platformInfo.os}
              sidebarToggle={sidebarToggleButton}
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
              os={platformInfo.os}
              sidebarToggle={sidebarToggleButton}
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
              <TrashView
                kind={trashKind}
                entries={trash.data ?? []}
                loading={trash.isLoading}
                pendingKey={pendingKey}
                sidebarToggle={sidebarToggleButton}
                onKindChange={setTrashKind}
                onAction={perform}
              />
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
                os={platformInfo.os}
                isMacDesktop={isMacDesktop}
                initialSection={settingsInitialSection}
                sidebarToggle={sidebarToggleButton}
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
        <ShortcutsModal singleKeyEnabled={effectiveSettings.singleKeyShortcuts} os={platformInfo.os} onClose={() => setShortcutsOpen(false)} />
      </Suspense>}
    </div>
  </SettingsProvider>
}

function SettingsWindowShell() {
  const client = useQueryClient()
  const [bootVisual] = useState(() => loadBootVisualPreferences())
  const [requestedSection, setRequestedSection] = useState<SettingsPaneId | null>(() => parseSettingsPaneId(getInitialSettingsSectionParam()))
  const [notice, setNotice] = useState<NoticeConfig | null>(null)
  const [noticePaused, setNoticePaused] = useState(false)
  const [pendingKey, setPendingKey] = useState<string | null>(null)
  const actionLock = useRef(false)

  useCrossWindowDataSync()

  const clock = useQuery({ queryKey: ['clockContext'], queryFn: api.getClockContext, refetchInterval: 60_000 })
  const settingsQuery = useQuery({ queryKey: ['settings'], queryFn: api.getAppSettings })
  const effectiveSettings: AppSettings = useMemo(() => {
    if (settingsQuery.data) return sanitizeAppSettings(settingsQuery.data)
    return {
      ...DEFAULT_APP_SETTINGS,
      ...bootVisual,
    }
  }, [settingsQuery.data, bootVisual])

  const platformInfo = useDocumentVisualSync(effectiveSettings, Boolean(settingsQuery.data))
  const isMacDesktop = api.isTauri && platformInfo.os === 'macos'
  const today = clock.data?.today ?? todayIsoDate(effectiveSettings.timeZone)

  const updater = useAppUpdater({
    autoCheck: false,
  })

  useEffect(() => {
    if (!api.isTauri) return
    let unlisten: (() => void) | null = null
    let disposed = false
    void import('@tauri-apps/api/event').then(({ listen }) => listen<string>('settings-navigate', (event) => {
      const next = parseSettingsPaneId(event.payload)
      if (next) setRequestedSection(next)
    })).then((fn) => {
      if (disposed) fn()
      else unlisten = fn
    }).catch(() => undefined)
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  useEffect(() => {
    if (!notice || notice.error || noticePaused) return
    const timeout = window.setTimeout(() => setNotice(null), notice.durationMs ?? 3500)
    return () => window.clearTimeout(timeout)
  }, [notice, noticePaused])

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
        setNotice({ message: 'Saved, but refreshing the view failed.', error: true })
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
    await perform(
      () => api.updateAppSettings(patch),
      options?.successMessage,
      {
        key: options?.key ?? 'settings:update',
        invalidate: options?.invalidate ?? SETTINGS_KEYS,
        keepNotice: options?.keepNotice ?? !options?.successMessage,
      },
    )
  }, [perform])

  const settingsContextValue = useMemo(
    () => ({ settings: effectiveSettings, updateSettings }),
    [effectiveSettings, updateSettings],
  )

  return <SettingsProvider value={settingsContextValue}>
    <div className="settings-window-shell">
      {notice && createPortal(<div
        className={`notice ${notice.error ? 'notice-error' : ''}`}
        role={notice.error ? 'alert' : 'status'}
        onMouseEnter={() => setNoticePaused(true)}
        onMouseLeave={() => setNoticePaused(false)}
      >
        <span>{notice.message}</span>
        <button type="button" className="icon-button" onClick={() => setNotice(null)} aria-label="Dismiss notification"><CloseIcon size={14} /></button>
      </div>, document.body)}

      {settingsQuery.isError && <LoadError error={settingsQuery.error} retry={() => void settingsQuery.refetch()} />}
      <Suspense fallback={<div className="loading-state">Loading Settings…</div>}>
        <SettingsView
          settings={effectiveSettings}
          clock={clock.data}
          today={today}
          pendingKey={pendingKey}
          loading={settingsQuery.isLoading}
          updater={updater}
          os={platformInfo.os}
          isMacDesktop={isMacDesktop}
          isWindow
          initialSection={requestedSection}
          onUpdateSettings={updateSettings}
          onAction={perform}
        />
      </Suspense>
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

export default function App() {
  const settingsMode = isSettingsWindowMode()
  return <AppErrorBoundary>
    <QueryClientProvider client={queryClient}>
      {settingsMode ? <SettingsWindowShell /> : <AppShell />}
    </QueryClientProvider>
  </AppErrorBoundary>
}
