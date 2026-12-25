import { execFile } from 'node:child_process'
import type { IncomingMessage } from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import https from 'node:https'
import path from 'node:path'
import type {
  DependenciesStatus,
  DependencyProgress,
  ToolSource,
  ToolStatus,
} from '../../shared/types'
import { AppErrorException, appError, sanitizeDiagnostic } from './errors'
import type { Logger } from './logger'

export type ToolName = 'yt-dlp' | 'ffmpeg'

interface ToolConfig {
  baseName: string
  envVars: string[]
}

const TOOL_CONFIG: Record<ToolName, ToolConfig> = {
  'yt-dlp': { baseName: 'yt-dlp', envVars: ['ONDA_YTDLP_PATH', 'YTDLP_PATH'] },
  ffmpeg: { baseName: 'ffmpeg', envVars: ['ONDA_FFMPEG_PATH', 'FFMPEG_PATH'] },
}

const RELEASE_BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download'
const MAX_REDIRECTS = 6

export interface ResolveToolPathOptions {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  managedDir: string
  bundledDir: string
}

export interface ResolvedToolPath {
  path: string | null
  source: ToolSource | null
}

function binaryName(tool: ToolName, platform: NodeJS.Platform): string {
  return platform === 'win32' ? `${TOOL_CONFIG[tool].baseName}.exe` : TOOL_CONFIG[tool].baseName
}

export function managedBinaryPath(managedDir: string, tool: ToolName, platform: NodeJS.Platform): string {
  return path.join(managedDir, binaryName(tool, platform))
}

function isFile(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isFile()
  } catch {
    return false
  }
}

function findOnPath(
  baseName: string,
  platform: NodeJS.Platform,
  pathEnv: string | undefined,
): string | null {
  if (!pathEnv) return null
  const separator = platform === 'win32' ? ';' : ':'
  const extensions = platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  const directories = pathEnv
    .split(separator)
    .map((entry) => entry.trim().replace(/^"|"$/g, ''))
    .filter(Boolean)

  for (const directory of directories) {
    for (const extension of extensions) {
      const candidate = path.join(directory, `${baseName}${extension}`)
      if (isFile(candidate)) return path.resolve(candidate)
    }
  }
  return null
}

/**
 * Ordem de resolução: variável de ambiente → binário gerenciado (userData)
 * → binário embarcado (resources/bin) → PATH do sistema.
 */
export function resolveToolPath(tool: ToolName, options: ResolveToolPathOptions): ResolvedToolPath {
  const config = TOOL_CONFIG[tool]
  const name = binaryName(tool, options.platform)

  for (const envVar of config.envVars) {
    const raw = options.env[envVar]?.trim()
    if (!raw) continue
    const candidate = path.resolve(raw.replace(/^"|"$/g, ''))
    if (isFile(candidate)) return { path: candidate, source: 'env' }
    try {
      if (fs.statSync(candidate).isDirectory()) {
        const nested = path.join(candidate, name)
        if (isFile(nested)) return { path: nested, source: 'env' }
      }
    } catch {
      // variável aponta para caminho inexistente; segue para os próximos candidatos
    }
  }

  const managed = path.join(options.managedDir, name)
  if (isFile(managed)) return { path: managed, source: 'managed' }

  const bundled = path.join(options.bundledDir, name)
  if (isFile(bundled)) return { path: bundled, source: 'bundled' }

  const fromPath = findOnPath(config.baseName, options.platform, options.env.PATH ?? options.env.Path)
  if (fromPath) return { path: fromPath, source: 'path' }

  return { path: null, source: null }
}

export function parseToolVersion(tool: ToolName, output: string): string | null {
  const text = output.trim()
  if (!text) return null
  if (tool === 'yt-dlp') {
    const firstLine = text.split(/\r?\n/).find((line) => line.trim())
    return firstLine ? firstLine.trim().slice(0, 48) : null
  }
  const match = text.match(/ffmpeg version\s+(\S+)/i)
  if (!match) {
    const firstLine = text.split(/\r?\n/).find((line) => line.trim())
    return firstLine ? firstLine.trim().slice(0, 48) : null
  }
  const token = match[1]
  if (/^\d/.test(token)) return token.split('-')[0]
  return token.replace(/[),;]+$/g, '').slice(0, 24)
}

