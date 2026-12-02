import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useAppSettingsContext } from '../SettingsContext'
import type { ISODate } from '../types'
import {
  addDays,
  formatFullDate,
  formatMonthLabel,
  getMonthCalendarLayout,
  getWeekdays,
  getWeekStart,
  shiftMonth,
  todayIsoDate,
} from '../ui-format'
import { ArrowLeftIcon, ArrowRightIcon, CalendarIcon, ChevronDownIcon } from './icons'

function isOutOfBounds(date: ISODate, min?: ISODate, max?: ISODate): boolean {
  if (min && date < min) return true
  if (max && date > max) return true
  return false
}

function clampDate(date: ISODate, min?: ISODate, max?: ISODate): ISODate {
  if (min && date < min) return min
  if (max && date > max) return max
  return date
}

export function DateField({
  id,
  value,
  onChange,
  min,
  max,
  today,
  disabled = false,
  ariaLabel,
  className = '',
  autoFocus = false,
}: {
  id?: string
  value: ISODate
  onChange: (next: ISODate) => void
  min?: ISODate
  max?: ISODate
  today?: ISODate
  disabled?: boolean
  ariaLabel: string
  className?: string
  autoFocus?: boolean
}) {
  const { settings } = useAppSettingsContext()
  const effectiveToday = today ?? todayIsoDate(settings.timeZone)
  const effectiveValue = value || clampDate(effectiveToday, min, max)
  const [open, setOpen] = useState(false)
  const [viewMonth, setViewMonth] = useState(() => effectiveValue.slice(0, 7))
  const [focusedDate, setFocusedDate] = useState<ISODate>(effectiveValue)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const shouldFocusDayRef = useRef(false)
  const generatedId = useId()
  const fieldId = id ?? generatedId

  const weekdays = useMemo(() => getWeekdays(settings.weekStartDay), [settings.weekStartDay])
  const { leading, dates } = useMemo(
    () => getMonthCalendarLayout(viewMonth, settings.weekStartDay),
    [viewMonth, settings.weekStartDay],
  )

  const close = useCallback((restoreFocus = true) => {
    setOpen(false)
    setPosition(null)
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }))
    }
  }, [])

  useEffect(() => {
    if (disabled && open) close(false)
  }, [disabled, open, close])

  const openPopover = () => {
    if (disabled) return
    const seed = clampDate(value || effectiveToday, min, max)
    setFocusedDate(seed)
    setViewMonth(seed.slice(0, 7))
    setPosition(null)
    shouldFocusDayRef.current = true
    setOpen(true)
  }

  useLayoutEffect(() => {
    if (!open || !popoverRef.current) return
    const reposition = (event?: Event) => {
      if (event?.target instanceof Node && popoverRef.current?.contains(event.target)) return
      if (!triggerRef.current || !popoverRef.current) return
      const anchor = triggerRef.current.getBoundingClientRect()
      const bounds = popoverRef.current.getBoundingClientRect()
      const top = anchor.bottom + bounds.height + 6 <= window.innerHeight - 8
        ? anchor.bottom + 6
        : Math.max(8, anchor.top - bounds.height - 6)
      const left = Math.max(8, Math.min(anchor.left, window.innerWidth - bounds.width - 8))
      setPosition((prev) => (prev && prev.top === top && prev.left === left ? prev : { top, left }))
    }
    reposition()

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!popoverRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        close(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, close])

  useEffect(() => {
    if (!open || !position || !shouldFocusDayRef.current) return
    shouldFocusDayRef.current = false
    const cell = popoverRef.current?.querySelector<HTMLButtonElement>(`[data-date="${focusedDate}"]`)
    cell?.focus({ preventScroll: true })
  }, [open, position, focusedDate, viewMonth])

  const moveFocus = (nextDate: ISODate) => {
    const clamped = clampDate(nextDate, min, max)
    shouldFocusDayRef.current = true
    setFocusedDate(clamped)
    const nextMonth = clamped.slice(0, 7)
    if (nextMonth !== viewMonth) setViewMonth(nextMonth)
  }

  const commitDate = (date: ISODate) => {
    if (isOutOfBounds(date, min, max)) return
    onChange(date)
    close(true)
  }

  const handleGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      moveFocus(addDays(focusedDate, -1))
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      moveFocus(addDays(focusedDate, 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveFocus(addDays(focusedDate, -7))
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      moveFocus(addDays(focusedDate, 7))
    } else if (event.key === 'PageUp') {
      event.preventDefault()
      const targetMonth = shiftMonth(viewMonth, -1)
      const dayNum = Math.min(Number(focusedDate.slice(-2)), getMonthCalendarLayout(targetMonth, settings.weekStartDay).dates.length)
      moveFocus(`${targetMonth}-${String(dayNum).padStart(2, '0')}`)
    } else if (event.key === 'PageDown') {
      event.preventDefault()
      const targetMonth = shiftMonth(viewMonth, 1)
      const dayNum = Math.min(Number(focusedDate.slice(-2)), getMonthCalendarLayout(targetMonth, settings.weekStartDay).dates.length)
      moveFocus(`${targetMonth}-${String(dayNum).padStart(2, '0')}`)
    } else if (event.key === 'Home') {
      event.preventDefault()
      moveFocus(getWeekStart(focusedDate, settings.weekStartDay))
    } else if (event.key === 'End') {
      event.preventDefault()
      moveFocus(addDays(getWeekStart(focusedDate, settings.weekStartDay), 6))
    }
  }

  const canJumpToday = !isOutOfBounds(effectiveToday, min, max)
  const displayLabel = value ? formatFullDate(value, settings.dateFormat) : 'Select date…'
  const fallbackTabDate = useMemo(
    () => (dates.includes(focusedDate) ? focusedDate : dates.find((date) => !isOutOfBounds(date, min, max)) ?? dates[0]),
    [dates, focusedDate, min, max],
  )

  return <>
    <button
      ref={triggerRef}
      id={fieldId}
      type="button"
      data-autofocus={autoFocus ? '' : undefined}
      className={`date-field-trigger ${open ? 'is-open' : ''} ${className}`.trim()}
      disabled={disabled}
      aria-label={`${ariaLabel}: ${displayLabel}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? `${fieldId}-popover` : undefined}
      onClick={() => (open ? close(true) : openPopover())}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' && !open) {
          event.preventDefault()
          openPopover()
        }
      }}
    >
      <CalendarIcon size={13} className="date-field-icon" />
      <span className="date-field-value tabular-nums">{displayLabel}</span>
      <ChevronDownIcon size={12} className={`date-field-caret ${open ? 'open' : ''}`} />
    </button>

    {open && createPortal(<div
      ref={popoverRef}
      id={`${fieldId}-popover`}
      role="dialog"
      aria-label={`Choose ${ariaLabel.toLowerCase()}`}
      data-floating-popover
      data-date-field-popover
      className="date-field-popover"
      style={{
        top: position?.top ?? 0,
        left: position?.left ?? 0,
        visibility: position ? 'visible' : 'hidden',
      }}
      onBlur={(event) => {
        const next = event.relatedTarget
        if (next && !event.currentTarget.contains(next) && next !== triggerRef.current) close(false)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close(true)
        }
      }}
    >
      <div className="date-field-header">
        <button
          type="button"
          className="icon-button date-field-nav"
          aria-label="Previous month"
          onClick={() => setViewMonth((current) => shiftMonth(current, -1))}
        ><ArrowLeftIcon size={14} /></button>
        <strong className="date-field-month">{formatMonthLabel(viewMonth)}</strong>
        <button
          type="button"
          className="icon-button date-field-nav"
          aria-label="Next month"
          onClick={() => setViewMonth((current) => shiftMonth(current, 1))}
        ><ArrowRightIcon size={14} /></button>
      </div>

      <div className="date-field-weekdays" aria-hidden="true">
        {weekdays.map((day) => <span key={day}>{day.slice(0, 2)}</span>)}
      </div>

      <div
        className="date-field-grid"
        role="grid"
        aria-label={formatMonthLabel(viewMonth)}
        onKeyDown={handleGridKeyDown}
      >
        {Array.from({ length: leading }, (_, index) => <span key={`lead-${index}`} className="date-field-spacer" aria-hidden="true" />)}
        {dates.map((date) => {
          const isSelected = date === value
          const isToday = date === effectiveToday
          const isDisabled = isOutOfBounds(date, min, max)
          const isFocusTarget = date === fallbackTabDate
          return <button
            key={date}
            type="button"
            data-date={date}
            role="gridcell"
            tabIndex={isFocusTarget ? 0 : -1}
            disabled={isDisabled}
            aria-label={formatFullDate(date, settings.dateFormat)}
            aria-selected={isSelected}
            aria-current={isToday ? 'date' : undefined}
            className={`date-field-day ${isSelected ? 'is-selected' : ''} ${isToday ? 'is-today' : ''}`}
            onClick={() => commitDate(date)}
            onFocus={() => setFocusedDate(date)}
          >
            {Number(date.slice(-2))}
          </button>
        })}
      </div>

      {canJumpToday && <div className="date-field-footer">
        <button
          type="button"
          className="text-button date-field-today-btn"
          onClick={() => commitDate(effectiveToday)}
        >Today ({formatFullDate(effectiveToday, settings.dateFormat)})</button>
      </div>}
    </div>, document.body)}
  </>
}
