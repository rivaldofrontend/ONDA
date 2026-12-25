import type {
  ApiResult,
  AppSettings,
  BootstrapPayload,
  DependenciesStatus,
  DependencyProgress,
  DownloadJob,
  EnqueueDownloadRequest,
  HistoryEntry,
  MediaInfo,
  SettingsPatch,
} from './types'

/**
 * Superfície exposta pelo preload em `window.onda`.
 * O renderer nunca acessa Node, filesystem ou child_process diretamente.
 */
export interface OndaApi {
  bootstrap(): Promise<ApiResult<BootstrapPayload>>
  inspect(url: string): Promise<ApiResult<MediaInfo>>
  enqueue(request: EnqueueDownloadRequest): Promise<ApiResult<DownloadJob>>

  pause(id: string): Promise<ApiResult<DownloadJob>>
  resume(id: string): Promise<ApiResult<DownloadJob>>
  cancel(id: string): Promise<ApiResult<DownloadJob>>
  retry(id: string): Promise<ApiResult<DownloadJob>>
  remove(id: string): Promise<ApiResult<null>>
  clearFinished(): Promise<ApiResult<string[]>>

  openJobFolder(id: string): Promise<ApiResult<null>>
  openHistoryFolder(id: string): Promise<ApiResult<null>>
  openDownloadDir(): Promise<ApiResult<null>>
  openLogs(): Promise<ApiResult<null>>

  historyRemove(id: string): Promise<ApiResult<HistoryEntry[]>>
  historyClear(): Promise<ApiResult<HistoryEntry[]>>

  readClipboard(): Promise<ApiResult<string>>
  writeClipboard(text: string): Promise<ApiResult<null>>
  chooseDirectory(): Promise<ApiResult<string | null>>
  chooseCookiesFile(): Promise<ApiResult<string | null>>
  updateSettings(patch: SettingsPatch): Promise<ApiResult<AppSettings>>

  installYtDlp(): Promise<ApiResult<DependenciesStatus>>
  refreshDependencies(): Promise<ApiResult<DependenciesStatus>>

  onJobUpdated(callback: (job: DownloadJob) => void): () => void
  onJobRemoved(callback: (jobId: string) => void): () => void
  onHistoryUpdated(callback: (history: HistoryEntry[]) => void): () => void
  onSettingsUpdated(callback: (settings: AppSettings) => void): () => void
  onDepsProgress(callback: (progress: DependencyProgress) => void): () => void
  onDepsUpdated(callback: (status: DependenciesStatus) => void): () => void
}
