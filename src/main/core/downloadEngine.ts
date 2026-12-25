import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  DownloadJob,
  DownloadPlan,
  DownloadProgress,
  ProviderInfo,
  ProcessingStage,
} from '../../shared/types'
import type { AdapterDownloadTask, AdapterRuntime } from './ytDlpArgs'
import { AppErrorException, fail, toAppError } from './errors'
import type { Logger } from './logger'
import type { AdapterDownloadResult, AdapterProgressEvent, DownloadAdapter } from './ytDlpAdapter'

export interface EnqueueJobInput {
  url: string
  title: string
  thumbnail?: string
  provider: ProviderInfo
  uploader?: string
  mode: 'video' | 'audio'
  formatSummary: string
  qualityLabel: string
  destination: string
  filenameTemplate: string
  plan: DownloadPlan
  runtime: AdapterRuntime
}

export interface DownloadEngineOptions {
  adapter: DownloadAdapter
  concurrency: number
  logger: Logger
  now?: () => Date
  createId?: () => string
  progressIntervalMs?: number
  onJobUpdated?: (job: DownloadJob) => void
  onJobRemoved?: (jobId: string) => void
  /** Disparado quando um job entra em estado terminal (completed, failed ou cancelled). */
  onTerminal?: (job: DownloadJob) => void
}

type AbortIntent = 'pause' | 'cancel' | 'shutdown'

interface ActiveRun {
  controller: AbortController
  intent: AbortIntent | null
}

interface JobEntry {
  job: DownloadJob
  task: AdapterDownloadTask
  runtime: AdapterRuntime
  active: ActiveRun | null
  partialFiles: Set<string>
}

function createInitialProgress(): DownloadProgress {
  return {
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    speedBps: 0,
    etaSeconds: undefined,
    stage: 'downloading',
  }
}

function cloneJob(job: DownloadJob): DownloadJob {
  return {
    ...job,
    provider: { ...job.provider },
    progress: { ...job.progress },
    error: job.error ? { ...job.error } : undefined,
  }
}

function isTerminal(status: DownloadJob['status']): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled'
}

function clampConcurrency(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(10, Math.max(1, Math.round(value)))
}

function removePartialFiles(files: Set<string>, logger: Logger): void {
  for (const filePath of files) {
    try {
      fs.rmSync(filePath, { force: true })
    } catch (error) {
      logger.debug('Não foi possível remover arquivo parcial.', { filePath, error })
    }
  }
}

/**
 * Fila de downloads com concorrência limitada, pausa/retomada e cancelamento.
 *
 * Pausa: o processo é encerrado de forma limpa e os arquivos parciais são preservados;
 * ao retomar, o yt-dlp continua a partir do `.part` existente (--continue).
 * Cancelamento: o processo é encerrado e os arquivos parciais rastreados são removidos.
 *
 * O motor depende apenas da interface DownloadAdapter, não do yt-dlp diretamente.
 */
export class DownloadEngine {
  private readonly entries = new Map<string, JobEntry>()
  private readonly adapter: DownloadAdapter
  private readonly logger: Logger
  private readonly log: Logger
  private readonly now: () => Date
  private readonly createId: () => string
  private readonly progressIntervalMs: number
  private concurrency: number
  private disposed = false
  private readonly options: DownloadEngineOptions

  constructor(options: DownloadEngineOptions) {
    this.options = options
    this.adapter = options.adapter
    this.logger = options.logger
    this.log = options.logger.child('queue')
    this.now = options.now ?? (() => new Date())
    this.createId = options.createId ?? (() => crypto.randomUUID())
    this.progressIntervalMs = options.progressIntervalMs ?? 110
    this.concurrency = clampConcurrency(options.concurrency)
  }

  getJobs(): DownloadJob[] {
    return [...this.entries.values()].map((entry) => cloneJob(entry.job))
  }

  getJob(id: string): DownloadJob | null {
    const entry = this.entries.get(id)
    return entry ? cloneJob(entry.job) : null
  }

