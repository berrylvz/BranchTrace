import { useCallback, useRef, useState } from 'react'

export interface UndoCommand {
  label: string
  undo: () => Promise<void>
  redo?: () => Promise<void>
}

const MAX_UNDO_STACK = 25

export function useUndoStack() {
  const pastRef = useRef<UndoCommand[]>([])
  const futureRef = useRef<UndoCommand[]>([])
  const busyRef = useRef(false)
  const [state, setState] = useState<{
    undoLabel: string | null
    redoLabel: string | null
  }>({
    undoLabel: null,
    redoLabel: null,
  })

  const syncLabels = useCallback(() => {
    const topPast = pastRef.current[pastRef.current.length - 1]
    const topFuture = futureRef.current[futureRef.current.length - 1]
    setState({
      undoLabel: topPast ? topPast.label : null,
      redoLabel: topFuture ? topFuture.label : null,
    })
  }, [])

  const push = useCallback((command: UndoCommand) => {
    const next = [...pastRef.current, command]
    pastRef.current = next.length > MAX_UNDO_STACK ? next.slice(next.length - MAX_UNDO_STACK) : next
    futureRef.current = []
    syncLabels()
  }, [syncLabels])

  const undo = useCallback(async () => {
    if (busyRef.current) return false
    const top = pastRef.current[pastRef.current.length - 1]
    if (!top) return false
    busyRef.current = true
    pastRef.current = pastRef.current.slice(0, -1)
    if (top.redo) {
      futureRef.current = [...futureRef.current, top]
    }
    syncLabels()
    try {
      await top.undo()
      return true
    } finally {
      busyRef.current = false
    }
  }, [syncLabels])

  const redo = useCallback(async () => {
    if (busyRef.current) return false
    const top = futureRef.current[futureRef.current.length - 1]
    if (!top || !top.redo) return false
    busyRef.current = true
    futureRef.current = futureRef.current.slice(0, -1)
    pastRef.current = [...pastRef.current, top]
    syncLabels()
    try {
      await top.redo()
      return true
    } finally {
      busyRef.current = false
    }
  }, [syncLabels])

  const clear = useCallback(() => {
    pastRef.current = []
    futureRef.current = []
    syncLabels()
  }, [syncLabels])

  return {
    push,
    undo,
    redo,
    clear,
    canUndo: Boolean(state.undoLabel),
    canRedo: Boolean(state.redoLabel),
    undoLabel: state.undoLabel,
    redoLabel: state.redoLabel,
  }
}
