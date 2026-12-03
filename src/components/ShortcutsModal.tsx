import { useEffect, useMemo } from 'react'
import { detectPlatformOs } from '../platform'
import type { DesktopOs } from '../platform'
import { getAppShortcuts } from '../shortcuts'
import type { ShortcutItem } from '../shortcuts'
import { KeyboardIcon } from './icons'
import { Modal } from './ui'

const CATEGORIES: readonly ShortcutItem['category'][] = ['Navigation', 'Actions', 'Editing & Trees']

export function ShortcutsModal({
  singleKeyEnabled,
  os,
  onClose,
}: {
  singleKeyEnabled: boolean
  os?: DesktopOs
  onClose: () => void
}) {
  const effectiveOs = os ?? detectPlatformOs()
  const shortcuts = useMemo(() => getAppShortcuts(effectiveOs), [effectiveOs])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return <Modal
    title="Keyboard Shortcuts"
    description={singleKeyEnabled
      ? 'Press any shortcut when no text input is focused.'
      : 'Single-key shortcuts are disabled in Settings; modifier shortcuts remain active.'}
    className="shortcuts-modal"
    onClose={onClose}
  >
    <div className="shortcuts-modal-groups">
      {CATEGORIES.map((category) => {
        const items = shortcuts.filter((item) => item.category === category)
        return <section key={category} className="shortcuts-modal-group" aria-label={category}>
          <h3 className="shortcuts-modal-heading">{category}</h3>
          <div className="shortcut-list">
            {items.map((item) => <div
              key={item.label}
              className={`shortcut-row ${item.singleKey && !singleKeyEnabled ? 'is-muted' : ''}`}
            >
              <span className="shortcut-label">
                {item.label}
                {item.singleKey && !singleKeyEnabled && <span className="shortcut-disabled-tag">Disabled</span>}
              </span>
              <span className="shortcut-keys">
                {item.keys.map((key) => <kbd key={key}>{key}</kbd>)}
              </span>
            </div>)}
          </div>
        </section>
      })}
    </div>
    <div className="shortcuts-modal-footer">
      <span className="muted"><KeyboardIcon size={13} /> Tip: press <kbd>?</kbd> anytime to toggle this reference.</span>
      <button type="button" className="secondary-button btn-sm" data-autofocus onClick={onClose}>Close</button>
    </div>
  </Modal>
}
