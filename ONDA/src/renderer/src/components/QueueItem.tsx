import type { ReactNode } from 'react'
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Cookie,
  FolderOpen,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'
import type { DownloadJob } from '@shared/types'
import {
  directoryDisplay,
  formatBytes,
  formatEta,
  formatSpeed,
  formatWhen,
  stageLabel,
} from '../lib/format'
import { Thumbnail } from './Thumbnail'

interface QueueItemProps {
  job: DownloadJob
  onPause(id: string): void
  onResume(id: string): void
  onCancel(id: string): void
  onRetry(id: string): void
  onRemove(id: string): void
  onOpenFolder(id: string): void
  onOpenSettings(tab: 'engine' | 'cookies'): void
}

function ProgressBar({
  percent = 0,
  tone = 'mint',
  indeterminate = false,
}: {
  percent?: number
  tone?: 'mint' | 'amber'
  indeterminate?: boolean
}) {
  if (indeterminate) {
    return (
      <div className="progress-track is-indeterminate" role="progressbar" aria-label="Processando arquivo">
        <div className="progress-fill is-mint is-indeterminate" />
      </div>
    )
  }
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0))
  return (
    <div
      className="progress-track"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      aria-label="Progresso do download"
    >
      <div className={`progress-fill is-${tone}`} style={{ width: `${clamped}%` }} />
    </div>
  )
}

