import fs from 'node:fs'
import path from 'node:path'
import {
  AUDIO_FORMATS,
  VIDEO_CONTAINERS,
  type AppInfo,
  type AppSettings,
  type AudioFormatId,
  type BootstrapPayload,
  type DependenciesStatus,
  type DependencyProgress,
  type DownloadJob,
  type DownloadPlan,
  type EnqueueDownloadRequest,
  type HistoryEntry,
  type HistoryStatus,
  type MediaInfo,
  type SettingsPatch,
  type VideoContainer,
} from '../../shared/types'
import { DependencyManager, type ToolName } from '../core/dependencyManager'
import { DownloadEngine } from '../core/downloadEngine'
import { AppErrorException, appError, fail, toAppError } from '../core/errors'
import { buildDownloadPlan } from '../core/formatMapper'
import { createLogger, type Logger } from '../core/logger'
import { HistoryStore } from '../core/stores/historyStore'
import {
  MAX_CONCURRENCY,
  MIN_CONCURRENCY,
  SettingsStore,
  createDefaultSettings,
} from '../core/stores/settingsStore'
import { DEFAULT_FILENAME_TEMPLATE } from '../core/ytDlpArgs'
import { YtDlpAdapter, ensureCookiesFile, looksLikeNetscapeCookies } from '../core/ytDlpAdapter'
import { InspectService } from './inspectService'
import { ThumbnailCache } from './thumbnailCache'

export interface AppCorePaths {
  userDataDir: string
  /** resources/bin (embarcado) — em dev aponta para a pasta do projeto. */
  bundledBinDir: string
  /** Pasta "Downloads" do usuário; o destino padrão será <defaultDownloadsRoot>/Onda. */
  defaultDownloadsRoot: string
  version: string
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  consoleLogs?: boolean
}

export interface AppCoreEvents {
  onJobUpdated?: (job: DownloadJob) => void
  onJobRemoved?: (jobId: string) => void
  onHistoryUpdated?: (history: HistoryEntry[]) => void
  onSettingsUpdated?: (settings: AppSettings) => void
  onDepsProgress?: (progress: DependencyProgress) => void
  onDepsUpdated?: (status: DependenciesStatus) => void
}

const EMPTY_DEPENDENCIES: DependenciesStatus = {
  ytDlp: { available: false, path: null, version: null, source: null },
  ffmpeg: { available: false, path: null, version: null, source: null },
  checkedAt: new Date(0).toISOString(),
}

function unavailableDependencies(): DependenciesStatus {
  return {
    ytDlp: { ...EMPTY_DEPENDENCIES.ytDlp },
    ffmpeg: { ...EMPTY_DEPENDENCIES.ffmpeg },
    checkedAt: new Date(0).toISOString(),
  }
}

export function historyEntryFromJob(job: DownloadJob): HistoryEntry | null {
  if (job.status !== 'completed' && job.status !== 'failed' && job.status !== 'cancelled') return null
  return {
    id: job.id,
    url: job.url,
    title: job.title,
    thumbnail: job.thumbnail,
    provider: { ...job.provider },
    mode: job.mode,
    formatSummary: job.formatSummary,
    qualityLabel: job.qualityLabel,
    destination: job.destination,
    filePath: job.filePath,
    fileName: job.fileName,
    fileSize: job.fileSize,
    status: job.status as HistoryStatus,
    error: job.error ? { ...job.error } : undefined,
    createdAt: job.createdAt,
    finishedAt: job.completedAt ?? new Date().toISOString(),
  }
}

/**
 * Valida e normaliza um patch de configurações antes de persistir.
 * Regras de caminho e cookies são verificadas no disco; nunca registra o conteúdo dos cookies.
 */