  getActiveCount(): number {
    let count = 0
    for (const entry of this.entries.values()) {
      if (entry.active && (entry.job.status === 'downloading' || entry.job.status === 'processing')) count += 1
    }
    return count
  }

  getConcurrency(): number {
    return this.concurrency
  }

  setConcurrency(value: number): void {
    this.concurrency = clampConcurrency(value)
    this.pump()
  }

  enqueue(input: EnqueueJobInput): DownloadJob {
    if (this.disposed) {
      fail('INTERNAL_ERROR', 'Motor encerrado', 'O motor de download foi encerrado e não aceita novos jobs.')
    }
    const nowIso = this.now().toISOString()
    const job: DownloadJob = {
      id: this.createId(),
      url: input.url,
      title: input.title,
      thumbnail: input.thumbnail,
      provider: { ...input.provider },
      uploader: input.uploader,
      mode: input.mode,
      formatSummary: input.formatSummary,
      qualityLabel: input.qualityLabel,
      destination: input.destination,
      status: 'queued',
      progress: createInitialProgress(),
      createdAt: nowIso,
      attempts: 0,
    }
    const entry: JobEntry = {
      job,
      task: {
        url: input.url,
        destination: input.destination,
        filenameTemplate: input.filenameTemplate,
        plan: input.plan,
        title: input.title,
      },
      runtime: { ...input.runtime },
      active: null,
      partialFiles: new Set<string>(),
    }
    this.entries.set(job.id, entry)
    const snapshot = cloneJob(job)
    this.emitUpdated(entry)
    this.log.info('Job adicionado à fila.', {
      jobId: job.id,
      provider: job.provider.id,
      mode: job.mode,
      summary: job.formatSummary,
      destination: job.destination,
    })
    this.pump()
    return snapshot
  }

  pause(id: string): DownloadJob | null {
    const entry = this.entries.get(id)
    if (!entry) return null
    const { job } = entry
    if (job.status === 'queued') {
      job.status = 'paused'
      job.progress = { ...job.progress, speedBps: 0, etaSeconds: undefined }
      this.emitUpdated(entry)
      this.log.info('Job pausado na fila.', { jobId: id })
      return cloneJob(job)
    }
    if ((job.status === 'downloading' || job.status === 'processing') && entry.active) {
      entry.active.intent = 'pause'
      job.status = 'paused'
      job.progress = { ...job.progress, speedBps: 0, etaSeconds: undefined }
      this.emitUpdated(entry)
      this.log.info('Pausa solicitada.', { jobId: id })
      entry.active.controller.abort()
      return cloneJob(job)
    }
    return cloneJob(job)
  }

  resume(id: string): DownloadJob | null {
    const entry = this.entries.get(id)
    if (!entry) return null
    if (entry.job.status !== 'paused') return cloneJob(entry.job)
    entry.job.status = 'queued'
    entry.job.error = undefined
    this.emitUpdated(entry)
    this.log.info('Job retomado.', { jobId: id })
    this.pump()
    return cloneJob(entry.job)
  }

  cancel(id: string): DownloadJob | null {
    const entry = this.entries.get(id)
    if (!entry) return null
    const { job } = entry
    if (isTerminal(job.status)) return cloneJob(job)

    job.status = 'cancelled'
    job.completedAt = this.now().toISOString()
    job.progress = { ...job.progress, speedBps: 0, etaSeconds: undefined }
    job.error = undefined
    this.emitUpdated(entry)
    this.emitTerminal(entry)

    if (entry.active) {
      entry.active.intent = 'cancel'
      entry.active.controller.abort()
    } else {
      removePartialFiles(entry.partialFiles, this.log)
      entry.partialFiles.clear()
    }
    this.log.info('Job cancelado.', { jobId: id })
    return cloneJob(job)
  }

  retry(id: string): DownloadJob | null {
    const entry = this.entries.get(id)
    if (!entry) return null
    const { job } = entry
    if (job.status !== 'failed' && job.status !== 'cancelled') return cloneJob(job)
    job.status = 'queued'
    job.error = undefined
    job.filePath = undefined
    job.fileName = undefined
    job.fileSize = undefined
    job.completedAt = undefined
    job.progress = createInitialProgress()
    entry.partialFiles.clear()
    this.emitUpdated(entry)
    this.log.info('Job reenfileirado.', { jobId: id })
    this.pump()
    return cloneJob(job)
  }

