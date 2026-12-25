import type { DownloadPlan } from '../../shared/types'
import { FILE_PREFIX, PROGRESS_PREFIX } from './progressParser'

export const DEFAULT_FILENAME_TEMPLATE = '%(title).100B [%(id)s].%(ext)s'

export interface AdapterRuntime {
  ytDlpPath: string
  ffmpegPath?: string | null
  cookiesFile?: string | null
}

export interface AdapterDownloadTask {
  url: string
  destination: string
  filenameTemplate: string
  plan: DownloadPlan
  title: string
}

/** Monta os argumentos do yt-dlp para inspeção (sem rede além da extração de metadados). */
export function buildInspectArgs(url: string, runtime: Pick<AdapterRuntime, 'cookiesFile'>): string[] {
  const args = [
    '--ignore-config',
    '--dump-single-json',
    '--skip-download',
    '--no-playlist',
    '--no-progress',
    '--socket-timeout',
    '20',
    '--retries',
    '3',
    '--extractor-retries',
    '2',
  ]
  if (runtime.cookiesFile) args.push('--cookies', runtime.cookiesFile)
  args.push(url)
  return args
}

/**
 * Monta os argumentos de download. `--ignore-config` garante previsibilidade mesmo
 * que o usuário tenha um config global do yt-dlp; `--no-playlist` evita baixar listas.
 */
export function buildDownloadArgs(task: AdapterDownloadTask, runtime: AdapterRuntime): string[] {
  const { plan } = task
  const args: string[] = [
    '--ignore-config',
    '--no-playlist',
    '--windows-filenames',
    '--newline',
    '--no-colors',
    '--progress',
    '--progress-template',
    `download:${PROGRESS_PREFIX}%(progress)j`,
    '--no-simulate',
    '--print',
    `after_move:${FILE_PREFIX}%(filepath)s`,
    '--continue',
    '--retries',
    '10',
    '--fragment-retries',
    '10',
    '--socket-timeout',
    '20',
  ]

  if (plan.mode === 'video') {
    if (plan.needsMerge && plan.mergeContainer) {
      args.push('--merge-output-format', plan.mergeContainer)
    }
    if (plan.remuxContainer) {
      args.push('--remux-video', plan.remuxContainer)
    }
    if (plan.subtitle) {
      args.push(plan.subtitle.auto ? '--write-auto-subs' : '--write-subs')
      args.push('--sub-langs', plan.subtitle.lang)
      if (plan.subtitle.embed) args.push('--embed-subs')
    }
  } else {
    args.push('--extract-audio', '--audio-format', plan.audioFormat ?? 'mp3', '--audio-quality', '0')
  }

  args.push('-P', task.destination, '-o', task.filenameTemplate || DEFAULT_FILENAME_TEMPLATE, '-f', plan.selector)

  if (runtime.ffmpegPath) args.push('--ffmpeg-location', runtime.ffmpegPath)
  if (runtime.cookiesFile) args.push('--cookies', runtime.cookiesFile)
  args.push(task.url)
  return args
}
