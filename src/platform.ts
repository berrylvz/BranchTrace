export type DesktopOs = 'macos' | 'windows' | 'linux' | 'web'

export interface DesktopPlatformInfo {
  os: DesktopOs
  reduceTransparency: boolean
  vibrancyActive: boolean
}

export function detectPlatformOs(): DesktopOs {
  if (typeof navigator === 'undefined') return 'web'
  const uaDataPlatform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? ''
  const platform = (uaDataPlatform || navigator.platform || navigator.userAgent || '').toLowerCase()
  if (platform.includes('mac')) return 'macos'
  if (platform.includes('win')) return 'windows'
  if (platform.includes('linux') || platform.includes('x11')) return 'linux'
  return 'web'
}

export function isMacPlatform(os: DesktopOs = detectPlatformOs()): boolean {
  return os === 'macos'
}

/**
 * Formats a canonical shortcut descriptor like "Mod+K", "Mod+Shift+N", "Mod+Alt+S"
 * using native macOS symbols ("⌘K", "⇧⌘N", "⌥⌘S") or Windows/Linux labels ("Ctrl+K").
 * Follows Apple HIG keyboards.md modifier ordering: Control, Option, Shift, Command.
 */
export function formatShortcut(descriptor: string, os: DesktopOs = detectPlatformOs()): string {
  const mac = isMacPlatform(os)
  if (!descriptor.includes('+')) {
    return descriptor
  }
  const rawParts = descriptor.split('+').map((part) => part.trim()).filter(Boolean)
  const key = rawParts[rawParts.length - 1] ?? ''
  const mods = new Set(rawParts.slice(0, -1).map((part) => part.toLowerCase()))

  if (mac) {
    let prefix = ''
    if (mods.has('ctrl') || mods.has('control')) prefix += '⌃'
    if (mods.has('alt') || mods.has('option')) prefix += '⌥'
    if (mods.has('shift')) prefix += '⇧'
    if (mods.has('mod') || mods.has('cmd') || mods.has('meta')) prefix += '⌘'
    return `${prefix}${key}`
  }

  const ordered: string[] = []
  if (mods.has('mod') || mods.has('ctrl') || mods.has('control') || mods.has('cmd') || mods.has('meta')) {
    ordered.push('Ctrl')
  }
  if (mods.has('alt') || mods.has('option')) ordered.push('Alt')
  if (mods.has('shift')) ordered.push('Shift')
  ordered.push(key)
  return ordered.join('+')
}

export function isSettingsWindowMode(): boolean {
  if (typeof window === 'undefined') return false
  const params = new URLSearchParams(window.location.search)
  return params.get('window') === 'settings'
}

export function getInitialSettingsSectionParam(): string | null {
  if (typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get('section')
}