export function validateSettingsPatch(current: AppSettings, patch: SettingsPatch): SettingsPatch {
  if (!patch || typeof patch !== 'object') {
    fail('INVALID_INPUT', 'Configurações inválidas', 'Os dados enviados para atualizar as configurações são inválidos.')
  }
  const validated: SettingsPatch = {}

  if (patch.downloadDir !== undefined) {
    if (typeof patch.downloadDir !== 'string' || !patch.downloadDir.trim()) {
      fail('INVALID_INPUT', 'Pasta de destino inválida', 'Escolha uma pasta de destino válida.')
    }
    const resolved = path.resolve(patch.downloadDir.trim())
    if (!path.isAbsolute(resolved)) {
      fail('INVALID_INPUT', 'Pasta de destino inválida', 'O caminho da pasta de destino precisa ser absoluto.')
    }
    try {
      fs.mkdirSync(resolved, { recursive: true })
      if (!fs.statSync(resolved).isDirectory()) throw new Error('O caminho não é uma pasta.')
    } catch (error) {
      fail('PERMISSION_DENIED', 'Não foi possível usar esta pasta', 'A pasta de destino não pôde ser criada ou acessada.', {
        hint: 'Escolha outra pasta com permissão de escrita.',
        detail: error instanceof Error ? error.message : String(error),
      })
    }
    validated.downloadDir = resolved
  }

  if (patch.cookiesFile !== undefined) {
    if (patch.cookiesFile === null || patch.cookiesFile === '') {
      validated.cookiesFile = null
    } else if (typeof patch.cookiesFile === 'string') {
      const resolved = path.resolve(patch.cookiesFile.trim())
      try {
        ensureCookiesFile(resolved)
        const handle = fs.openSync(resolved, 'r')
        try {
          const buffer = Buffer.alloc(64 * 1024)
          const bytesRead = fs.readSync(handle, buffer, 0, buffer.length, 0)
          const sample = buffer.subarray(0, bytesRead).toString('utf8')
          if (!looksLikeNetscapeCookies(sample)) {
            fail('COOKIES_INVALID', 'Arquivo de cookies inválido', 'O arquivo selecionado não parece estar no formato Netscape (cookies.txt).', {
              hint: 'Exporte os cookies no formato Netscape e selecione o arquivo novamente em Configurações → Cookies.',
            })
          }
        } finally {
          fs.closeSync(handle)
        }
      } catch (error) {
        if (error instanceof AppErrorException) throw error
        fail('COOKIES_INVALID', 'Não foi possível ler o arquivo de cookies', 'O arquivo selecionado não pôde ser aberto.', {
          hint: 'Verifique as permissões do arquivo e tente novamente.',
          detail: error instanceof Error ? error.message : String(error),
        })
      }
      validated.cookiesFile = resolved
    } else {
      fail('INVALID_INPUT', 'Arquivo de cookies inválido', 'O caminho do arquivo de cookies precisa ser texto ou nulo.')
    }
  }

  if (patch.maxConcurrent !== undefined) {
    if (
      typeof patch.maxConcurrent !== 'number' ||
      !Number.isInteger(patch.maxConcurrent) ||
      patch.maxConcurrent < MIN_CONCURRENCY ||
      patch.maxConcurrent > MAX_CONCURRENCY
    ) {
      fail('INVALID_INPUT', 'Limite de downloads inválido', `Escolha entre ${MIN_CONCURRENCY} e ${MAX_CONCURRENCY} downloads simultâneos.`)
    }
    validated.maxConcurrent = patch.maxConcurrent
  }

  if (patch.defaultQuality !== undefined) {
    if (typeof patch.defaultQuality !== 'string' || !/^(best|\d{3,4})$/.test(patch.defaultQuality)) {
      fail('INVALID_INPUT', 'Qualidade padrão inválida', 'Escolha uma qualidade padrão válida.')
    }
    validated.defaultQuality = patch.defaultQuality
  }

  if (patch.defaultContainer !== undefined) {
    if (!VIDEO_CONTAINERS.includes(patch.defaultContainer as VideoContainer)) {
      fail('INVALID_INPUT', 'Contêiner padrão inválido', 'Escolha MP4 ou MKV como contêiner padrão.')
    }
    validated.defaultContainer = patch.defaultContainer
  }

  if (patch.defaultAudioFormat !== undefined) {
    if (!AUDIO_FORMATS.includes(patch.defaultAudioFormat as AudioFormatId)) {
      fail('INVALID_INPUT', 'Formato de áudio padrão inválido', 'Escolha um formato de áudio válido (MP3, AAC, Opus, FLAC ou WAV).')
    }
    validated.defaultAudioFormat = patch.defaultAudioFormat
  }

  // Mantém a referência a `current` para validações futuras que dependam do estado atual.
  void current
  return validated
}

/**
 * Núcleo de aplicação (sem dependência direta de Electron): stores, dependências,
 * inspeção, fila de download e histórico. A camada IPC e a UI apenas orquestram chamadas.
 */
export class AppCore {
  readonly logger: Logger
  readonly userDataDir: string
  readonly managedBinDir: string
  readonly thumbnailDir: string
  readonly logFile: string
  readonly info: AppInfo

