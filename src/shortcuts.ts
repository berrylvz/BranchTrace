export interface ShortcutItem {
  keys: readonly string[]
  label: string
  category: 'Navigation' | 'Actions' | 'Editing & Trees'
  singleKey?: boolean
}

export const APP_SHORTCUTS: readonly ShortcutItem[] = [
  { keys: ['?'], label: 'Show keyboard shortcuts', category: 'Navigation' },
  { keys: ['⌘/Ctrl+,'], label: 'Open Settings from any view', category: 'Navigation' },
  { keys: ['⌘/Ctrl+1–3'], label: 'Switch between Projects, Today, and Calendar views', category: 'Navigation' },
  { keys: ['1', '2', '3'], label: 'Single-key switch between Projects, Today, and Calendar', category: 'Navigation', singleKey: true },
  { keys: ['M', 'S'], label: 'Switch between Month and Summary modes in Calendar', category: 'Navigation', singleKey: true },
  { keys: ['←', '→', '[', ']'], label: 'Navigate previous / next day in Today or month / range in Calendar', category: 'Navigation', singleKey: true },
  { keys: ['T'], label: 'Jump to Today in Today view or This Month / latest range in Calendar', category: 'Navigation', singleKey: true },
  { keys: ['⌘/Ctrl+K', '⌘/Ctrl+F'], label: 'Search projects in the Projects tree', category: 'Actions' },
  { keys: ['⌘/Ctrl+N'], label: 'Create a new project or add a reminder', category: 'Actions' },
  { keys: ['N'], label: 'Single-key create project / reminder', category: 'Actions', singleKey: true },
  { keys: ['P'], label: 'Add projects to Daily Plan in Today view', category: 'Actions', singleKey: true },
  { keys: ['↑', '↓', '←', '→', 'Home', 'End'], label: 'Navigate, expand, and collapse nodes in the Projects tree', category: 'Editing & Trees' },
  { keys: ['F2'], label: 'Inline rename the focused project or reminder', category: 'Editing & Trees' },
  { keys: ['Right-click'], label: 'Open context menu on a project or reminder', category: 'Editing & Trees' },
  { keys: ['Enter', 'Esc'], label: 'Confirm edits, open details, or close side panels & dialogs', category: 'Editing & Trees' },
]
