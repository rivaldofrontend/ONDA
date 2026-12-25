import type { ProcessingStage } from '../../shared/types'

export const PROGRESS_PREFIX = 'ONDA_PROGRESS:'
export const FILE_PREFIX = 'ONDA_FILE:'

export interface RawYtDlpProgress {
  status?: string
  downloaded_bytes?: number | null
  total_bytes?: number | null
  total_bytes_estimate?: number | null
  speed?: number | null
  eta?: number | null
  elapsed?: number | null
  filename?: string | null
  tmpfilename?: string | null
  fragment_index?: number | null
  fragment_count?: number | null
  ctx_id?: string | null
}

export type ParsedLine =
  | { kind: 'progress'; data: RawYtDlpProgress }
  | { kind: 'file'; path: string }
  | { kind: 'stage'; stage: ProcessingStage; detail: string }

interface StageRule {
  pattern: RegExp
  stage: ProcessingStage
  detail: string
}

const STAGE_RULES: StageRule[] = [
  { pattern: /\[Merger\]/i, stage: 'merging', detail: 'Mesclando vídeo e áudio…' },
  { pattern: /\[ExtractAudio\]/i, stage: 'converting', detail: 'Extraindo e convertendo o áudio…' },
  { pattern: /\[VideoRemuxer\]|\[VideoConvertor\]/i, stage: 'converting', detail: 'Ajustando o contêiner do vídeo…' },
  {
    pattern: /\[EmbedSubtitle\]|\[SubtitlesConvertor\]/i,
    stage: 'embedding',
    detail: 'Incorporando legendas…',
  },
  {
    pattern: /\[EmbedThumbnail\]|\[Metadata\]|\[ModifyChapters\]|\[Fixup[A-Za-z0-9]*\]/i,
    stage: 'finalizing',
    detail: 'Finalizando o arquivo…',
  },
]

/** Interpreta uma linha emitida pelo yt-dlp (stdout ou stderr). */
export function parseYtDlpLine(rawLine: string): ParsedLine | null {
  const line = rawLine.replace(/\r$/, '')
  if (!line) return null

  const fileIndex = line.indexOf(FILE_PREFIX)
  if (fileIndex >= 0) {
    const filePath = line.slice(fileIndex + FILE_PREFIX.length).trim()
    return filePath ? { kind: 'file', path: filePath } : null
  }

  const progressIndex = line.indexOf(PROGRESS_PREFIX)
  if (progressIndex >= 0) {
    const payload = line.slice(progressIndex + PROGRESS_PREFIX.length).trim()
    try {
      const data = JSON.parse(payload) as RawYtDlpProgress
      if (data && typeof data === 'object') return { kind: 'progress', data }
    } catch {
      return null
    }
    return null
  }

  for (const rule of STAGE_RULES) {
    if (rule.pattern.test(line)) {
      return { kind: 'stage', stage: rule.stage, detail: rule.detail }
    }
  }
  return null
}

export interface AggregatedProgress {
  percent: number
  downloadedBytes: number
  totalBytes: number
  speedBps: number
  etaSeconds?: number
  fragmentIndex?: number
  fragmentCount?: number
  tmpPath?: string
  filename?: string
}

function nonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/**
 * Agrega os eventos de progresso de múltiplos arquivos (ex.: vídeo + áudio baixados
 * separadamente para mesclagem) em um único percentual contínuo.
 */
export class ProgressAggregator {
  private readonly files = new Map<string, { downloaded: number; total: number }>()
  private readonly estimatedTotal: number

  constructor(estimatedBytes?: number) {
    this.estimatedTotal = nonNegative(estimatedBytes) ?? 0
  }

  update(raw: RawYtDlpProgress): AggregatedProgress {
    const key = raw.tmpfilename || raw.filename || `arquivo-${raw.ctx_id ?? '0'}`
    const entry = this.files.get(key) ?? { downloaded: 0, total: 0 }

    const downloaded = nonNegative(raw.downloaded_bytes)
    if (downloaded !== undefined) entry.downloaded = Math.max(entry.downloaded, downloaded)

    const total = nonNegative(raw.total_bytes) ?? nonNegative(raw.total_bytes_estimate)
    if (total !== undefined) entry.total = Math.max(entry.total, total)

    if (raw.status === 'finished' && entry.total > 0) {
      entry.downloaded = Math.max(entry.downloaded, entry.total)
    }
    this.files.set(key, entry)

    let downloadedBytes = 0
    let knownTotal = 0
    for (const file of this.files.values()) {
      downloadedBytes += file.downloaded
      knownTotal += file.total
    }

    const totalBytes = Math.max(this.estimatedTotal, knownTotal, downloadedBytes)
    const percent = totalBytes > 0 ? Math.min(100, Math.max(0, (downloadedBytes / totalBytes) * 100)) : 0
    const rawSpeed = raw.status === 'downloading' ? (nonNegative(raw.speed) ?? 0) : 0
    const speedBps = rawSpeed
    const etaSeconds = speedBps > 0 ? Math.max(0, (totalBytes - downloadedBytes) / speedBps) : undefined

    return {
      percent,
      downloadedBytes,
      totalBytes,
      speedBps,
      etaSeconds,
      fragmentIndex: nonNegative(raw.fragment_index),
      fragmentCount: nonNegative(raw.fragment_count),
      tmpPath: typeof raw.tmpfilename === 'string' ? raw.tmpfilename : undefined,
      filename: typeof raw.filename === 'string' ? raw.filename : undefined,
    }
  }
}