interface ProbeResult {
  ok: boolean
  version: string | null
  diagnostic?: string
}

export function probeBinary(binaryPath: string, tool: ToolName, timeoutMs = 10_000): Promise<ProbeResult> {
  const args = tool === 'yt-dlp' ? ['--version'] : ['-version']
  return new Promise((resolve) => {
    execFile(
      binaryPath,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 512 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          resolve({
            ok: false,
            version: null,
            diagnostic: sanitizeDiagnostic(`${stderr ?? ''}\n${stdout ?? ''}\n${error.message}`),
          })
          return
        }
        resolve({ ok: true, version: parseToolVersion(tool, String(stdout || stderr || '')), diagnostic: undefined })
      },
    )
  })
}

interface DownloadResult {
  bytes: number
}

function requestStream(
  url: string,
  onResponse: (response: IncomingMessage) => void,
  onError: (error: Error) => void,
  redirectsLeft = MAX_REDIRECTS,
): void {
  const request = https.get(
    url,
    {
      headers: {
        'User-Agent': 'onda-downloader/1.0 (+https://github.com/yt-dlp/yt-dlp)',
        Accept: '*/*',
      },
    },
    (response) => {
      const status = response.statusCode ?? 0
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume()
        if (redirectsLeft <= 0) {
          onError(new Error('Excesso de redirecionamentos ao baixar o yt-dlp.'))
          return
        }
        const nextUrl = new URL(response.headers.location, url).toString()
        requestStream(nextUrl, onResponse, onError, redirectsLeft - 1)
        return
      }
      if (status < 200 || status >= 300) {
        response.resume()
        onError(new Error(`O servidor respondeu HTTP ${status} ao baixar o yt-dlp.`))
        return
      }
      onResponse(response)
    },
  )
  request.setTimeout(30_000, () => {
    request.destroy(new Error('Tempo esgotado ao conectar ao servidor de download.'))
  })
  request.on('error', (error) => onError(error))
}

function fetchText(url: string, redirectsLeft = 4): Promise<string> {
  return new Promise((resolve, reject) => {
    requestStream(
      url,
      (response) => {
        const chunks: Buffer[] = []
        let total = 0
        response.on('data', (chunk: Buffer) => {
          total += chunk.length
          if (total <= 512 * 1024) chunks.push(chunk)
        })
        response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        response.on('error', reject)
      },
      reject,
      redirectsLeft,
    )
  })
}

function downloadToFile(
  url: string,
  destination: string,
  onProgress: (downloaded: number, total: number | null) => void,
): Promise<DownloadResult> {
  return new Promise((resolve, reject) => {
    requestStream(url, (response) => {
      const totalHeader = Number(response.headers['content-length'])
      const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : null
      const file = fs.createWriteStream(destination)
      let downloaded = 0
      let settled = false

      const fail = (error: Error): void => {
        if (settled) return
        settled = true
        file.destroy()
        response.destroy()
        reject(error)
      }

      response.on('data', (chunk: Buffer) => {
        downloaded += chunk.length
        onProgress(downloaded, total)
      })
      response.on('error', fail)
      response.on('aborted', () => fail(new Error('Conexão interrompida durante o download.')))
      file.on('error', fail)
      file.on('finish', () => {
        if (settled) return
        settled = true
        resolve({ bytes: downloaded })
      })
      response.pipe(file)
    }, reject)
  })
}

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

export interface DependencyManagerOptions extends ResolveToolPathOptions {
  arch?: string
  logger: Logger
  releaseBaseUrl?: string
}

/**
 * Detecta, valida e instala o yt-dlp. O ffmpeg é apenas detectado e diagnosticado
 * (instalação feita pelo gerenciador de pacotes do sistema, conforme o README).
 */
export class DependencyManager {
  private readonly options: DependencyManagerOptions
  private readonly logger: Logger
  private readonly arch: string
  private readonly releaseBaseUrl: string
  private installInFlight: Promise<DependenciesStatus> | null = null

