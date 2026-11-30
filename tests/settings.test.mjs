import assert from 'node:assert/strict'
import test from 'node:test'
import { createMockCaller } from '../src/mock/index.ts'
import {
  clearLegacyLocalPreferences,
  DEFAULT_APP_SETTINGS,
  readLegacyLocalPreferences,
  sanitizeAppSettings,
} from '../src/preferences.ts'

function installMemoryLocalStorage() {
  const map = new Map()
  globalThis.localStorage = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(String(key), String(value)) },
    removeItem: (key) => { map.delete(String(key)) },
    clear: () => { map.clear() },
    key: (index) => Array.from(map.keys())[index] ?? null,
    get length() { return map.size },
  }
  return map
}

test('sanitizeAppSettings falls back safely for invalid or missing fields', () => {
  assert.deepEqual(sanitizeAppSettings(null), DEFAULT_APP_SETTINGS)
  const sanitized = sanitizeAppSettings({
    themeMode: 'dark',
    accentColor: 'plum',
    inactiveThresholdDays: 30,
    activityTimelineDays: 21,
    weekStartDay: 'sunday',
    dateFormat: 'iso',
    timeZone: 'Asia/Shanghai',
    singleKeyShortcuts: false,
    undoToastDurationMs: 8000,
    trashAutoCleanDays: 90,
    completedProjectAutoArchiveDays: 90,
    // Invalid values fall back to defaults
    fontScale: /** @type {any} */ ('huge'),
    displayDensity: /** @type {any} */ ('ultra'),
  })
  assert.equal(sanitized.themeMode, 'dark')
  assert.equal(sanitized.accentColor, 'plum')
  assert.equal(sanitized.inactiveThresholdDays, 30)
  assert.equal(sanitized.activityTimelineDays, 21)
  assert.equal(sanitized.weekStartDay, 'sunday')
  assert.equal(sanitized.dateFormat, 'iso')
  assert.equal(sanitized.timeZone, 'Asia/Shanghai')
  assert.equal(sanitized.singleKeyShortcuts, false)
  assert.equal(sanitized.undoToastDurationMs, 8000)
  assert.equal(sanitized.trashAutoCleanDays, 90)
  assert.equal(sanitized.completedProjectAutoArchiveDays, 90)
  assert.equal(sanitized.fontScale, DEFAULT_APP_SETTINGS.fontScale)
  assert.equal(sanitized.displayDensity, DEFAULT_APP_SETTINGS.displayDensity)

  const invalidTz = sanitizeAppSettings({
    timeZone: 'Mars/Phobos',
    completedProjectAutoArchiveDays: /** @type {any} */ (45),
  })
  assert.equal(invalidTz.timeZone, 'system')
  assert.equal(invalidTz.completedProjectAutoArchiveDays, 30)
})

test('readLegacyLocalPreferences imports legacy localStorage keys and clears them cleanly', () => {
  const storage = installMemoryLocalStorage()
  assert.equal(readLegacyLocalPreferences(), null)

  storage.set('branchtrace:ui:density', 'compact')
  storage.set('branchtrace:ui:monthly-display-mode', 'actual')
  storage.set('branchtrace:ui:range-breakdown-mode', 'days')
  storage.set('branchtrace:ui:range-hide-empty', 'true')
  storage.set('branchtrace:ui:inactive-threshold-days', '30')

  assert.deepEqual(readLegacyLocalPreferences(), {
    displayDensity: 'compact',
    defaultMonthDisplayMode: 'actual',
    defaultRangeBreakdown: 'days',
    rangeHideEmptyDays: true,
    inactiveThresholdDays: 30,
  })

  clearLegacyLocalPreferences()
  assert.equal(readLegacyLocalPreferences(), null)
})

