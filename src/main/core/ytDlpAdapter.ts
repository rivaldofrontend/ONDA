import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import readline from 'node:readline'
import type { ProcessingStage } from '../../shared/types'
import { AppErrorException, appError, classifyToolError, fail, sanitizeDiagnostic } from './errors'
import type { Logger } from './logger'
import { ProgressAggregator, parseYtDlpLine } from './progressParser'
import {
  buildDownloadArgs,
  buildInspectArgs,
  type AdapterDownloadTask,
  type AdapterRuntime,
} from './ytDlpArgs'
import type { RawYtDlpInfo } from './formatMapper'

export interface AdapterProgressEvent {
  percent: number
  downloadedBytes: number
  totalBytes: number
  speedBps: number
  etaSeconds?: number
  fragmentIndex?: number
  fragmentCount?: number
}

export interface AdapterDownloadHooks {
  signal: AbortSignal
  onProgress(event: AdapterProgressEvent): void
  onStage(stage: ProcessingStage, detail: string): void
  onPartialFile(filePath: string): void
}

export interface AdapterDownloadResult {
  filePath: string
  fileSize?: number
}

export interface InspectCallOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

/** Contrato desacoplado do motor de download (permite trocar/atualizar o extrator). */
export interface DownloadAdapter {
  inspect(url: string, runtime: Pick<AdapterRuntime, 'ytDlpPath' | 'cookiesFile'>, options?: InspectCallOptions): Promise<RawYtDlpInfo>
  download(task: AdapterDownloadTask, runtime: AdapterRuntime, hooks: AdapterDownloadHooks): Promise<AdapterDownloadResult>
}

/** Valida que o arquivo de cookies configurado existe e parece utilizável. */
export function ensureCookiesFile(cookiesFile: string | null | undefined): void {
  if (!cookiesFile) return
  let stats: fs.Stats
  try {
    stats = fs.statSync(cookiesFile)
  } catch {
    fail('COOKIES_INVALID', 'Arquivo de cookies não encontrado', 'O arquivo de cookies configurado não existe mais.', {
      hint: 'Selecione novamente um cookies.txt em Configurações → Cookies ou desative o uso de cookies.',
    })
  }
  if (!stats.isFile() || stats.size === 0) {
    fail('COOKIES_INVALID', 'Arquivo de cookies inválido', 'O arquivo de cookies está vazio ou não é um arquivo comum.', {
      hint: 'Exporte novamente seus cookies no formato Netscape e selecione o arquivo em Configurações → Cookies.',
    })
  }
  if (stats.size > 10 * 1024 * 1024) {
    fail('COOKIES_INVALID', 'Arquivo de cookies muito grande', 'O arquivo de cookies excede o limite de 10 MB.', {
      hint: 'Exporte apenas os cookies do site desejado em Configurações → Cookies.',
    })
  }
}

/**
 * Verifica sintaticamente se o conteúdo parece um arquivo Netscape cookies.txt.
 * Não interpreta nem registra os valores dos cookies.
 */
export function looksLikeNetscapeCookies(text: string): boolean {
  const cleaned = text.replace(/^\uFEFF/, '')
  const lines = cleaned.split(/\r?\n/)
  if (lines.some((line) => /^#\s*(?:Netscape )?HTTP Cookie File/i.test(line))) return true
  let tabbed = 0
  for (const line of lines.slice(0, 60)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const fields = line.split('\t')
    if (fields.length >= 7 && /^\.?[^.\s]+\.[^.\s]+/.test(fields[0])) tabbed += 1
  }
  return tabbed > 0
}

function terminateProcessTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      })
      killer.on('error', () => {
        try {
          child.kill('SIGKILL')
        } catch {
          // processo já encerrado
        }
      })
    } catch {
      try {
        child.kill('SIGKILL')
      } catch {
        // processo já encerrado
      }
    }
  } else {
    try {
      // O processo é criado com detached=true no POSIX; o pid negativo encerra o grupo.
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      try {
        child.kill('SIGKILL')
      } catch {
        // processo já encerrado
      }
    }
  }
}

