import { planHandlers } from './plans.ts'
import { projectHandlers, runMockAutoArchiveCompleted } from './projects.ts'
import { reminderHandlers } from './reminders.ts'
import { settingsHandlers } from './settings.ts'
import { createMockStore, mockFail, resolveMockSettings } from './store.ts'
import type { MockCommandHandler } from './store.ts'
import { runMockPurgeExpiredTrash, trashHandlers } from './trash.ts'
import { viewHandlers } from './views.ts'

const handlers: Record<string, MockCommandHandler> = {
  ...projectHandlers,
  ...reminderHandlers,
  ...viewHandlers,
  ...planHandlers,
  ...trashHandlers,
  ...settingsHandlers,
}

export function createMockCaller() {
  const store = createMockStore()
  try {
    const initialState = store.getState()
    const initialSettings = resolveMockSettings(initialState)
    if (initialSettings.completedProjectAutoArchiveDays > 0) {
      runMockAutoArchiveCompleted(store, store.getState(), initialSettings.completedProjectAutoArchiveDays)
    }
    if (initialSettings.trashAutoCleanDays > 0) {
      runMockPurgeExpiredTrash(store, store.getState(), initialSettings.trashAutoCleanDays)
    }
  } catch {
    // Startup maintenance is best-effort and must not block reading state.
  }
  return async function mockCall<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
    const state = store.getState()
    const handler = handlers[command]
    if (!handler) {
      mockFail('DB_ERROR', `Unknown command: ${command}`)
    }
    return handler(store, state, args) as T
  }
}
