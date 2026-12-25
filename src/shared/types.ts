/**
 * Contratos de domínio compartilhados entre main, preload e renderer.
 * Mantidos livres de APIs do Node/Electron para poderem ser importados em qualquer camada.
 */

export type ProviderId =
  | 'youtube'
  | 'vimeo'
  | 'tiktok'
  | 'instagram'
  | 'x'
  | 'facebook'
  | 'soundcloud'
  | 'twitch'
  | 'dailymotion'
  | 'reddit'
  | 'direct'
  | 'generic'

export interface ProviderInfo {
  id: ProviderId
  name: string
  color: string
}

export type UrlErrorCode =
  | 'EMPTY_URL'
  | 'INVALID_URL'
  | 'UNSUPPORTED_PROTOCOL'
  | 'PLAYLIST_UNSUPPORTED'
  | 'CHANNEL_UNSUPPORTED'

export interface UrlValidation {
  valid: boolean
  input: string
  normalizedUrl?: string
  provider?: ProviderInfo
  message?: string
  code?: UrlErrorCode
}

export type ErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_URL'
  | 'PLAYLIST_UNSUPPORTED'
  | 'LIVE_UNSUPPORTED'
  | 'YTDLP_MISSING'
  | 'FFMPEG_MISSING'
  | 'GEO_RESTRICTED'
  | 'ACCESS_BLOCKED'
  | 'LOGIN_REQUIRED'
  | 'AGE_RESTRICTED'
  | 'DRM_PROTECTED'
  | 'PRIVATE_VIDEO'
  | 'UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'UNSUPPORTED_URL'
  | 'EXTRACTION_FAILED'
  | 'DISK_FULL'
  | 'PERMISSION_DENIED'
  | 'COOKIES_INVALID'
  | 'OUTPUT_NOT_FOUND'
  | 'POSTPROCESSING_FAILED'
  | 'CANCELLED'
  | 'INTERNAL_ERROR'

export interface AppError {
  code: ErrorCode
  title: string
  message: string
  hint?: string
  /** Diagnóstico técnico da ferramenta (nunca inclui o conteúdo de cookies). */
  detail?: string
  retryable: boolean
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: AppError }

// ---------------------------------------------------------------------------
// Mídia e formatos
// ---------------------------------------------------------------------------

export const STANDARD_HEIGHTS = [4320, 2160, 1440, 1080, 720, 480, 360, 240, 144] as const

export const AUDIO_FORMATS = ['mp3', 'aac', 'opus', 'flac', 'wav'] as const
export type AudioFormatId = (typeof AUDIO_FORMATS)[number]

export const VIDEO_CONTAINERS = ['mp4', 'mkv'] as const
export type VideoContainer = (typeof VIDEO_CONTAINERS)[number]

export interface VideoQualityOption {
  /** 'best' ou o bucket de resolução, ex.: '1080'. */
  id: string
  label: string
  tagline: string
  bucket: number | null
  resolution?: string
  fps?: number
  estimatedSizeMp4?: number
  estimatedSizeMkv?: number
  tooltip: string
}

export interface SubtitleTrack {
  lang: string
  label: string
  auto: boolean
}

export interface AudioTrackInfo {
  codec?: string
  bitrateKbps?: number
  channels?: number
  languages: string[]
}

export interface MediaInfo {
  inspectionId: string
  /** URL normalizada usada na inspeção. */
  url: string
  webpageUrl: string
  title: string
  description?: string
  uploader?: string
  duration?: number
  viewCount?: number
  likeCount?: number
  /** ISO YYYY-MM-DD quando disponível. */
  uploadDate?: string
  thumbnail?: string
  provider: ProviderInfo
  extractor?: string
  isLive: boolean
  videoAvailable: boolean
  audioAvailable: boolean
  qualities: VideoQualityOption[]
  audioTrack?: AudioTrackInfo
  subtitles: SubtitleTrack[]
  chapterCount?: number
  inspectedAt: string
}

export interface FormatSelection {
  mode: 'video' | 'audio'
  /** 'best' ou bucket de resolução ('1080', '720', ...). */
  quality: string
  container: VideoContainer
  audioFormat: AudioFormatId
  subtitle: { lang: string; auto: boolean; embed: boolean } | null
}

export interface EnqueueDownloadRequest {
  inspectionId: string
  selection: FormatSelection
}

export interface PlanComponent {
  kind: 'video' | 'audio' | 'combined'
  formatId: string
  ext: string
  filesize?: number
}

export interface DownloadPlan {
  mode: 'video' | 'audio'
  selector: string
  needsMerge: boolean
  mergeContainer?: VideoContainer
  remuxContainer?: VideoContainer
  audioFormat?: AudioFormatId
  components: PlanComponent[]
  estimatedBytes?: number
  formatSummary: string
  qualityLabel: string
  subtitle?: { lang: string; auto: boolean; embed: boolean }
}

// ---------------------------------------------------------------------------
// Fila e histórico
// ---------------------------------------------------------------------------

export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'processing'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled'

export type ProcessingStage = 'downloading' | 'merging' | 'converting' | 'embedding' | 'finalizing' | 'done'

export interface DownloadProgress {
  percent: number
  downloadedBytes: number
  totalBytes: number
  speedBps: number
  etaSeconds?: number
  stage: ProcessingStage
  fragmentIndex?: number
  fragmentCount?: number
}

export interface DownloadJob {
  id: string
  url: string
  title: string
  thumbnail?: string
  provider: ProviderInfo
  uploader?: string
  mode: 'video' | 'audio'
  formatSummary: string
  qualityLabel: string
  destination: string
  status: DownloadStatus
  progress: DownloadProgress
  filePath?: string
  fileName?: string
  fileSize?: number
  error?: AppError
  createdAt: string
  startedAt?: string
  completedAt?: string
  attempts: number
}

export type HistoryStatus = 'completed' | 'failed' | 'cancelled'

export interface HistoryEntry {
  id: string
  url: string
  title: string
  thumbnail?: string
  provider: ProviderInfo
  mode: 'video' | 'audio'
  formatSummary: string
  qualityLabel: string
  destination: string
  filePath?: string
  fileName?: string
  fileSize?: number
  status: HistoryStatus
  error?: AppError
  createdAt: string
  finishedAt: string
}

// ---------------------------------------------------------------------------
// Configurações e dependências
// ---------------------------------------------------------------------------

export interface AppSettings {
  downloadDir: string
  cookiesFile: string | null
  maxConcurrent: number
  defaultQuality: string
  defaultContainer: VideoContainer
  defaultAudioFormat: AudioFormatId
}

export type SettingsPatch = Partial<AppSettings>

export type ToolSource = 'env' | 'managed' | 'bundled' | 'path'

export interface ToolStatus {
  available: boolean
  path: string | null
  version: string | null
  source: ToolSource | null
}

export interface DependenciesStatus {
  ytDlp: ToolStatus
  ffmpeg: ToolStatus
  checkedAt: string
}

export interface DependencyProgress {
  tool: 'yt-dlp' | 'ffmpeg'
  phase: 'resolving' | 'downloading' | 'verifying' | 'installing' | 'done' | 'error'
  percent?: number
  downloadedBytes?: number
  totalBytes?: number
  message?: string
}

export interface AppInfo {
  version: string
  platform: string
  userDataDir: string
  logFile: string
}

export interface BootstrapPayload {
  settings: AppSettings
  dependencies: DependenciesStatus
  queue: DownloadJob[]
  history: HistoryEntry[]
  info: AppInfo
}