  remove(id: string): boolean {
    const entry = this.entries.get(id)
    if (!entry) return false
    const { job } = entry
    if (job.status === 'downloading' || job.status === 'processing') {
      fail('INVALID_INPUT', 'Download em andamento', 'Cancele o download antes de removê-lo da fila.', {
        hint: 'Use o botão Cancelar e depois remova o item.',
      })
    }
    if (entry.active) {
      // Job pausado cujo processo ainda está encerrando: o `finally` do runJob
      // descarta os parciais rastreados assim que o processo terminar.
      entry.active.intent = 'cancel'
      entry.active.controller.abort()
    } else if (job.status !== 'completed') {
      removePartialFiles(entry.partialFiles, this.log)
      entry.partialFiles.clear()
    }
    this.entries.delete(id)
    this.safeCall(this.options.onJobRemoved, id, 'onJobRemoved')
    this.log.info('Job removido da fila.', { jobId: id, status: job.status })
    this.pump()
    return true
  }

  clearFinished(): string[] {
    const removed: string[] = []
    for (const [id, entry] of [...this.entries.entries()]) {
      if (entry.active) continue
      if (!isTerminal(entry.job.status)) continue
      this.entries.delete(id)
      removed.push(id)
      this.safeCall(this.options.onJobRemoved, id, 'onJobRemoved')
    }
    if (removed.length > 0) this.log.info('Itens finalizados removidos da fila.', { count: removed.length })
    return removed
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const entry of this.entries.values()) {
      if (entry.active) {
        entry.active.intent = 'shutdown'
        entry.active.controller.abort()
      }
    }
    this.log.info('Motor de download encerrado.')
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private pump(): void {
    if (this.disposed) return
    let activeCount = 0
    for (const entry of this.entries.values()) {
      if (entry.active) activeCount += 1
    }
    for (const entry of this.entries.values()) {
      if (activeCount >= this.concurrency) break
      if (entry.active) continue
      if (entry.job.status !== 'queued') continue
      activeCount += 1
      this.startEntry(entry)
    }
  }

  private startEntry(entry: JobEntry): void {
    const active: ActiveRun = { controller: new AbortController(), intent: null }
    entry.active = active
    void this.runJob(entry, active)
  }