  constructor(options: DependencyManagerOptions) {
    this.options = options
    this.logger = options.logger.child('deps')
    this.arch = options.arch ?? process.arch
    this.releaseBaseUrl = options.releaseBaseUrl ?? RELEASE_BASE
  }

  resolve(tool: ToolName): ResolvedToolPath {
    return resolveToolPath(tool, this.options)
  }

  getYtDlpBinary(): string | null {
    return this.resolve('yt-dlp').path
  }

  getFfmpegBinary(): string | null {
    return this.resolve('ffmpeg').path
  }

  getManagedYtDlpPath(): string {
    return managedBinaryPath(this.options.managedDir, 'yt-dlp', this.options.platform)
  }

  async checkAll(): Promise<DependenciesStatus> {
    const [ytDlp, ffmpeg] = await Promise.all([this.checkTool('yt-dlp'), this.checkTool('ffmpeg')])
    return { ytDlp, ffmpeg, checkedAt: new Date().toISOString() }
  }

  private async checkTool(tool: ToolName): Promise<ToolStatus> {
    const resolved = this.resolve(tool)
    if (!resolved.path) {
      return { available: false, path: null, version: null, source: null }
    }
    const probe = await probeBinary(resolved.path, tool)
    if (!probe.ok) {
      this.logger.warn(`Binário ${tool} encontrado, mas não respondeu ao teste de versão.`, {
        path: resolved.path,
        diagnostic: probe.diagnostic,
      })
    }
    return {
      available: probe.ok,
      path: resolved.path,
      version: probe.version,
      source: resolved.source,
    }
  }

  private assetName(): string {
    const platform = this.options.platform
    if (platform === 'win32') return 'yt-dlp.exe'
    if (platform === 'darwin') return 'yt-dlp_macos'
    if (platform === 'linux') return this.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux'
    throw new AppErrorException(
      appError('INTERNAL_ERROR', 'Plataforma não suportada', `A instalação automática do yt-dlp não é compatível com ${platform}.`, {
        hint: 'Instale o yt-dlp manualmente e defina a variável ONDA_YTDLP_PATH ou coloque o binário no PATH.',
      }),
    )
  }

  isInstalling(): boolean {
    return this.installInFlight !== null
  }

  /**
   * Baixa a versão mais recente do yt-dlp do repositório oficial, verifica o hash SHA-256
   * (quando disponível) e instala em userData/bin. Nunca sobrescreve binários do sistema.
   */
  async installYtDlp(onProgress?: (progress: DependencyProgress) => void): Promise<DependenciesStatus> {
    if (this.installInFlight) {
      throw new AppErrorException(
        appError('INVALID_INPUT', 'Instalação em andamento', 'O yt-dlp já está sendo instalado. Aguarde a conclusão.'),
      )
    }
    this.installInFlight = this.doInstallYtDlp(onProgress).finally(() => {
      this.installInFlight = null
    })
    return this.installInFlight
  }