export function QueueItem({
  job,
  onPause,
  onResume,
  onCancel,
  onRetry,
  onRemove,
  onOpenFolder,
  onOpenSettings,
}: QueueItemProps) {
  const { status, progress } = job
  const percent = Math.max(0, Math.min(100, progress.percent))
  const percentLabel = `${Math.floor(percent)}%`

  let body: ReactNode = null

  if (status === 'downloading') {
    const speed = formatSpeed(progress.speedBps)
    const eta = progress.etaSeconds !== undefined ? `faltam ${formatEta(progress.etaSeconds)}` : ''
    const detail = [progress.speedBps > 0 ? speed : 'Iniciando…', eta].filter(Boolean).join(' · ')
    const bytesTitle = `${formatBytes(progress.downloadedBytes)} de ${formatBytes(progress.totalBytes)}`
    const fragment =
      progress.fragmentCount && progress.fragmentCount > 1
        ? ` · fragmento ${progress.fragmentIndex ?? 0}/${progress.fragmentCount}`
        : ''
    body = (
      <div className="job-progress">
        <div className="job-status-line">
          <span className="status-pct" title={`${bytesTitle}${fragment}`}>
            {percentLabel}
          </span>
          <span className="status-detail" title={`${bytesTitle}${fragment}`}>
            {detail}
          </span>
          <span className="job-inline-actions">
            <button
              type="button"
              className="icon-btn sm"
              onClick={() => onPause(job.id)}
              title="Pausar download"
              aria-label="Pausar download"
            >
              <Pause size={14} />
            </button>
            <button
              type="button"
              className="icon-btn sm danger-hover"
              onClick={() => onCancel(job.id)}
              title="Cancelar download"
              aria-label="Cancelar download"
            >
              <X size={15} />
            </button>
          </span>
        </div>
        <ProgressBar percent={percent} tone="mint" />
      </div>
    )
  } else if (status === 'processing') {
    body = (
      <div className="job-progress">
        <div className="job-status-line">
          <span className="status-processing">
            <LoaderCircle size={13} className="spin" aria-hidden="true" />
            {stageLabel(progress.stage)}
          </span>
          <span className="job-inline-actions">
            <button
              type="button"
              className="icon-btn sm danger-hover"
              onClick={() => onCancel(job.id)}
              title="Cancelar processamento"
              aria-label="Cancelar processamento"
            >
              <X size={15} />
            </button>
          </span>
        </div>
        <ProgressBar indeterminate />
      </div>
    )
  } else if (status === 'queued') {
    body = (
      <div className="job-status-line is-quiet">
        <span className="status-quiet">
          <Clock size={13} aria-hidden="true" />
          Aguardando na fila
        </span>
        <span className="job-inline-actions">
          <button
            type="button"
            className="icon-btn sm"
            onClick={() => onPause(job.id)}
            title="Pausar (mantém na fila como pausado)"
            aria-label="Pausar download na fila"
          >
            <Pause size={14} />
          </button>
          <button
            type="button"
            className="icon-btn sm danger-hover"
            onClick={() => onCancel(job.id)}
            title="Cancelar download"
            aria-label="Cancelar download"
          >
            <X size={15} />
          </button>
        </span>
      </div>
    )
  } else if (status === 'paused') {
    body = (
      <div className="job-progress">
        <div className="job-status-line">
          <span className="status-paused">
            <Pause size={12} aria-hidden="true" />
            Pausado{percent > 0 ? ` · ${percentLabel}` : ''}
          </span>
          <span className="job-inline-actions">
            <button type="button" className="btn btn-accent btn-xs" onClick={() => onResume(job.id)} title="Retomar download">
              <Play size={12} aria-hidden="true" />
              Retomar
            </button>
            <button
              type="button"
              className="icon-btn sm danger-hover"
              onClick={() => onCancel(job.id)}
              title="Cancelar e descartar arquivos parciais"
              aria-label="Cancelar download"
            >
              <X size={15} />
            </button>
            <button
              type="button"
              className="icon-btn sm"
              onClick={() => onRemove(job.id)}
              title="Remover da fila e descartar parciais"
              aria-label="Remover da fila"
            >
              <Trash2 size={14} />
            </button>
          </span>
        </div>
        {percent > 0 ? <ProgressBar percent={percent} tone="amber" /> : null}
      </div>
    )
  } else if (status === 'completed') {
    body = (
      <div className="job-result">
        <span className="result-icon is-success" aria-hidden="true">
          <CheckCircle2 size={16} />
        </span>
        <div className="result-text">
          <span className="result-line">
            <strong title={job.fileName ?? job.filePath ?? ''}>{job.fileName ?? 'Arquivo concluído'}</strong>
            <span className="result-size">{formatBytes(job.fileSize)}</span>
          </span>
          <span className="result-sub" title={job.filePath}>
            {formatWhen(job.completedAt)} · {directoryDisplay(job.destination)}
          </span>
        </div>
        <span className="job-inline-actions">
          <button type="button" className="btn btn-soft btn-xs" onClick={() => onOpenFolder(job.id)} title="Mostrar arquivo na pasta">
            <FolderOpen size={13} aria-hidden="true" />
            Abrir pasta
          </button>
          <button
            type="button"
            className="icon-btn sm"
            onClick={() => onRemove(job.id)}
            title="Remover da fila"
            aria-label="Remover da fila"
          >
            <X size={14} />
          </button>
        </span>
      </div>
    )
  } else if (status === 'failed') {
    const code = job.error?.code
    const cookieRelated = code !== undefined && ['COOKIES_INVALID', 'LOGIN_REQUIRED', 'AGE_RESTRICTED', 'ACCESS_BLOCKED'].includes(code)
    const engineRelated = code !== undefined && ['YTDLP_MISSING', 'FFMPEG_MISSING', 'EXTRACTION_FAILED'].includes(code)
    body = (
      <>
        <div className="job-error">
          <div className="job-error-head">
            <AlertTriangle size={14} aria-hidden="true" />
            <strong>{job.error?.title ?? 'Falha no download'}</strong>
          </div>
          <p>{job.error?.message ?? 'O download não pôde ser concluído.'}</p>
          {job.error?.hint ? <p className="job-error-hint">{job.error.hint}</p> : null}
          {job.error?.detail ? (
            <details className="error-details is-compact">
              <summary>Detalhes técnicos</summary>
              <pre>{job.error.detail}</pre>
            </details>
          ) : null}
        </div>
        <div className="job-footer-actions">
          {cookieRelated ? (
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => onOpenSettings('cookies')}>
              <Cookie size={13} aria-hidden="true" />
              Abrir cookies
            </button>
          ) : null}
          {engineRelated ? (
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => onOpenSettings('engine')}>
              <Wrench size={13} aria-hidden="true" />
              Abrir Motor
            </button>
          ) : null}
          <span className="job-footer-spacer" />
          <button type="button" className="btn btn-soft btn-xs" onClick={() => onRetry(job.id)}>
            <RotateCcw size={12} aria-hidden="true" />
            Tentar novamente
          </button>
          <button
            type="button"
            className="icon-btn sm"
            onClick={() => onRemove(job.id)}
            title="Remover da fila"
            aria-label="Remover da fila"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </>
    )
  } else {
    // cancelled
    body = (
      <div className="job-status-line is-quiet">
        <span className="status-quiet">
          <Ban size={13} aria-hidden="true" />
          Cancelado{job.completedAt ? ` · ${formatWhen(job.completedAt)}` : ''}
        </span>
        <span className="job-inline-actions">
          <button type="button" className="btn btn-soft btn-xs" onClick={() => onRetry(job.id)} title="Baixar novamente">
            <RotateCcw size={12} aria-hidden="true" />
            Baixar de novo
          </button>
          <button
            type="button"
            className="icon-btn sm"
            onClick={() => onRemove(job.id)}
            title="Remover da fila"
            aria-label="Remover da fila"
          >
            <X size={14} />
          </button>
        </span>
      </div>
    )
  }

  return (
    <article className={`job-card tone-${status}`} aria-label={`Download: ${job.title}`}>
      <div className="job-main">
        <Thumbnail
          src={job.thumbnail}
          alt=""
          tint={job.provider.color}
          mode={job.mode}
          className="job-thumb"
          iconSize={16}
        />
        <div className="job-info">
          <h4 className="job-title" title={job.title}>
            {job.title}
          </h4>
          <div className="job-meta">
            <span className="job-provider">
              <span className="dot" style={{ background: job.provider.color }} />
              {job.provider.name}
            </span>
            <span className="meta-sep">·</span>
            <span className="job-quality" title={job.qualityLabel}>
              {job.qualityLabel}
            </span>
          </div>
          <div className="job-summary" title={job.formatSummary}>
            {job.formatSummary}
          </div>
        </div>
      </div>
      {body}
    </article>
  )
}