  private async runJob(entry: JobEntry, active: ActiveRun): Promise<void> {
    const { job } = entry
    const startedAt = this.now().toISOString()
    job.status = 'downloading'
    job.startedAt = job.startedAt ?? startedAt
    job.attempts += 1
    job.error = undefined
    job.progress = { ...job.progress, stage: 'downloading', speedBps: 0, etaSeconds: undefined }
    this.emitUpdated(entry)
    this.log.info('Download iniciado.', {
      jobId: job.id,
      attempt: job.attempts,
      selector: entry.task.plan.selector,
    })

    let lastProgressAt = 0
    let pendingProgress: AdapterProgressEvent | null = null
    let trailingTimer: NodeJS.Timeout | null = null

    const clearTrailing = (): void => {
      if (trailingTimer) {
        clearTimeout(trailingTimer)
        trailingTimer = null
      }
    }

    const flushProgress = (): void => {
      trailingTimer = null
      if (!pendingProgress) return
      if (active.intent) return
      if (!this.entries.has(job.id)) return
      const event = pendingProgress
      pendingProgress = null
      lastProgressAt = Date.now()
      job.progress = {
        ...job.progress,
        percent: Math.min(100, Math.max(0, event.percent)),
        downloadedBytes: Math.max(0, event.downloadedBytes),
        totalBytes: Math.max(0, event.totalBytes),
        speedBps: Math.max(0, event.speedBps),
        etaSeconds: event.etaSeconds,
        fragmentIndex: event.fragmentIndex,
        fragmentCount: event.fragmentCount,
        stage: job.status === 'processing' ? job.progress.stage : 'downloading',
      }
      this.emitUpdated(entry)
    }

    const hooks = {
      signal: active.controller.signal,
      onProgress: (event: AdapterProgressEvent): void => {
        if (active.intent || !this.entries.has(job.id)) return
        pendingProgress = event
        const elapsed = Date.now() - lastProgressAt
        if (elapsed >= this.progressIntervalMs) {
          clearTrailing()
          flushProgress()
        } else if (!trailingTimer) {
          trailingTimer = setTimeout(flushProgress, Math.max(20, this.progressIntervalMs - elapsed))
          trailingTimer.unref?.()
        }
      },
      onStage: (stage: ProcessingStage, _detail: string): void => {
        if (active.intent || !this.entries.has(job.id)) return
        clearTrailing()
        pendingProgress = null
        if (job.status !== 'processing') {
          job.status = 'processing'
          job.progress = {
            ...job.progress,
            percent: 100,
            speedBps: 0,
            etaSeconds: undefined,
            stage,
          }
          this.emitUpdated(entry)
          this.log.info('Job em pós-processamento.', { jobId: job.id, stage })
        } else {
          job.progress = { ...job.progress, stage, speedBps: 0, etaSeconds: undefined }
          this.emitUpdated(entry)
        }
      },
      onPartialFile: (filePath: string): void => {
        if (filePath) entry.partialFiles.add(filePath)
      },
    }

    try {
      const result: AdapterDownloadResult = await this.adapter.download(entry.task, entry.runtime, hooks)
      if (active.intent) return
      clearTrailing()
      const completedAt = this.now().toISOString()
      let statSize: number | undefined
      if (result.fileSize === undefined && result.filePath) {
        try {
          statSize = fs.statSync(result.filePath).size
        } catch {
          statSize = undefined
        }
      }
      const finalSize =
        result.fileSize ?? statSize ?? Math.max(job.progress.totalBytes, job.progress.downloadedBytes)
      job.status = 'completed'
      job.completedAt = completedAt
      job.filePath = result.filePath
      job.fileName = path.basename(result.filePath)
      job.fileSize = finalSize
      job.error = undefined
      job.progress = {
        ...job.progress,
        percent: 100,
        downloadedBytes: finalSize,
        totalBytes: finalSize,
        speedBps: 0,
        etaSeconds: undefined,
        stage: 'done',
      }
      entry.partialFiles.clear()
      this.emitUpdated(entry)
      this.emitTerminal(entry)
      this.log.info('Download concluído.', {
        jobId: job.id,
        file: job.fileName,
        bytes: finalSize,
        attempts: job.attempts,
      })
    } catch (error) {
      if (active.intent) return
      clearTrailing()
      const appErr = error instanceof AppErrorException ? error.appError : toAppError(error)
      job.status = 'failed'
      job.completedAt = this.now().toISOString()
      job.error = appErr
      job.progress = {
        ...job.progress,
        speedBps: 0,
        etaSeconds: undefined,
        stage: job.progress.stage === 'done' ? 'finalizing' : job.progress.stage,
      }
      this.emitUpdated(entry)
      this.emitTerminal(entry)
      this.log.warn('Download falhou.', { jobId: job.id, code: appErr.code, detail: appErr.detail })
    } finally {
      clearTrailing()
      if (active.intent === 'cancel') {
        removePartialFiles(entry.partialFiles, this.log)
        entry.partialFiles.clear()
      }
      if (entry.active === active) entry.active = null
      if (active.intent !== 'shutdown') this.pump()
    }
  }

  private emitUpdated(entry: JobEntry): void {
    this.safeCall(this.options.onJobUpdated, cloneJob(entry.job), 'onJobUpdated')
  }

  private emitTerminal(entry: JobEntry): void {
    this.safeCall(this.options.onTerminal, cloneJob(entry.job), 'onTerminal')
  }

  private safeCall<T>(callback: ((arg: T) => void) | undefined, arg: T, name: string): void {
    if (!callback) return
    try {
      callback(arg)
    } catch (error) {
      this.logger.error('Callback do motor lançou exceção.', { callback: name, error })
    }
  }
}
