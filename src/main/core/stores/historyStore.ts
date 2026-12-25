import type { HistoryEntry, HistoryStatus, ProviderInfo } from '../../../shared/types'
import type { Logger } from '../logger'
import { JsonFileStore } from './jsonFileStore'

const MAX_HISTORY_ENTRIES = 200

function isProviderInfo(value: unknown): value is ProviderInfo {
  if (!value || typeof value !== 'object') return false
  const provider = value as Record<string, unknown>
  return typeof provider.id === 'string' && typeof provider.name === 'string' && typeof provider.color === 'string'
}

function isHistoryEntry(value: unknown): value is HistoryEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Record<string, unknown>
  const status: HistoryStatus[] = ['completed', 'failed', 'cancelled']
  return (
    typeof entry.id === 'string' &&
    typeof entry.url === 'string' &&
    typeof entry.title === 'string' &&
    typeof entry.mode === 'string' &&
    (entry.mode === 'video' || entry.mode === 'audio') &&
    typeof entry.formatSummary === 'string' &&
    typeof entry.qualityLabel === 'string' &&
    typeof entry.destination === 'string' &&
    status.includes(entry.status as HistoryStatus) &&
    typeof entry.createdAt === 'string' &&
    typeof entry.finishedAt === 'string' &&
    isProviderInfo(entry.provider)
  )
}

function validateHistory(raw: unknown): HistoryEntry[] | null {
  if (!Array.isArray(raw)) return null
  return raw.filter(isHistoryEntry).slice(0, MAX_HISTORY_ENTRIES)
}

export class HistoryStore {
  private readonly file: JsonFileStore<HistoryEntry[]>
  private entries: HistoryEntry[]

  constructor(filePath: string, logger?: Logger) {
    this.file = new JsonFileStore<HistoryEntry[]>(filePath, () => [], {
      logger,
      validate: validateHistory,
    })
    this.entries = this.file.load()
  }

  list(): HistoryEntry[] {
    return this.entries.map((entry) => ({ ...entry }))
  }

  find(id: string): HistoryEntry | undefined {
    return this.entries.find((entry) => entry.id === id)
  }

  /** Insere ou atualiza uma entradamantendo o histórico mais recente primeiro. */
  upsert(entry: HistoryEntry): HistoryEntry[] {
    const filtered = this.entries.filter((item) => item.id !== entry.id)
    this.entries = [entry, ...filtered].slice(0, MAX_HISTORY_ENTRIES)
    this.file.save(this.entries)
    return this.list()
  }

  remove(id: string): HistoryEntry[] {
    const next = this.entries.filter((entry) => entry.id !== id)
    if (next.length !== this.entries.length) {
      this.entries = next
      this.file.save(this.entries)
    }
    return this.list()
  }

  clear(): HistoryEntry[] {
    this.entries = []
    this.file.save(this.entries)
    return []
  }
}