  private readonly settingsStore: SettingsStore
  private readonly historyStore: HistoryStore
  private readonly dependencies: DependencyManager
  private readonly thumbnails: ThumbnailCache
  private readonly adapter: YtDlpAdapter
  private readonly engine: DownloadEngine
  private readonly inspector: InspectService
  private events: AppCoreEvents
  private depsStatus: DependenciesStatus = unavailableDependencies()
  private initialized = false

  constructor(
    paths: AppCorePaths,
    events: AppCoreEvents = {},
  ) {
    this.events = events
    this.userDataDir = paths.userDataDir
    this.managedBinDir = path.join(paths.userDataDir, 'bin')
    this.thumbnailDir = path.join(paths.userDataDir, 'thumbnails')
    this.logFile = path.join(paths.userDataDir, 'logs', 'onda.log')
    const platform = paths.platform ?? process.platform
    const env = paths.env ?? process.env

    fs.mkdirSync(this.userDataDir, { recursive: true })
    this.logger = createLogger({
      filePath: this.logFile,
      console: paths.consoleLogs ?? false,
    })
    const log = this.logger.child('core')
    log.info('Inicializando núcleo do Onda.', {
      version: paths.version,
      platform,
      userDataDir: paths.userDataDir,
    })

    const defaultDownloadDir = path.join(paths.defaultDownloadsRoot, 'Onda')
    const defaults = createDefaultSettings(defaultDownloadDir)
    this.settingsStore = new SettingsStore(path.join(paths.userDataDir, 'settings.json'), defaults, this.logger)
    this.historyStore = new HistoryStore(path.join(paths.userDataDir, 'history.json'), this.logger)

    // Garante que o destino padrão/atual exista, sem impedir a inicialização em caso de falha.
    const initialSettings = this.settingsStore.get()
    try {
      fs.mkdirSync(initialSettings.downloadDir, { recursive: true })
    } catch (error) {
      log.warn('Não foi possível criar a pasta de destino inicial.', {
        downloadDir: initialSettings.downloadDir,
        error,
      })
    }

    this.dependencies = new DependencyManager({
      platform,
      env,
      managedDir: this.managedBinDir,
      bundledDir: paths.bundledBinDir,
      logger: this.logger,
    })
    this.thumbnails = new ThumbnailCache(this.thumbnailDir, this.logger)
    this.adapter = new YtDlpAdapter(this.logger)

    this.engine = new DownloadEngine({
      adapter: this.adapter,
      concurrency: initialSettings.maxConcurrent,
      logger: this.logger,
      onJobUpdated: (job) => this.events.onJobUpdated?.(job),
      onJobRemoved: (jobId) => this.events.onJobRemoved?.(jobId),
      onTerminal: (job) => this.handleTerminal(job),
    })

    this.inspector = new InspectService({
      adapter: this.adapter,
      getYtDlpPath: () => this.dependencies.getYtDlpBinary(),
      getSettings: () => this.settingsStore.get(),
      cacheThumbnail: (url) => this.thumbnails.cache(url),
      logger: this.logger,
    })

    this.info = {
      version: paths.version,
      platform,
      userDataDir: this.userDataDir,
      logFile: this.logFile,
    }
  }

  setEvents(events: AppCoreEvents): void {
    this.events = events
  }

  async init(): Promise<void> {
    if (this.initialized) return
    this.initialized = true
    try {
      fs.mkdirSync(this.managedBinDir, { recursive: true })
    } catch (error) {
      this.logger.warn('Não foi possível criar a pasta de binários gerenciados.', { error })
    }
    this.depsStatus = await this.dependencies.checkAll()
    this.logger.info('Dependências verificadas.', {
      ytDlp: { available: this.depsStatus.ytDlp.available, version: this.depsStatus.ytDlp.version, source: this.depsStatus.ytDlp.source },
      ffmpeg: { available: this.depsStatus.ffmpeg.available, version: this.depsStatus.ffmpeg.version, source: this.depsStatus.ffmpeg.source },
      cookiesEnabled: Boolean(this.settingsStore.get().cookiesFile),
    })
  }

  getBootstrap(): BootstrapPayload {
    return {
      settings: this.settingsStore.get(),
      dependencies: this.getDependencies(),
      queue: this.engine.getJobs(),
      history: this.historyStore.list(),
      info: { ...this.info },
    }
  }

  getSettings(): AppSettings {
    return this.settingsStore.get()
  }

  getDependencies(): DependenciesStatus {
    return {
      ytDlp: { ...this.depsStatus.ytDlp },
      ffmpeg: { ...this.depsStatus.ffmpeg },
      checkedAt: this.depsStatus.checkedAt,
    }
  }