function parseJsonOutput(stdout: string): RawYtDlpInfo {
  const trimmed = stdout.trim()
  if (!trimmed) {
    fail('EXTRACTION_FAILED', 'Resposta vazia do extrator', 'O yt-dlp não retornou metadados para este link.', {
      hint: 'Atualize o yt-dlp em Configurações → Motor e tente novamente.',
    })
  }
  try {
    return JSON.parse(trimmed) as RawYtDlpInfo
  } catch {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as RawYtDlpInfo
      } catch {
        // cai no erro abaixo
      }
    }
    fail('EXTRACTION_FAILED', 'Resposta inesperada do extrator', 'O yt-dlp retornou dados que não puderam ser interpretados.', {
      hint: 'Atualize o yt-dlp em Configurações → Motor. O site pode ter alterado a estrutura da página.',
      detail: sanitizeDiagnostic(trimmed.slice(0, 800)),
    })
  }
}

export class YtDlpAdapter implements DownloadAdapter {
  private readonly log: Logger

  constructor(logger: Logger) {
    this.log = logger.child('ytdlp')
  }

  async inspect(
    url: string,
    runtime: Pick<AdapterRuntime, 'ytDlpPath' | 'cookiesFile'>,
    options: InspectCallOptions = {},
  ): Promise<RawYtDlpInfo> {
    ensureCookiesFile(runtime.cookiesFile)
    const timeoutMs = options.timeoutMs ?? 60_000
    const args = buildInspectArgs(url, runtime)
    const startedAt = Date.now()

    return new Promise<RawYtDlpInfo>((resolve, reject) => {
      let child: ChildProcess
      try {
        child = spawn(runtime.ytDlpPath, args, {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          detached: process.platform !== 'win32',
        })
      } catch (error) {
        reject(
          new AppErrorException(
            appError('YTDLP_MISSING', 'yt-dlp não encontrado', 'Não foi possível iniciar o yt-dlp.', {
              hint: 'Reinstale o yt-dlp em Configurações → Motor.',
              detail: error instanceof Error ? error.message : String(error),
            }),
          ),
        )
        return
      }

      let stdout = ''
      let stderr = ''
      let settled = false
      let timedOut = false
      let externallyAborted = false

      const finish = (callback: () => void): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', onExternalAbort)
        callback()
      }

      const timer = setTimeout(() => {
        timedOut = true
        terminateProcessTree(child)
      }, timeoutMs)

      const onExternalAbort = (): void => {
        externallyAborted = true
        terminateProcessTree(child)
      }
      if (options.signal) {
        if (options.signal.aborted) onExternalAbort()
        else options.signal.addEventListener('abort', onExternalAbort, { once: true })
      }

      child.stdout?.setEncoding('utf8')
      child.stderr?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        if (stdout.length < 48 * 1024 * 1024) stdout += chunk
      })
      child.stderr?.on('data', (chunk: string) => {
        if (stderr.length < 512 * 1024) stderr += chunk
      })

      child.on('error', (error) => {
        finish(() => {
          // Erros de spawn (ENOENT/EACCES) não têm código de saída.
          this.log.error('Falha ao iniciar processo de inspeção.', { error })
          reject(
            new AppErrorException(
              appError('YTDLP_MISSING', 'yt-dlp não pôde ser executado', 'O binário do yt-dlp não pôde ser iniciado.', {
                hint: 'Reinstale o yt-dlp em Configurações → Motor ou verifique as permissões do arquivo.',
                detail: sanitizeDiagnostic(`${error.message}\n${stderr}`),
              }),
            ),
          )
        })
      })

