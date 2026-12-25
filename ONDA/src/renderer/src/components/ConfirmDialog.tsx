import { useEffect, useRef } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { ConfirmState } from '../hooks/useOndaApp'

interface ConfirmDialogProps {
  state: ConfirmState
  onCancel(): void
  onConfirm(): void
}

export function ConfirmDialog({ state, onCancel, onConfirm }: ConfirmDialogProps) {
  const confirmRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    confirmRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onCancel])

  return (
    <div
      className="modal-overlay is-confirm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <div
        className="modal-card confirm-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-desc"
      >
        <span className={`confirm-icon ${state.tone === 'danger' ? 'is-danger' : ''}`} aria-hidden="true">
          <AlertTriangle size={20} />
        </span>
        <h3 id="confirm-title">{state.title}</h3>
        <p id="confirm-desc">{state.message}</p>
        <div className="confirm-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancelar
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={`btn ${state.tone === 'danger' ? 'btn-danger' : 'btn-accent'}`}
            onClick={onConfirm}
          >
            {state.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