  async refreshDependencies(): Promise<DependenciesStatus> {
    this.depsStatus = await this.dependencies.checkAll()
    this.emitDepsUpdated()
    return this.getDependencies()
  }

  async installYtDlp(): Promise<DependenciesStatus> {
    if (this.engine.getActiveCount() > 0) {
      fail('INVALID_INPUT', 'Downloads em andamento', 'Aguarde os downloads ativos terminarem antes de atualizar o yt-dlp.', {
        hint: 'Pause ou cancele os downloads ativos e tente novamente.',
      })
    }
    if (this.dependencies.isInstalling()) {
      fail('INVALID_INPUT', 'Instalação em andamento', 'O yt-dlp já está sendo instalado. Aguarde a conclusão.')
    }
    try {
      const status = await this.dependencies.installYtDlp((progress) => {
        try {
          this.events.onDepsProgress?.(progress)
        } catch (error) {
          this.logger.warn('Falha ao emitir progresso de dependência.', { error })
        }
      })
      this.depsStatus = status
      this.emitDepsUpdated()
      return this.getDependencies()
    } catch (error) {
      const appErr = error instanceof AppErrorException ? error.appError : toAppError(error)
      this.logger.error('Instalação do yt-dlp falhou.', { code: appErr.code, detail: appErr.detail })
      throw error instanceof AppErrorException ? error : new AppErrorException(appErr)
    }
  }

  async inspect(url: string): Promise<MediaInfo> {
    return this.inspector.inspect(url)
  }

  enqueue(request: EnqueueDownloadRequest): DownloadJob {
    const record = this.inspector.getRecord(request.inspectionId)
    if (!record) {
      fail('INVALID_INPUT', 'Prévia expirada', 'Os dados desta análise expiraram ou o aplicativo foi reiniciado.', {
        hint: 'Analise o link novamente e clique em baixar.',
      })
    }

    let plan: DownloadPlan
    try {
      plan = buildDownloadPlan(record.catalog, request.selection, record.media.subtitles)
    } catch (error) {
      if (error instanceof AppErrorException) throw error
      throw new AppErrorException(toAppError(error))
    }

    const ytDlpPath = this.dependencies.getYtDlpBinary()
    if (!ytDlpPath) {
      fail('YTDLP_MISSING', 'yt-dlp não encontrado', 'O motor de extração yt-dlp não está instalado.', {
        hint: 'Use "Instalar yt-dlp" na faixa de dependências ou em Configurações → Motor.',
      })
    }

    const settings = this.settingsStore.get()
    ensureCookiesFile(settings.cookiesFile)

    const ffmpegPath = this.dependencies.getFfmpegBinary()
    const needsFfmpeg =
      plan.mode === 'audio' ||
      plan.needsMerge ||
      Boolean(plan.remuxContainer) ||
      Boolean(plan.subtitle?.embed)
    if (needsFfmpeg && !ffmpegPath) {
      fail('FFMPEG_MISSING', 'ffmpeg não encontrado', 'O ffmpeg é necessário para mesclar vídeo + áudio e converter formatos.', {
        hint: 'Instale o ffmpeg (veja Configurações → Motor) e tente novamente.',
      })
    }

    try {
      fs.mkdirSync(settings.downloadDir, { recursive: true })
      if (!fs.statSync(settings.downloadDir).isDirectory()) throw new Error('O destino não é uma pasta.')
    } catch (error) {
      fail('PERMISSION_DENIED', 'Pasta de destino indisponível', 'Não foi possível acessar a pasta de destino para salvar o arquivo.', {
        hint: 'Escolha outra pasta de destino na barra superior ou em Configurações.',
        detail: error instanceof Error ? error.message : String(error),
      })
    }

    const job = this.engine.enqueue({
      url: record.media.url,
      title: record.media.title,
      thumbnail: record.media.thumbnail,
      provider: record.provider,
      uploader: record.media.uploader,
      mode: plan.mode,
      formatSummary: plan.formatSummary,
      qualityLabel: plan.qualityLabel,
      destination: settings.downloadDir,
      filenameTemplate: DEFAULT_FILENAME_TEMPLATE,
      plan,
      runtime: {
        ytDlpPath,
        ffmpegPath: ffmpegPath ?? null,
        cookiesFile: settings.cookiesFile,
      },
    })
    this.logger.info('Download enfileirado.', {
      jobId: job.id,
      mode: plan.mode,
      selector: plan.selector,
      summary: plan.formatSummary,
      needsMerge: plan.needsMerge,
      subtitles: plan.subtitle ? `${plan.subtitle.lang}${plan.subtitle.auto ? ' (auto)' : ''}${plan.subtitle.embed ? ' embed' : ''}` : undefined,
    })
    return job
  }