test('mock settings, sunday month calendar, storage info, backup round-trip, and trash purge work end-to-end', async () => {
  installMemoryLocalStorage()
  const call = createMockCaller()

  const initial = await call('get_app_settings')
  assert.deepEqual(initial, DEFAULT_APP_SETTINGS)

  const updated = await call('update_app_settings', {
    patch: {
      accentColor: 'ocean',
      defaultStartupView: 'today',
      weekStartDay: 'sunday',
      dateFormat: 'iso',
      timeZone: 'Asia/Tokyo',
      singleKeyShortcuts: false,
      trashAutoCleanDays: 30,
      completedProjectAutoArchiveDays: 90,
    },
  })
  assert.equal(updated.accentColor, 'ocean')
  assert.equal(updated.defaultStartupView, 'today')
  assert.equal(updated.weekStartDay, 'sunday')
  assert.equal(updated.dateFormat, 'iso')
  assert.equal(updated.timeZone, 'Asia/Tokyo')
  assert.equal(updated.singleKeyShortcuts, false)
  assert.equal(updated.trashAutoCleanDays, 30)
  assert.equal(updated.completedProjectAutoArchiveDays, 90)

  const clock = await call('get_clock_context')
  assert.equal(clock.timeZoneId, 'Asia/Tokyo')
  assert.equal(clock.timeZoneOffset, 'UTC+9')
  assert.equal(clock.configuredTimeZone, 'Asia/Tokyo')

  await assert.rejects(
    () => call('update_app_settings', { patch: { accentColor: 'invalid-color' } }),
    (err) => err.code === 'INVALID_INPUT',
  )
  await assert.rejects(
    () => call('update_app_settings', { patch: { timeZone: 'Invalid/Zone' } }),
    (err) => err.code === 'INVALID_INPUT',
  )

  const dec = await call('get_month_calendar', { month: '2026-12' })
  assert.equal(dec.gridStart, '2026-11-29')
  assert.equal(dec.gridEnd, '2027-01-02')

  const storage = await call('get_storage_info')
  assert.equal(storage.projectCount, 26)
  assert.equal(storage.archivedProjectCount, 0)
  assert.equal(storage.reminderCount, 18)
  assert.equal(storage.planEntryCount, 13)
  assert.equal(storage.trashCount, 7)
  assert.equal(storage.schemaVersion, 3)

  const exported = await call('export_json_backup')
  assert.equal(exported.format, 'branchtrace-backup')
  assert.equal(exported.schemaVersion, 3)
  assert.equal(exported.dailyPlanEntries.length, 13)
  assert.equal(exported.settings.accentColor, 'ocean')
  assert.equal(exported.settings.defaultStartupView, 'today')
  assert.equal(exported.settings.timeZone, 'Asia/Tokyo')
  assert.equal(exported.settings.completedProjectAutoArchiveDays, 90)

  // Mutate and restore
  await call('create_project', { title: 'Temporary project' })
  await call('reset_app_settings')
  assert.equal((await call('get_project_tree')).length, 27)
  assert.equal((await call('get_app_settings')).accentColor, 'forest')

  const restored = await call('import_json_backup', { snapshot: exported })
  assert.equal(restored.projectCount, 32)
  assert.equal(restored.planEntryCount, 13)
  assert.equal((await call('get_project_tree')).length, 26)
  assert.equal((await call('get_app_settings')).accentColor, 'ocean')
  assert.equal((await call('get_app_settings')).defaultStartupView, 'today')

  // Backward compatibility: importing a v1 backup without dailyPlanEntries succeeds cleanly
  const { dailyPlanEntries: _omit, ...v1Base } = exported
  const v1Imported = await call('import_json_backup', { snapshot: { ...v1Base, schemaVersion: 1 } })
  assert.equal(v1Imported.planEntryCount, 0)
  assert.equal((await call('get_daily_plan')).items.length, 0)

  // Demo trash items are 1-5 days old -> 0 expired under 30d retention
  const preview = await call('preview_expired_trash', { retentionDays: 30 })
  assert.equal(preview.totalExpiredEntries, 0)
})
