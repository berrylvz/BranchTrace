import {
  ArchiveIcon,
  BranchNodeIcon,
  CalendarDaysIcon,
  GlobeIcon,
  KeyboardIcon,
  ListChecksIcon,
  SettingsIcon,
  SidebarIcon,
  TrashIcon,
} from './icons'
import { Tooltip } from './ui'
import { formatShortcut } from '../platform'
import type { DesktopOs } from '../platform'

export type SidebarSection = 'project' | 'today' | 'calendar' | 'archived' | 'trash' | 'settings'

export function Sidebar({
  activeSection,
  visible,
  isOverlay,
  os,
  isMacDesktop,
  singleKeyShortcuts,
  projectCount,
  archivedCount,
  todayPlanSummary,
  hasUpdateAvailable,
  customTimeZoneLabel,
  onSelectView,
  onOpenArchived,
  onOpenSettings,
  onOpenShortcuts,
  onToggleSidebar,
}: {
  activeSection: SidebarSection
  visible: boolean
  isOverlay: boolean
  os: DesktopOs
  isMacDesktop: boolean
  singleKeyShortcuts: boolean
  projectCount: number
  archivedCount: number
  todayPlanSummary: string | null
  hasUpdateAvailable: boolean
  customTimeZoneLabel: string | null
  onSelectView: (view: 'project' | 'today' | 'calendar' | 'trash') => void
  onOpenArchived: () => void
  onOpenSettings: () => void
  onOpenShortcuts: () => void
  onToggleSidebar: () => void
}) {
  if (!visible) return null

  const toggleShortcut = formatShortcut('Mod+Alt+S', os)
  const shortcutFor = (num: '1' | '2' | '3' | '4') => (
    singleKeyShortcuts && num !== '4' ? num : formatShortcut(`Mod+${num}`, os)
  )

  return <>
    {isOverlay && <div className="sidebar-backdrop is-open" onClick={onToggleSidebar} aria-hidden="true" />}
    <aside
      className={`app-sidebar ${isOverlay ? 'is-overlay-open' : ''}`}
      aria-label="Sidebar navigation"
    >
      <div className="sidebar-header" data-tauri-drag-region>
        <Tooltip content="Hide Sidebar" shortcut={toggleShortcut} side="bottom">
          <button
            type="button"
            className="icon-button sidebar-toggle-btn"
            aria-label="Hide sidebar"
            onClick={onToggleSidebar}
          >
            <SidebarIcon size={16} />
          </button>
        </Tooltip>
      </div>

      <div className="sidebar-scroll">
        <nav className="sidebar-group" aria-label="Primary views">
          <Tooltip content="Projects" shortcut={shortcutFor('1')} side="bottom">
            <button
              type="button"
              data-focus-fallback
              className={`sidebar-nav-item ${activeSection === 'project' ? 'active' : ''}`}
              aria-current={activeSection === 'project' ? 'page' : undefined}
              onClick={() => onSelectView('project')}
            >
              <BranchNodeIcon size={15} />
              <span className="sidebar-nav-label">Projects</span>
              {projectCount > 0 && <span className="sidebar-nav-count">{projectCount}</span>}
            </button>
          </Tooltip>

          <Tooltip content="Today's Daily Plan" shortcut={shortcutFor('2')} side="bottom">
            <button
              type="button"
              className={`sidebar-nav-item ${activeSection === 'today' ? 'active' : ''}`}
              aria-current={activeSection === 'today' ? 'page' : undefined}
              onClick={() => onSelectView('today')}
            >
              <ListChecksIcon size={15} />
              <span className="sidebar-nav-label">Today</span>
              {todayPlanSummary && <span className="sidebar-nav-count">{todayPlanSummary}</span>}
            </button>
          </Tooltip>

          <Tooltip content="Calendar & Summary" shortcut={shortcutFor('3')} side="bottom">
            <button
              type="button"
              className={`sidebar-nav-item ${activeSection === 'calendar' ? 'active' : ''}`}
              aria-current={activeSection === 'calendar' ? 'page' : undefined}
              onClick={() => onSelectView('calendar')}
            >
              <CalendarDaysIcon size={15} />
              <span className="sidebar-nav-label">Calendar</span>
            </button>
          </Tooltip>
        </nav>

        <div className="sidebar-divider" aria-hidden="true" />

        <nav className="sidebar-group" aria-label="Collections">
          <div className="sidebar-group-title">Library</div>
          <button
            type="button"
            className={`sidebar-nav-item ${activeSection === 'archived' ? 'active' : ''}`}
            aria-current={activeSection === 'archived' ? 'page' : undefined}
            onClick={onOpenArchived}
          >
            <ArchiveIcon size={15} />
            <span className="sidebar-nav-label">Archived</span>
            {archivedCount > 0 && <span className="sidebar-nav-count">{archivedCount}</span>}
          </button>

          <Tooltip content="Trash" shortcut={shortcutFor('4')} side="bottom">
            <button
              type="button"
              className={`sidebar-nav-item ${activeSection === 'trash' ? 'active' : ''}`}
              aria-current={activeSection === 'trash' ? 'page' : undefined}
              onClick={() => onSelectView('trash')}
            >
              <TrashIcon size={15} />
              <span className="sidebar-nav-label">Trash</span>
            </button>
          </Tooltip>
        </nav>

        {!isMacDesktop && <>
          <div className="sidebar-divider" aria-hidden="true" />
          <div className="sidebar-group" role="group" aria-label="Application">
            <Tooltip content={hasUpdateAvailable ? 'Settings — Update Available' : 'Settings'} shortcut={formatShortcut('Mod+,', os)} side="bottom">
              <button
                type="button"
                className={`sidebar-nav-item ${activeSection === 'settings' ? 'active' : ''}`}
                aria-current={activeSection === 'settings' ? 'page' : undefined}
                onClick={onOpenSettings}
              >
                <SettingsIcon size={15} />
                <span className="sidebar-nav-label">Settings</span>
                {hasUpdateAvailable && <span className="utility-badge-dot" aria-label="Update available" />}
              </button>
            </Tooltip>

            <Tooltip content="Keyboard Shortcuts" shortcut="?" side="bottom">
              <button
                type="button"
                className="sidebar-nav-item"
                onClick={onOpenShortcuts}
              >
                <KeyboardIcon size={15} />
                <span className="sidebar-nav-label">Shortcuts</span>
              </button>
            </Tooltip>
          </div>
        </>}

        {customTimeZoneLabel && <div className="sidebar-tz-note" title={`Custom time zone: ${customTimeZoneLabel}`}>
          <GlobeIcon size={13} />
          <span>{customTimeZoneLabel}</span>
        </div>}
      </div>
    </aside>
  </>
}
