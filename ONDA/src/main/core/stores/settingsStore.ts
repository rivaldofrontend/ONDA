import path from 'node:path'
import {
  AUDIO_FORMATS,
  VIDEO_CONTAINERS,
  type AppSettings,
  type AudioFormatId,
  type SettingsPatch,
  type VideoContainer,
} from '../../../shared/types'
import type { Logger } from '../logger'
import { JsonFileStore } from './jsonFileStore'

export const MIN_CONCURRENCY = 1
export const MAX_CONCURRENCY = 4

export function createDefaultSettings(downloadDir: string): AppSettings {
  return {
    downloadDir,
    cookiesFile: null,
    maxConcurrent: 2,
    defaultQuality: 'best',
    defaultContainer: 'mp4',
    defaultAudioFormat: 'mp3',
  }
}

/** Sanitiza qualquer objeto vindo do disco ou de IPC, aplicando limites seguros. */
export function sanitizeSettings(raw: unknown, defaults: AppSettings): AppSettings {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}

  const downloadDir =
    typeof input.downloadDir === 'string' && input.downloadDir.trim() && path.isAbsolute(input.downloadDir.trim())
      ? input.downloadDir.trim()
      : defaults.downloadDir

  const cookiesFile =
    typeof input.cookiesFile === 'string' && input.cookiesFile.trim() ? input.cookiesFile.trim() : null

  let maxConcurrent = defaults.maxConcurrent
  if (typeof input.maxConcurrent === 'number' && Number.isFinite(input.maxConcurrent)) {
    maxConcurrent = Math.min(MAX_CONCURRENCY, Math.max(MIN_CONCURRENCY, Math.round(input.maxConcurrent)))
  }

  const defaultQuality =
    typeof input.defaultQuality === 'string' && /^(best|\d{3,4})$/.test(input.defaultQuality)
      ? input.defaultQuality
      : defaults.defaultQuality

  const defaultContainer: VideoContainer = VIDEO_CONTAINERS.includes(input.defaultContainer as VideoContainer)
    ? (input.defaultContainer as VideoContainer)
    : defaults.defaultContainer

  const defaultAudioFormat: AudioFormatId = AUDIO_FORMATS.includes(input.defaultAudioFormat as AudioFormatId)
    ? (input.defaultAudioFormat as AudioFormatId)
    : defaults.defaultAudioFormat

  return {
    downloadDir,
    cookiesFile,
    maxConcurrent,
    defaultQuality,
    defaultContainer,
    defaultAudioFormat,
  }
}

export class SettingsStore {
  private readonly file: JsonFileStore<AppSettings>
  private readonly defaults: AppSettings
  private current: AppSettings

  constructor(filePath: string, defaults: AppSettings, logger?: Logger) {
    this.defaults = defaults
    this.file = new JsonFileStore<AppSettings>(filePath, () => defaults, {
      logger,
      validate: (raw) => sanitizeSettings(raw, defaults),
    })
    this.current = this.file.load()
  }

  get(): AppSettings {
    return { ...this.current }
  }

  update(patch: SettingsPatch): AppSettings {
    this.current = sanitizeSettings({ ...this.current, ...patch }, this.defaults)
    this.file.save(this.current)
    return this.get()
  }
}
