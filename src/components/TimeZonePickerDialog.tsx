import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  formatTimeInTimeZone,
  getSystemTimeZone,
  getTimeZoneOffsetLabel,
  listAvailableTimeZones,
  SYSTEM_TIME_ZONE,
  todayInTimeZone,
} from '../timezones'
import type { DateFormat } from '../types'
import { formatMonthDay } from '../ui-format'
import { CheckIcon, CloseIcon, GlobeIcon, MonitorIcon, SearchIcon } from './icons'
import { Modal } from './ui'

interface PickerEntry {
  value: string
  title: string
  subtitle: string
  offsetLabel: string
  preview: string
  isSystem?: boolean
  section: 'system' | 'popular' | 'all'
}

export function TimeZonePickerDialog({
  currentValue,
  dateFormat,
  systemTimeZoneId,
  busy = false,
  onSelect,
  onClose,
}: {
  currentValue: string
  dateFormat: DateFormat
  systemTimeZoneId?: string
  busy?: boolean
  onSelect: (nextTimeZone: string) => Promise<void> | void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(currentValue)
  const [submitting, setSubmitting] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const [snapshotNow] = useState(() => new Date())
  const effectiveSystemId = systemTimeZoneId || getSystemTimeZone()
  const systemOffset = useMemo(
    () => getTimeZoneOffsetLabel(effectiveSystemId, snapshotNow),
    [effectiveSystemId, snapshotNow],
  )
  const allOptions = useMemo(() => listAvailableTimeZones(snapshotNow), [snapshotNow])

  const entries = useMemo<PickerEntry[]>(() => {
    const normalized = query.trim().toLowerCase()
    const formatPreview = (tzId: string) => (
      `${formatMonthDay(todayInTimeZone(tzId, snapshotNow), dateFormat)} · ${formatTimeInTimeZone(tzId, snapshotNow)}`
    )

    const systemEntry: PickerEntry = {
      value: SYSTEM_TIME_ZONE,
      title: 'System Default',
      subtitle: `${effectiveSystemId} (${systemOffset})`,
      offsetLabel: systemOffset,
      preview: formatPreview(effectiveSystemId),
      isSystem: true,
      section: 'system',
    }

    if (normalized) {
      const result: PickerEntry[] = []
      const systemSearch = `system default auto local ${effectiveSystemId} ${systemOffset}`.toLowerCase()
      if (systemSearch.includes(normalized)) {
        result.push(systemEntry)
      }
      const matched = allOptions
        .filter((opt) => opt.searchText.includes(normalized))
        .sort((a, b) => Number(b.isPopular) - Number(a.isPopular) || a.offsetMinutes - b.offsetMinutes || a.id.localeCompare(b.id))
      for (const opt of matched) {
        result.push({
          value: opt.id,
          title: opt.id,
          subtitle: opt.region === 'UTC' ? 'Coordinated Universal Time' : `${opt.city} · ${opt.region}`,
          offsetLabel: opt.offsetLabel,
          preview: formatPreview(opt.id),
          section: 'all',
        })
      }
      return result
    }

    const popular = allOptions
      .filter((opt) => opt.isPopular)
      .sort((a, b) => a.offsetMinutes - b.offsetMinutes || a.id.localeCompare(b.id))
      .map<PickerEntry>((opt) => ({
        value: opt.id,
        title: opt.id,
        subtitle: opt.region === 'UTC' ? 'Coordinated Universal Time' : `${opt.city} · ${opt.region}`,
        offsetLabel: opt.offsetLabel,
        preview: formatPreview(opt.id),
        section: 'popular',
      }))

    const others = allOptions
      .filter((opt) => !opt.isPopular)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map<PickerEntry>((opt) => ({
        value: opt.id,
        title: opt.id,
        subtitle: opt.region === 'UTC' ? 'Coordinated Universal Time' : `${opt.city} · ${opt.region}`,
        offsetLabel: opt.offsetLabel,
        preview: formatPreview(opt.id),
        section: 'all',
      }))

    return [systemEntry, ...popular, ...others]
  }, [allOptions, dateFormat, effectiveSystemId, query, snapshotNow, systemOffset])

  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    active?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const commit = async (value: string) => {
    if (busy || submitting) return
    if (value === currentValue) {
      onClose()
      return
    }
    setSubmitting(true)
    try {
      await onSelect(value)
      onClose()
    } finally {
      setSubmitting(false)
    }
  }

  const moveSelection = (delta: number) => {
    if (entries.length === 0) return
    const currentIndex = Math.max(0, entries.findIndex((item) => item.value === selected))
    const nextIndex = Math.min(entries.length - 1, Math.max(0, currentIndex + delta))
    setSelected(entries[nextIndex].value)
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    void commit(selected)
  }

  const isDisabled = busy || submitting

  return <Modal
    title="Select Time Zone"
    description="Choose System Default or a standard IANA time zone. Daylight saving time is handled automatically."
    onClose={onClose}
    busy={isDisabled}
    className="tz-picker-modal"
  >
    <form onSubmit={handleSubmit} className="plan-picker-form">
      <div className="plan-picker-search">
        <span className="project-search-icon" aria-hidden="true"><SearchIcon size={14} /></span>
        <input
          ref={searchRef}
          type="search"
          className="form-input plan-picker-search-input"
          data-autofocus
          value={query}
          disabled={isDisabled}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query) {
              event.preventDefault()
              event.stopPropagation()
              setQuery('')
            } else if (event.key === 'ArrowDown') {
              event.preventDefault()
              moveSelection(1)
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              moveSelection(-1)
            }
          }}
          placeholder="Search city, region, IANA ID, or offset (e.g. Shanghai, UTC+8)…"
          aria-label="Search time zones"
        />
        {query && <button
          type="button"
          className="icon-button search-clear-btn"
          aria-label="Clear search"
          onClick={() => { setQuery(''); searchRef.current?.focus() }}
        ><CloseIcon size={12} /></button>}
      </div>

      <div
        ref={listRef}
        className="move-tree-list tz-picker-list"
        role="listbox"
        aria-label="Available time zones"
      >
        {entries.length === 0 ? <div className="plan-picker-empty">
          No matching time zones. Try searching by city (e.g. Tokyo, London) or offset (e.g. UTC+8).
        </div> : entries.map((entry, index) => {
          const prevSection = index > 0 ? entries[index - 1].section : null
          const showSectionHeader = !query.trim() && entry.section !== prevSection && entry.section !== 'system'
          const isSelected = entry.value === selected
          const isCurrent = entry.value === currentValue
          return <div key={entry.value}>
            {showSectionHeader && <div className="tz-group-heading">
              {entry.section === 'popular' ? 'Common Time Zones' : 'All IANA Time Zones'}
            </div>}
            <button
              type="button"
              role="option"
              aria-selected={isSelected}
              disabled={isDisabled}
              className={`move-tree-option tz-picker-option ${isSelected ? 'selected' : ''} ${entry.isSystem ? 'is-root-option' : ''}`}
              onClick={() => setSelected(entry.value)}
              onDoubleClick={() => void commit(entry.value)}
            >
              <span className="tz-option-icon" aria-hidden="true">
                {entry.isSystem ? <MonitorIcon size={14} /> : <GlobeIcon size={14} />}
              </span>
              <span className="tz-option-copy">
                <span className="tz-option-title">{entry.title}</span>
                <small className="tz-option-subtitle">{entry.subtitle}</small>
              </span>
              <span className="tz-option-meta">
                <span className="move-option-badge">{entry.offsetLabel}</span>
                <span className="tz-option-time tabular-nums">{entry.preview}</span>
                {isCurrent && <span className="move-current-badge">Current</span>}
                {isSelected && <span className="move-selected-check" aria-hidden="true"><CheckIcon size={13} strokeWidth={2.4} /></span>}
              </span>
            </button>
          </div>
        })}
      </div>

      <div className="dialog-actions">
        <button type="button" className="secondary-button" disabled={isDisabled} onClick={onClose}>Cancel</button>
        <button type="submit" className="primary-button" disabled={isDisabled}>
          {submitting ? 'Applying…' : 'Apply Time Zone'}
        </button>
      </div>
    </form>
  </Modal>
}