  pauseJob(id: string): DownloadJob {
    const job = this.engine.pause(id)
    if (!job) fail('INVALID_INPUT', 'Item não encontrado', 'Este download não está mais na fila.')
    return job
  }

  resumeJob(id: string): DownloadJob {
    const job = this.engine.resume(id)
    if (!job) fail('INVALID_INPUT', 'Item não encontrado', 'Este download não está mais na fila.')
    return job
  }

  cancelJob(id: string): DownloadJob {
    const job = this.engine.cancel(id)
    if (!job) fail('INVALID_INPUT', 'Item não encontrado', 'Este download não está mais na fila.')
    return job
  }

  retryJob(id: string): DownloadJob {
    const job = this.engine.retry(id)
    if (!job) fail('INVALID_INPUT', 'Item não encontrado', 'Este download não está mais na fila.')
    return job
  }

  removeJob(id: string): void {
    const removed = this.engine.remove(id)
    if (!removed) fail('INVALID_INPUT', 'Item não encontrado', 'Este download não está mais na fila.')
  }

  clearFinishedJobs(): string[] {
    return this.engine.clearFinished()
  }

  updateSettings(patch: SettingsPatch): AppSettings {
    const validated = validateSettingsPatch(this.settingsStore.get(), patch)
    const updated = this.settingsStore.update(validated)
    this.engine.setConcurrency(updated.maxConcurrent)
    this.logger.info('Configurações atualizadas.', {
      keys: Object.keys(validated),
      downloadDir: updated.downloadDir,
      maxConcurrent: updated.maxConcurrent,
      cookiesEnabled: Boolean(updated.cookiesFile),
    })
    try {
      this.events.onSettingsUpdated?.(updated)
    } catch (error) {
      this.logger.warn('Falha ao emitir evento de configurações.', { error })
    }
    return updated
  }

  getHistory(): HistoryEntry[] {
    return this.historyStore.list()
  }

  removeHistoryEntry(id: string): HistoryEntry[] {
    const list = this.historyStore.remove(id)
    this.emitHistory(list)
    return list
  }

  clearHistory(): HistoryEntry[] {
    const list = this.historyStore.clear()
    this.logger.info('Histórico limpo.')
    this.emitHistory(list)
    return list
  }

  findHistoryEntry(id: string): HistoryEntry | undefined {
    return this.historyStore.find(id)
  }

  findJob(id: string): DownloadJob | null {
    return this.engine.getJob(id)
  }

  getActiveDownloadCount(): number {
    return this.engine.getActiveCount()
  }

  dispose(): void {
    this.logger.info('Encerrando núcleo do Onda.')
    this.engine.dispose()
  }

  // -------------------------------------------------------------------------

  private handleTerminal(job: DownloadJob): void {
    const entry = historyEntryFromJob(job)
    if (!entry) return
    try {
      const list = this.historyStore.upsert(entry)
      this.emitHistory(list)
      this.logger.info('Histórico atualizado.', { jobId: job.id, status: entry.status })
    } catch (error) {
      this.logger.error('Falha ao persistir histórico.', { jobId: job.id, error })
    }
  }

  private emitHistory(list: HistoryEntry[]): void {
    try {
      this.events.onHistoryUpdated?.(list)
    } catch (error) {
      this.logger.warn('Falha ao emitir histórico.', { error })
    }
  }

  private emitDepsUpdated(): void {
    try {
      this.events.onDepsUpdated?.(this.getDependencies())
    } catch (error) {
      this.logger.warn('Falha ao emitir status de dependências.', { error })
    }
  }
}

/** Mensagem padrão para ferramenta ausente (reutilizada pela UI via AppError). */
export function missingToolError(tool: ToolName) {
  if (tool === 'yt-dlp') {
    return appError('YTDLP_MISSING', 'yt-dlp não encontrado', 'O motor de extração yt-dlp não está instalado.', {
      hint: 'Use "Instalar yt-dlp" na faixa de dependências ou em Configurações → Motor.',
    })
  }
  return appError('FFMPEG_MISSING', 'ffmpeg não encontrado', 'O ffmpeg é necessário para mesclar vídeo + áudio e converter formatos.', {
    hint: 'Instale o ffmpeg (veja Configurações → Motor) e tente novamente.',
  })
}
