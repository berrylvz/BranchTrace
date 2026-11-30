import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { DEFAULT_APP_SETTINGS } from './preferences'
import type { AppSettings, AppSettingsPatch } from './types'

export interface SettingsContextValue {
  settings: AppSettings
  updateSettings: (
    patch: AppSettingsPatch,
    options?: {
      successMessage?: string
      invalidate?: readonly string[]
      keepNotice?: boolean
      key?: string
    },
  ) => Promise<void>
}

const SettingsContext = createContext<SettingsContextValue>({
  settings: DEFAULT_APP_SETTINGS,
  updateSettings: async () => undefined,
})

export function SettingsProvider({
  value,
  children,
}: {
  value: SettingsContextValue
  children: ReactNode
}) {
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}

export function useAppSettingsContext(): SettingsContextValue {
  return useContext(SettingsContext)
}
