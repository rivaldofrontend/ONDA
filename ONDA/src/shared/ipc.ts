/** Canais IPC. Todos os `invoke` retornam `ApiResult<T>`; eventos são unidirecionais main → renderer. */
export const IPC = {
  bootstrap: 'onda:bootstrap',
  inspect: 'onda:inspect',
  enqueue: 'onda:download:enqueue',
  pause: 'onda:download:pause',
  resume: 'onda:download:resume',
  cancel: 'onda:download:cancel',
  retry: 'onda:download:retry',
  remove: 'onda:download:remove',
  clearFinished: 'onda:download:clear-finished',
  openJobFolder: 'onda:download:open-folder',
  openHistoryFolder: 'onda:history:open-folder',
  historyRemove: 'onda:history:remove',
  historyClear: 'onda:history:clear',
  openDownloadDir: 'onda:system:open-download-dir',
  readClipboard: 'onda:system:read-clipboard',
  writeClipboard: 'onda:system:write-clipboard',
  chooseDirectory: 'onda:dialog:choose-directory',
  chooseCookies: 'onda:dialog:choose-cookies',
  updateSettings: 'onda:settings:update',
  installYtDlp: 'onda:deps:install-ytdlp',
  refreshDependencies: 'onda:deps:refresh',
  openLogs: 'onda:system:open-logs',
} as const

export const IPC_EVENTS = {
  jobUpdated: 'onda:event:job-updated',
  jobRemoved: 'onda:event:job-removed',
  historyUpdated: 'onda:event:history-updated',
  settingsUpdated: 'onda:event:settings-updated',
  depsProgress: 'onda:event:deps-progress',
  depsUpdated: 'onda:event:deps-updated',
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]
export type IpcEventChannel = (typeof IPC_EVENTS)[keyof typeof IPC_EVENTS]