  private async doInstallYtDlp(onProgress?: (progress: DependencyProgress) => void): Promise<DependenciesStatus> {
    const asset = this.assetName()
    const downloadUrl = `${this.releaseBaseUrl}/${asset}`
    const checksumUrl = `${this.releaseBaseUrl}/SHA2-256SUMS`
    const target = this.getManagedYtDlpPath()
    const tempDir = this.options.managedDir
    const tempPath = path.join(tempDir, `${asset}.download-${Date.now()}`)
    const emit = (progress: DependencyProgress): void => {
      try {
        onProgress?.(progress)
      } catch (error) {
        this.logger.warn('Falha ao emitir progresso da instalação.', { error })
      }
    }

    fs.mkdirSync(tempDir, { recursive: true })
    this.logger.info('Iniciando instalação do yt-dlp.', { asset, target })
    emit({ tool: 'yt-dlp', phase: 'resolving', message: 'Localizando a versão mais recente…' })

    try {
      let lastEmit = 0
      const { bytes } = await downloadToFile(downloadUrl, tempPath, (downloaded, total) => {
        const now = Date.now()
        if (now - lastEmit < 90 && total !== null && downloaded < total) return
        lastEmit = now
        emit({
          tool: 'yt-dlp',
          phase: 'downloading',
          downloadedBytes: downloaded,
          totalBytes: total ?? undefined,
          percent: total ? Math.min(99, (downloaded / total) * 100) : undefined,
        })
      })

      emit({ tool: 'yt-dlp', phase: 'verifying', message: 'Verificando integridade…' })
      let expectedHash: string | null = null
      try {
        const sums = await fetchText(checksumUrl)
        for (const line of sums.split(/\r?\n/)) {
          const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/)
          if (match && match[2].trim() === asset) {
            expectedHash = match[1].toLowerCase()
            break
          }
        }
        if (!expectedHash) {
          this.logger.warn('Hash SHA-256 do yt-dlp não encontrado no arquivo de somas; prosseguindo via HTTPS oficial.', { asset })
        }
      } catch (error) {
        this.logger.warn('Não foi possível obter o arquivo de somas SHA-256; prosseguindo via HTTPS oficial.', {
          error: error instanceof Error ? error.message : String(error),
        })
      }

      if (expectedHash) {
        const actualHash = await sha256File(tempPath)
        if (actualHash !== expectedHash) {
          throw new AppErrorException(
            appError('INTERNAL_ERROR', 'Falha na verificação do yt-dlp', 'O arquivo baixado não corresponde à soma de verificação oficial.', {
              hint: 'Tente novamente. Se persistir, verifique proxy, antivírus ou firewall da rede.',
              detail: `sha256 esperado=${expectedHash} obtido=${actualHash}`,
            }),
          )
        }
      }

      emit({ tool: 'yt-dlp', phase: 'installing', message: 'Instalando binário…' })
      try {
        fs.rmSync(target, { force: true })
        fs.renameSync(tempPath, target)
      } catch (error) {
        // Em Windows, renomear por cima pode falhar; tenta cópia direta.
        try {
          fs.copyFileSync(tempPath, target)
          fs.rmSync(tempPath, { force: true })
        } catch {
          throw new AppErrorException(
            appError('PERMISSION_DENIED', 'Não foi possível instalar o yt-dlp', 'O binário gerenciado não pôde ser gravado.', {
              hint: 'Feche instâncias abertas do Onda, aguarde downloads ativos terminarem ou verifique o antivírus e tente novamente.',
              detail: error instanceof Error ? error.message : String(error),
            }),
          )
        }
      }
      if (this.options.platform !== 'win32') {
        try {
          fs.chmodSync(target, 0o755)
        } catch {
          // melhor esforço
        }
      }

      const probe = await probeBinary(target, 'yt-dlp')
      if (!probe.ok) {
        throw new AppErrorException(
          appError('INTERNAL_ERROR', 'O yt-dlp instalado não respondeu', 'O download foi concluído, mas o binário não executou corretamente.', {
            hint: 'Verifique se o antivírus bloqueou o arquivo ou instale o yt-dlp manualmente.',
            detail: probe.diagnostic,
          }),
        )
      }

      this.logger.info('yt-dlp instalado com sucesso.', { bytes, version: probe.version, target })
      emit({ tool: 'yt-dlp', phase: 'done', percent: 100, message: `yt-dlp ${probe.version ?? ''}`.trim() })
      return await this.checkAll()
    } catch (error) {
      try {
        fs.rmSync(tempPath, { force: true })
      } catch {
        // limpeza melhor esforço
      }
      const appErr =
        error instanceof AppErrorException
          ? error.appError
          : appError('NETWORK_ERROR', 'Falha ao baixar o yt-dlp', 'Não foi possível obter o binário no servidor oficial.', {
              hint: 'Verifique sua conexão, proxy ou firewall e tente novamente. Como alternativa, execute "npm run setup:bin" ou defina ONDA_YTDLP_PATH.',
              retryable: true,
              detail: sanitizeDiagnostic(error instanceof Error ? error.message : String(error)),
            })
      this.logger.error('Falha na instalação do yt-dlp.', { code: appErr.code, detail: appErr.detail })
      emit({ tool: 'yt-dlp', phase: 'error', message: appErr.message })
      throw new AppErrorException(appErr)
    }
  }
}
