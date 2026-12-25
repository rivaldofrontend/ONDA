import { AlertTriangle, Cookie, Info, RefreshCw, RotateCcw, Wrench } from 'lucide-react'
import type { AppError, ErrorCode } from '@shared/types'

interface InspectErrorProps {
  error: AppError
  onRetry(): void
  onOpenSettings(): void
  onOpenEngine(): void
}

const COOKIE_CODES: ErrorCode[] = ['COOKIES_INVALID', 'LOGIN_REQUIRED', 'AGE_RESTRICTED', 'ACCESS_BLOCKED']
const ENGINE_CODES: ErrorCode[] = ['YTDLP_MISSING', 'EXTRACTION_FAILED', 'UNSUPPORTED_URL', 'POSTPROCESSING_FAILED']
const LINK_CODES: ErrorCode[] = ['INVALID_URL', 'PLAYLIST_UNSUPPORTED', 'LIVE_UNSUPPORTED']

export function InspectError({ error, onRetry, onOpenSettings, onOpenEngine }: InspectErrorProps) {
  const isLinkProblem = LINK_CODES.includes(error.code)
  const isCookieProblem = COOKIE_CODES.includes(error.code)
  const isEngineProblem = ENGINE_CODES.includes(error.code)
  const missingYtDlp = error.code === 'YTDLP_MISSING'

  return (
    <section className="card error-card" role="alert">
      <div className="error-icon" aria-hidden="true">
        <AlertTriangle size={22} />
      </div>
      <span className="error-eyebrow">Não foi possível analisar o link</span>
      <h2>{error.title}</h2>
      <p className="error-message">{error.message}</p>
      {error.hint ? (
        <div className="error-hint">
          <Info size={15} aria-hidden="true" />
          <span>{error.hint}</span>
        </div>
      ) : null}

      <div className="error-actions">
        {missingYtDlp ? (
          <button type="button" className="btn btn-accent" onClick={onOpenEngine}>
            <Wrench size={15} aria-hidden="true" />
            Abrir Motor
          </button>
        ) : null}
        {isCookieProblem ? (
          <button type="button" className={`btn ${missingYtDlp ? 'btn-soft' : 'btn-accent'}`} onClick={onOpenSettings}>
            <Cookie size={15} aria-hidden="true" />
            Configurar cookies
          </button>
        ) : null}
        {isEngineProblem && !missingYtDlp && !isLinkProblem ? (
          <button type="button" className="btn btn-soft" onClick={onOpenEngine}>
            <RefreshCw size={15} aria-hidden="true" />
            Abrir Motor
          </button>
        ) : null}
        {!isLinkProblem || error.code === 'LIVE_UNSUPPORTED' ? (
          <button
            type="button"
            className={`btn ${missingYtDlp || isCookieProblem ? 'btn-ghost' : 'btn-accent'}`}
            onClick={onRetry}
          >
            <RotateCcw size={15} aria-hidden="true" />
            Tentar novamente
          </button>
        ) : null}
      </div>

      {isLinkProblem ? (
        <p className="error-footnote">Edite o link na barra superior e pressione Enter para analisar de novo.</p>
      ) : null}

      {error.detail ? (
        <details className="error-details">
          <summary>Detalhes técnicos</summary>
          <pre>{error.detail}</pre>
        </details>
      ) : null}
    </section>
  )
}
