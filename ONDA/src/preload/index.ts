import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { OndaApi } from '../shared/api'
import { IPC, IPC_EVENTS } from '../shared/ipc'
import type { ApiResult } from '../shared/types'

function invoke<T>(channel: string, payload?: unknown): Promise<ApiResult<T>> {
  return ipcRenderer.invoke(channel, payload) as Promise<ApiResult<T>>
}

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: OndaApi = {
  bootstrap: () => invoke(IPC.bootstrap),
  inspect: (url) => invoke(IPC.inspect, url),
  enqueue: (request) => invoke(IPC.enqueue, request),

  pause: (id) => invoke(IPC.pause, id),
  resume: (id) => invoke(IPC.resume, id),
  cancel: (id) => invoke(IPC.cancel, id),
  retry: (id) => invoke(IPC.retry, id),
  remove: (id) => invoke(IPC.remove, id),
  clearFinished: () => invoke(IPC.clearFinished),

  openJobFolder: (id) => invoke(IPC.openJobFolder, id),
  openHistoryFolder: (id) => invoke(IPC.openHistoryFolder, id),
  openDownloadDir: () => invoke(IPC.openDownloadDir),
  openLogs: () => invoke(IPC.openLogs),

  historyRemove: (id) => invoke(IPC.historyRemove, id),
  historyClear: () => invoke(IPC.historyClear),

  readClipboard: () => invoke(IPC.readClipboard),
  writeClipboard: (text) => invoke(IPC.writeClipboard, text),
  chooseDirectory: () => invoke(IPC.chooseDirectory),
  chooseCookiesFile: () => invoke(IPC.chooseCookies),
  updateSettings: (patch) => invoke(IPC.updateSettings, patch),

  installYtDlp: () => invoke(IPC.installYtDlp),
  refreshDependencies: () => invoke(IPC.refreshDependencies),

  onJobUpdated: (callback) => subscribe(IPC_EVENTS.jobUpdated, callback),
  onJobRemoved: (callback) => subscribe(IPC_EVENTS.jobRemoved, callback),
  onHistoryUpdated: (callback) => subscribe(IPC_EVENTS.historyUpdated, callback),
  onSettingsUpdated: (callback) => subscribe(IPC_EVENTS.settingsUpdated, callback),
  onDepsProgress: (callback) => subscribe(IPC_EVENTS.depsProgress, callback),
  onDepsUpdated: (callback) => subscribe(IPC_EVENTS.depsUpdated, callback),
}

contextBridge.exposeInMainWorld('onda', api)
