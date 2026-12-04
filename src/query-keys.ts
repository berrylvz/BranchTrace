export const ALL_QUERY_KEYS = [
  'projectTree',
  'projectDetail',
  'projectProgressMonth',
  'dailyWeek',
  'dailyRange',
  'monthCalendar',
  'dailyPlan',
  'reminder',
  'trash',
  'trashPurgePreview',
  'completedArchivePreview',
  'settings',
  'storageInfo',
  'clockContext',
] as const

export const EXPAND_KEYS = ['projectTree'] as const
export const PROJECT_KEYS = ['projectTree', 'projectDetail', 'projectProgressMonth', 'dailyWeek', 'dailyRange', 'monthCalendar', 'dailyPlan', 'completedArchivePreview', 'storageInfo'] as const
export const PLAN_KEYS = ['dailyPlan', 'projectTree', 'projectDetail', 'monthCalendar', 'dailyRange', 'dailyWeek', 'storageInfo'] as const
export const REMINDER_KEYS = ['dailyWeek', 'dailyRange', 'monthCalendar', 'dailyPlan', 'reminder', 'storageInfo'] as const
export const TRASH_KEYS = ['projectTree', 'projectDetail', 'projectProgressMonth', 'dailyWeek', 'dailyRange', 'monthCalendar', 'dailyPlan', 'reminder', 'trash', 'trashPurgePreview', 'completedArchivePreview', 'storageInfo'] as const
export const SETTINGS_KEYS = ['settings'] as const
export const CALENDAR_PREF_KEYS = ['settings', 'clockContext', 'monthCalendar', 'dailyRange', 'dailyPlan'] as const
export const STORAGE_KEYS = ['storageInfo'] as const
