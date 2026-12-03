import { formatShortcut } from './platform.ts'
import type { DesktopOs } from './platform.ts'

export interface ShortcutItem {
  keys: readonly string[]
  label: string
  category: 'Navigation' | 'Actions' | 'Editing & Trees'
  singleKey?: boolean
}

export function getAppShortcuts(os?: DesktopOs): readonly ShortcutItem[] {
  const fmt = (spec: string) => formatShortcut(spec, os)
  return [
    { keys: [fmt('Mod+/'), '?'], label: 'Show Keyboard Shortcuts', category: 'Navigation' },
    { keys: [fmt('Mod+,')], label: 'Open Settings', category: 'Navigation' },
    { keys: [fmt('Mod+1'), fmt('Mod+2'), fmt('Mod+3')], label: 'Switch Between Projects, Today, and Calendar', category: 'Navigation' },
    { keys: [fmt('Mod+4')], label: 'Open Trash', category: 'Navigation' },
    { keys: [fmt('Mod+Alt+S')], label: 'Show or Hide Sidebar', category: 'Navigation' },
    { keys: ['1', '2', '3'], label: 'Single-Key Switch Between Projects, Today, and Calendar', category: 'Navigation', singleKey: true },
    { keys: ['M', 'S'], label: 'Switch Between Month and Summary in Calendar', category: 'Navigation', singleKey: true },
    { keys: ['←', '→', '[', ']'], label: 'Navigate Previous or Next Period', category: 'Navigation', singleKey: true },
    { keys: ['T'], label: 'Jump to Today or Current Period', category: 'Navigation', singleKey: true },
    { keys: [fmt('Mod+F'), fmt('Mod+K')], label: 'Find Projects', category: 'Actions' },
    { keys: [fmt('Mod+N')], label: 'New Project or Reminder', category: 'Actions' },
    { keys: [fmt('Mod+Z'), fmt('Mod+Shift+Z')], label: 'Undo or Redo Last Action', category: 'Actions' },
    { keys: [fmt('Mod++'), fmt('Mod+-'), fmt('Mod+0')], label: 'Zoom In, Zoom Out, or Reset Size', category: 'Actions' },
    { keys: ['N'], label: 'Single-Key Create Project or Reminder', category: 'Actions', singleKey: true },
    { keys: ['P'], label: 'Add Projects to Daily Plan in Today View', category: 'Actions', singleKey: true },
    { keys: ['↑', '↓', '←', '→', 'Home', 'End'], label: 'Navigate, Expand, and Collapse Tree Rows', category: 'Editing & Trees' },
    { keys: ['F2'], label: 'Rename Focused Project or Reminder', category: 'Editing & Trees' },
    { keys: ['Right-Click'], label: 'Open Context Menu on a Project or Reminder', category: 'Editing & Trees' },
    { keys: ['Enter', 'Esc'], label: 'Confirm Edits, Open Details, or Close Panels & Dialogs', category: 'Editing & Trees' },
  ]
}

export const APP_SHORTCUTS: readonly ShortcutItem[] = getAppShortcuts()
