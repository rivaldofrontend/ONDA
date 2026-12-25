import { CircleCheck, CircleSlash, CircleX, FolderOpen, RotateCcw, X } from 'lucide-react'
import type { HistoryEntry } from '@shared/types'
import { formatBytes, formatFullDate, formatWhen } from '../lib/format'
import { Thumbnail } from './Thumbnail'

interface HistoryListProps {
  items: HistoryEntry[]
  onOpenFolder(id: string): void
  onRemove(id: string): void
  onReuse(entry: HistoryEntry): void
}

const STATUS_LABEL: Record<HistoryEntry['status'], string> = {
  completed: 'Concluído',
  failed: 'Falhou',
  cancelled: 'Cancelado',
}

export function HistoryList({ items, onOpenFolder, onRemove, onReuse }: HistoryListProps) {
  return (
    <div className="history-list">
      {items.map((entry) => {
        const StatusIcon = entry.status === 'completed' ? CircleCheck : entry.status === 'failed' ? CircleX : CircleSlash
        return (
          <article key={entry.id} className={`history-item status-${entry.status}`} aria-label={`Histórico: ${entry.title}`}>
            <Thumbnail
              src={entry.thumbnail}
              alt=""
              tint={entry.provider.color}
              mode={entry.mode}
              className="history-thumb"
              iconSize={14}
            />
            <div className="history-info">
              <h4 title={entry.title}>{entry.title}</h4>
              <div className="history-meta">
                <span className="job-provider">
                  <span className="dot" style={{ background: entry.provider.color }} />
                  {entry.provider.name}
                </span>
                <span className="meta-sep">·</span>
                <span className="history-quality">{entry.qualityLabel}</span>
              </div>
              <div className={`history-sub is-${entry.status}`}>
                <StatusIcon size={13} aria-hidden="true" />
                <span>{STATUS_LABEL[entry.status]}</span>
                <span className="meta-sep">·</span>
                <span title={formatFullDate(entry.finishedAt)}>{formatWhen(entry.finishedAt)}</span>
                {entry.fileSize ? (
                  <>
                    <span className="meta-sep">·</span>
                    <span>{formatBytes(entry.fileSize)}</span>
                  </>
                ) : null}
              </div>
              {entry.status === 'failed' && entry.error ? (
                <div className="history-error" title={entry.error.hint ?? entry.error.message}>
                  {entry.error.title}
                </div>
              ) : null}
            </div>
            <div className="history-actions">
              {entry.status === 'completed' ? (
                <button
                  type="button"
                  className="icon-btn sm"
                  onClick={() => onOpenFolder(entry.id)}
                  title="Abrir pasta do arquivo"
                  aria-label="Abrir pasta do arquivo"
                >
                  <FolderOpen size={14} />
                </button>
              ) : null}
              <button
                type="button"
                className="icon-btn sm"
                onClick={() => onReuse(entry)}
                title="Analisar este link novamente"
                aria-label="Analisar este link novamente"
              >
                <RotateCcw size={14} />
              </button>
              <button
                type="button"
                className="icon-btn sm danger-hover"
                onClick={() => onRemove(entry.id)}
                title="Remover do histórico"
                aria-label="Remover do histórico"
              >
                <X size={14} />
              </button>
            </div>
          </article>
        )
      })}
    </div>
  )
}
