import { FolderOpen, History, ListChecks, Search, Trash2, X } from 'lucide-react'
import type { DownloadJob, HistoryEntry } from '@shared/types'
import type { ActivityFilter, ActivityTab } from '../hooks/useOndaApp'
import { HistoryList } from './HistoryList'
import { QueueItem } from './QueueItem'

interface ActivityPanelProps {
  tab: ActivityTab
  onTabChange(tab: ActivityTab): void
  filter: ActivityFilter
  onFilterChange(filter: ActivityFilter): void
  queue: DownloadJob[]
  filteredQueue: DownloadJob[]
  history: HistoryEntry[]
  filteredHistory: HistoryEntry[]
  historyQuery: string
  onHistoryQueryChange(value: string): void
  onPause(id: string): void
  onResume(id: string): void
  onCancel(id: string): void
  onRetry(id: string): void
  onRemove(id: string): void
  onOpenJobFolder(id: string): void
  onOpenSettings(tab: 'engine' | 'cookies'): void
  onClearFinished(): void
  onClearHistory(): void
  onRemoveHistory(id: string): void
  onOpenHistoryFolder(id: string): void
  onReuseHistory(entry: HistoryEntry): void
  onOpenDownloadDir(): void
}

const TERMINAL = new Set(['completed', 'failed', 'cancelled'])

export function ActivityPanel(props: ActivityPanelProps) {
  const {
    tab,
    onTabChange,
    filter,
    onFilterChange,
    queue,
    filteredQueue,
    history,
    filteredHistory,
    historyQuery,
    onHistoryQueryChange,
  } = props

  const activeCount = queue.filter((job) => !TERMINAL.has(job.status)).length
  const finishedCount = queue.filter((job) => TERMINAL.has(job.status)).length
  const cancelledCount =
    tab === 'queue'
      ? queue.filter((job) => job.status === 'cancelled').length
      : history.filter((entry) => entry.status === 'cancelled').length

  const chips: Array<{ id: ActivityFilter; label: string }> = [{ id: 'all', label: 'Todos' }]
  if (tab === 'queue') chips.push({ id: 'active', label: 'Ativos' })
  chips.push({ id: 'completed', label: 'Concluídos' }, { id: 'failed', label: 'Falhas' })
  if (cancelledCount > 0) chips.push({ id: 'cancelled', label: 'Cancelados' })

  return (
    <aside className="card activity-panel" aria-label="Fila e histórico">
      <div className="activity-head">
        <div className="activity-tabs" role="tablist" aria-label="Atividade">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'queue'}
            className={`activity-tab ${tab === 'queue' ? 'is-active' : ''}`}
            onClick={() => onTabChange('queue')}
          >
            <ListChecks size={15} aria-hidden="true" />
            Fila
            {activeCount > 0 ? <span className="pulse-dot" title={`${activeCount} em andamento`} /> : null}
            <span className="tab-count">{queue.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'history'}
            className={`activity-tab ${tab === 'history' ? 'is-active' : ''}`}
            onClick={() => onTabChange('history')}
          >
            <History size={15} aria-hidden="true" />
            Histórico
            <span className="tab-count">{history.length}</span>
          </button>
        </div>
        <div className="activity-head-actions">
          <button
            type="button"
            className="icon-btn sm"
            onClick={props.onOpenDownloadDir}
            title="Abrir pasta de destino"
            aria-label="Abrir pasta de destino"
          >
            <FolderOpen size={15} />
          </button>
          {tab === 'queue' ? (
            <button
              type="button"
              className="icon-btn sm"
              onClick={props.onClearFinished}
              disabled={finishedCount === 0}
              title="Limpar itens finalizados da fila"
              aria-label="Limpar itens finalizados da fila"
            >
              <Trash2 size={15} />
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn sm danger-hover"
              onClick={props.onClearHistory}
              disabled={history.length === 0}
              title="Limpar todo o histórico"
              aria-label="Limpar todo o histórico"
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      </div>

      {tab === 'queue' && queue.length > 0 ? (
        <div className="activity-toolbar" role="group" aria-label="Filtrar fila">
          {chips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              className={`filter-chip ${filter === chip.id ? 'is-active' : ''}`}
              aria-pressed={filter === chip.id}
              onClick={() => onFilterChange(chip.id)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      ) : null}

      {tab === 'history' && history.length > 0 ? (
        <div className="activity-toolbar is-history">
          <div className="history-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="text"
              value={historyQuery}
              onChange={(event) => onHistoryQueryChange(event.target.value)}
              placeholder="Buscar no histórico…"
              aria-label="Buscar no histórico"
              spellCheck={false}
            />
            {historyQuery ? (
              <button
                type="button"
                className="icon-btn xs"
                onClick={() => onHistoryQueryChange('')}
                title="Limpar busca"
                aria-label="Limpar busca"
              >
                <X size={12} />
              </button>
            ) : null}
          </div>
          <div className="filter-chips" role="group" aria-label="Filtrar histórico">
            {chips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                className={`filter-chip ${filter === chip.id ? 'is-active' : ''}`}
                aria-pressed={filter === chip.id}
                onClick={() => onFilterChange(chip.id)}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="activity-body">
        {tab === 'queue' ? (
          queue.length === 0 ? (
            <div className="activity-empty">
              <span className="activity-empty-icon" aria-hidden="true">
                <ListChecks size={22} />
              </span>
              <strong>Sua fila está vazia</strong>
              <p>Analise um link e clique em baixar. O progresso aparece aqui em tempo real.</p>
            </div>
          ) : filteredQueue.length === 0 ? (
            <div className="activity-empty is-compact">
              <strong>Nenhum item neste filtro</strong>
              <p>Escolha outro filtro para ver o restante da fila.</p>
              <button type="button" className="btn btn-soft btn-xs" onClick={() => onFilterChange('all')}>
                Mostrar todos
              </button>
            </div>
          ) : (
            <div className="queue-list">
              {filteredQueue.map((job) => (
                <QueueItem
                  key={job.id}
                  job={job}
                  onPause={props.onPause}
                  onResume={props.onResume}
                  onCancel={props.onCancel}
                  onRetry={props.onRetry}
                  onRemove={props.onRemove}
                  onOpenFolder={props.onOpenJobFolder}
                  onOpenSettings={props.onOpenSettings}
                />
              ))}
            </div>
          )
        ) : history.length === 0 ? (
          <div className="activity-empty">
            <span className="activity-empty-icon" aria-hidden="true">
              <History size={22} />
            </span>
            <strong>Nenhum download ainda</strong>
            <p>Os downloads concluídos, que falharam ou foram cancelados ficam registrados aqui.</p>
          </div>
        ) : filteredHistory.length === 0 ? (
          <div className="activity-empty is-compact">
            <strong>Nada encontrado no histórico</strong>
            <p>Ajuste a busca ou escolha outro filtro.</p>
            <button
              type="button"
              className="btn btn-soft btn-xs"
              onClick={() => {
                onFilterChange('all')
                onHistoryQueryChange('')
              }}
            >
              Limpar filtros
            </button>
          </div>
        ) : (
          <HistoryList
            items={filteredHistory}
            onOpenFolder={props.onOpenHistoryFolder}
            onRemove={props.onRemoveHistory}
            onReuse={props.onReuseHistory}
          />
        )}
      </div>
    </aside>
  )
}