      child.on('close', (code) => {
        finish(() => {
          const elapsedMs = Date.now() - startedAt
          const diagnostic = sanitizeDiagnostic(`${stderr}\n${stdout.slice(0, 2000)}`)

          if (externallyAborted) {
            reject(
              new AppErrorException(
                appError('CANCELLED', 'Inspeção cancelada', 'A análise do link foi cancelada.', { retryable: true }),
              ),
            )
            return
          }
          if (timedOut) {
            reject(
              new AppErrorException(
                appError('TIMEOUT', 'Tempo esgotado na análise', 'O site demorou mais do que o esperado para responder.', {
                  hint: 'Verifique sua conexão e tente novamente. Em redes lentas, aguarde alguns instantes.',
                  detail: diagnostic,
                }),
              ),
            )
            return
          }
          if (code !== 0) {
            this.log.warn('Inspeção retornou erro.', { url, code, elapsedMs, diagnostic })
            reject(new AppErrorException(classifyToolError(`${stderr}\n${stdout.slice(0, 2000)}`)))
            return
          }
          try {
            const parsed = parseJsonOutput(stdout)
            this.log.info('Inspeção concluída.', { url, elapsedMs, bytes: stdout.length })
            resolve(parsed)
          } catch (error) {
            reject(error)
          }
        })
      })
    })
  }

  async download(
    task: AdapterDownloadTask,
    runtime: AdapterRuntime,
    hooks: AdapterDownloadHooks,
  ): Promise<AdapterDownloadResult> {
    ensureCookiesFile(runtime.cookiesFile)
    const { plan } = task
    const needsFfmpeg =
      plan.mode === 'audio' ||
      plan.needsMerge ||
      Boolean(plan.remuxContainer) ||
      Boolean(plan.subtitle?.embed)
    if (needsFfmpeg && !runtime.ffmpegPath) {
      fail('FFMPEG_MISSING', 'ffmpeg não encontrado', 'O ffmpeg é necessário para mesclar vídeo + áudio e converter formatos.', {
        hint: 'Instale o ffmpeg (veja Configurações → Motor) e tente novamente.',
      })
    }
    if (hooks.signal.aborted) {
      fail('CANCELLED', 'Download cancelado', 'O download foi cancelado.', { retryable: true })
    }

    const args = buildDownloadArgs(task, runtime)
    this.log.debug('Iniciando download via yt-dlp.', {
      selector: plan.selector,
      mode: plan.mode,
      destination: task.destination,
      args: args.filter((arg) => arg !== runtime.cookiesFile && arg !== runtime.ytDlpPath),
    })

    return new Promise<AdapterDownloadResult>((resolve, reject) => {
      let child: ChildProcess
      try {
        child = spawn(runtime.ytDlpPath, args, {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          detached: process.platform !== 'win32',
        })
      } catch (error) {
        reject(
          new AppErrorException(
            appError('YTDLP_MISSING', 'yt-dlp não encontrado', 'Não foi possível iniciar o yt-dlp.', {
              hint: 'Reinstale o yt-dlp em Configurações → Motor.',
              detail: error instanceof Error ? error.message : String(error),
            }),
          ),
        )
        return
      }

      const aggregator = new ProgressAggregator(plan.estimatedBytes)
      const trackedPaths = new Set<string>()
      const stderrTail: string[] = []
      const stdoutTail: string[] = []
      let finalPath: string | null = null
      let settled = false

      const rememberTail = (target: string[], line: string): void => {
        const trimmed = line.trim()
        if (!trimmed) return
        target.push(trimmed.slice(0, 1200))
        if (target.length > 60) target.shift()
      }

      const handleLine = (rawLine: string, stream: 'stdout' | 'stderr'): void => {
        const parsed = parseYtDlpLine(rawLine)
        if (!parsed) {
          if (stream === 'stderr') rememberTail(stderrTail, rawLine)
          else rememberTail(stdoutTail, rawLine)
          return
        }
        if (parsed.kind === 'file') {
          finalPath = parsed.path
          return
        }
        if (parsed.kind === 'stage') {
          hooks.onStage(parsed.stage, parsed.detail)
          return
        }
        const updated = aggregator.update(parsed.data)
        if (updated.tmpPath && !trackedPaths.has(updated.tmpPath)) {
          trackedPaths.add(updated.tmpPath)
          hooks.onPartialFile(updated.tmpPath)
        }
        if (updated.filename && !trackedPaths.has(updated.filename)) {
          trackedPaths.add(updated.filename)
          hooks.onPartialFile(updated.filename)
        }
        hooks.onProgress({
          percent: updated.percent,
          downloadedBytes: updated.downloadedBytes,
          totalBytes: updated.totalBytes,
          speedBps: updated.speedBps,
          etaSeconds: updated.etaSeconds,
          fragmentIndex: updated.fragmentIndex,
          fragmentCount: updated.fragmentCount,
        })
      }

      const stdoutReader = child.stdout ? readline.createInterface({ input: child.stdout, crlfDelay: Infinity }) : null
      const stderrReader = child.stderr ? readline.createInterface({ input: child.stderr, crlfDelay: Infinity }) : null
      stdoutReader?.on('line', (line) => handleLine(line, 'stdout'))
      stderrReader?.on('line', (line) => handleLine(line, 'stderr'))

      const onAbort = (): void => {
        terminateProcessTree(child)
      }
      hooks.signal.addEventListener('abort', onAbort, { once: true })

      const cleanup = (): void => {
        stdoutReader?.close()
        stderrReader?.close()
        hooks.signal.removeEventListener('abort', onAbort)
      }

      child.on('error', (error) => {
        if (settled) return
        settled = true
        cleanup()
        this.log.error('Falha ao iniciar download.', { error })
        reject(
          new AppErrorException(
            appError('YTDLP_MISSING', 'yt-dlp não pôde ser executado', 'O binário do yt-dlp não pôde ser iniciado.', {
              hint: 'Reinstale o yt-dlp em Configurações → Motor ou verifique as permissões do arquivo.',
              detail: sanitizeDiagnostic(`${error.message}\n${stderrTail.join('\n')}`),
            }),
          ),
        )
      })

      child.on('close', (code, signal) => {
        if (settled) return
        settled = true
        cleanup()

        if (hooks.signal.aborted) {
          reject(
            new AppErrorException(
              appError('CANCELLED', 'Download cancelado', 'O download foi cancelado.', { retryable: true }),
            ),
          )
          return
        }

        if (code !== 0) {
          const rawDiagnostic = [...stderrTail, ...stdoutTail].join('\n')
          const classified = classifyToolError(rawDiagnostic)
          this.log.warn('Download retornou erro.', {
            code,
            signal,
            errorCode: classified.code,
            diagnostic: classified.detail,
          })
          reject(new AppErrorException(classified))
          return
        }

        if (!finalPath) {
          reject(
            new AppErrorException(
              appError('OUTPUT_NOT_FOUND', 'Arquivo final não encontrado', 'O yt-dlp terminou sem informar o caminho do arquivo gerado.', {
                hint: 'Verifique a pasta de destino e tente novamente.',
                detail: sanitizeDiagnostic([...stderrTail, ...stdoutTail].join('\n')),
              }),
            ),
          )
          return
        }

        try {
          const stats = fs.statSync(finalPath)
          if (!stats.isFile()) throw new Error('O caminho final não é um arquivo.')
          resolve({ filePath: finalPath, fileSize: stats.size })
        } catch (error) {
          reject(
            new AppErrorException(
              appError('OUTPUT_NOT_FOUND', 'Arquivo final não encontrado', 'O download terminou, mas o arquivo de saída não foi localizado.', {
                hint: 'Verifique se outro programa renomeou ou moveu o arquivo e tente novamente.',
                detail: sanitizeDiagnostic(`${finalPath}\n${error instanceof Error ? error.message : String(error)}`),
              }),
            ),
          )
        }
      })
    })
  }
}
