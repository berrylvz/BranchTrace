import { useMemo } from 'react'
import { buildActivityTimeline } from '../project-filters'
import { useAppSettingsContext } from '../SettingsContext'
import type { DateFormat, ISODate, ProjectDto } from '../types'
import { formatFullDate } from '../ui-format'
import { Tooltip } from './ui'

export const ACTIVITY_TIMELINE_DAYS = 7

function cellTooltip(date: ISODate, hasProgress: boolean, isCompletedDay: boolean, isToday: boolean, dateFormat: DateFormat) {
  const datePart = `${formatFullDate(date, dateFormat)}${isToday ? ' (Today)' : ''}`
  if (isCompletedDay && hasProgress) return `${datePart} · Completed & progress logged`
  if (isCompletedDay) return `${datePart} · Completed`
  if (hasProgress) return `${datePart} · Progress logged`
  return `${datePart} · No activity`
}

export function ActivityTimeline({
  project,
  today,
  windowDays = ACTIVITY_TIMELINE_DAYS,
  progressDatesByProject,
  variant = 'inline',
  disabled = false,
  onOpenCalendar,
}: {
  project: ProjectDto
  today: ISODate
  windowDays?: number
  progressDatesByProject?: ReadonlyMap<string, ReadonlySet<ISODate>>
  variant?: 'inline' | 'panel'
  disabled?: boolean
  onOpenCalendar?: () => void
}) {
  const { settings } = useAppSettingsContext()
  const days = useMemo(
    () => buildActivityTimeline(project, today, windowDays, progressDatesByProject),
    [project, today, windowDays, progressDatesByProject],
  )
  const activeInWindow = useMemo(
    () => days.filter((day) => day.hasProgress || day.isCompletedDay).length,
    [days],
  )

  if (variant === 'panel') {
    return <div className="detail-timeline-card">
      <div className="detail-timeline-grid" role="img" aria-label={`Activity over the last ${windowDays} days: ${activeInWindow} active ${activeInWindow === 1 ? 'day' : 'days'}`}>
        {days.map((cell) => <Tooltip
          key={cell.date}
          content={cellTooltip(cell.date, cell.hasProgress, cell.isCompletedDay, cell.isToday, settings.dateFormat)}
          delayMs={140}
        >
          <span
            className={`activity-cell ${cell.hasProgress ? 'has-progress' : ''} ${cell.isCompletedDay ? 'is-completed' : ''} ${cell.isToday ? 'is-today' : ''}`}
          />
        </Tooltip>)}
      </div>
      <div className="detail-timeline-caption">
        <span>Last {windowDays} days · {activeInWindow} active {activeInWindow === 1 ? 'day' : 'days'}</span>
        <span>{project.progressCount} total</span>
      </div>
    </div>
  }

  const inlineTooltip = project.progressCount > 0
    ? `${project.progressCount} total ${project.progressCount === 1 ? 'day' : 'days'} logged · ${activeInWindow} in last ${windowDays}d · Click for calendar`
    : 'No activity recorded yet · Click for calendar'

  return <Tooltip content={inlineTooltip} disabled={disabled}>
    <button
      type="button"
      className="activity-timeline-btn"
      disabled={disabled}
      onClick={onOpenCalendar}
      aria-label={project.progressCount > 0
        ? `Activity timeline for ${project.title}: ${project.progressCount} total ${project.progressCount === 1 ? 'day' : 'days'} logged, ${activeInWindow} in last ${windowDays} days. Open progress calendar.`
        : `No activity recorded yet for ${project.title}. Open progress calendar.`}
    >
      <span className={`activity-timeline-grid window-${windowDays}`} aria-hidden="true">
        {days.map((cell) => <span
          key={cell.date}
          className={`activity-cell ${cell.hasProgress ? 'has-progress' : ''} ${cell.isCompletedDay ? 'is-completed' : ''} ${cell.isToday ? 'is-today' : ''}`}
        />)}
      </span>
      <span className="activity-count-tag">{project.progressCount > 0 ? `${project.progressCount}d` : '—'}</span>
    </button>
  </Tooltip>
}
