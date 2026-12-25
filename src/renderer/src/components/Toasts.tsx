import { CheckCircle2, CircleAlert, Info, X } from 'lucide-react'
import type { Toast } from '../hooks/useOndaApp'

interface ToastsProps {
  toasts: Toast[]
  onDismiss(id: number): void
}

const ICONS = {
  success: CheckCircle2,
  error: CircleAlert,
  info: Info,
} as const

export function Toasts({ toasts, onDismiss }: ToastsProps) {
  if (toasts.length === 0) return null
  return (
    <div className="toast-stack" aria-live="polite" aria-relevant="additions">
      {toasts.map((toast) => {
        const Icon = ICONS[toast.kind]
        return (
          <div key={toast.id} className={`toast is-${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
            <span className="toast-icon" aria-hidden="true">
              <Icon size={17} />
            </span>
            <div className="toast-text">
              <strong>{toast.title}</strong>
              {toast.message ? <p>{toast.message}</p> : null}
              {toast.action ? (
                <button
                  type="button"
                  className="toast-action"
                  onClick={() => {
                    toast.action?.run()
                    onDismiss(toast.id)
                  }}
                >
                  {toast.action.label}
                </button>
              ) : null}
            </div>
            <button type="button" className="icon-btn xs toast-close" onClick={() => onDismiss(toast.id)} aria-label="Fechar notificação">
              <X size={13} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
