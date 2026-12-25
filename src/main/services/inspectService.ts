import crypto from 'node:crypto'
import type { AppSettings, MediaInfo, UrlValidation } from '../../shared/types'
import { validateMediaUrl } from '../../shared/providers'
import { AppErrorException, appError, fail, toAppError } from '../core/errors'
import {
  mapYtDlpInfo,
  pickRawThumbnail,
  type FormatCatalog,
} from '../core/formatMapper'
import type { Logger } from '../core/logger'
import { ensureCookiesFile, type DownloadAdapter } from '../core/ytDlpAdapter'

export interface InspectionRecord {
  inspectionId: string
  sourceUrl: string
  provider: NonNullable<UrlValidation['provider']>
  media: MediaInfo
  catalog: FormatCatalog
  createdAtMs: number
}

export interface InspectServiceOptions {
  adapter: DownloadAdapter
  getYtDlpPath: () => string | null
  getSettings: () => AppSettings
  cacheThumbnail: (url: string | undefined) => Promise<string | undefined>
  logger: Logger
  now?: () => number
  inspectTimeoutMs?: number
  ttlMs?: number
  maxRecords?: number
}

function validationFailure(validation: UrlValidation): AppErrorException {
  if (validation.code === 'PLAYLIST_UNSUPPORTED') {
    return new AppErrorException(
      appError('PLAYLIST_UNSUPPORTED', 'Playlists não são suportadas', validation.message ?? 'Este link aponta para uma lista de mídias.', {
        hint: 'Cole o link de um vídeo ou faixa individual.',
      }),
    )
  }
  if (validation.code === 'CHANNEL_UNSUPPORTED') {
    return new AppErrorException(
      appError('UNSUPPORTED_URL', 'Link não suportado', validation.message ?? 'Este tipo de link não é suportado.', {
        hint: 'Cole o link de uma mídia individual.',
      }),
    )
  }
  return new AppErrorException(
    appError('INVALID_URL', 'Link inválido', validation.message ?? 'O link informado não é válido.', {
      hint: 'Confira o endereço e cole novamente. Ex.: https://www.youtube.com/watch?v=…',
    }),
  )
}

/**
 * Inspeciona metadados via adapter e mantém um cache curto do catálogo de formatos
 * (nunca enviado ao renderer) para montar planos de download com IDs confiáveis.
 */
export class InspectService {
  private readonly records = new Map<string, InspectionRecord>()
  private readonly adapter: DownloadAdapter
  private readonly log: Logger
  private readonly now: () => number
  private readonly ttlMs: number
  private readonly maxRecords: number
  private readonly inspectTimeoutMs: number

  constructor(private readonly options: InspectServiceOptions) {
    this.adapter = options.adapter
    this.log = options.logger.child('inspect')
    this.now = options.now ?? (() => Date.now())
    this.ttlMs = options.ttlMs ?? 2 * 60 * 60 * 1000
    this.maxRecords = options.maxRecords ?? 40
    this.inspectTimeoutMs = options.inspectTimeoutMs ?? 60_000
  }

  async inspect(rawUrl: string): Promise<MediaInfo> {
    const validation = validateMediaUrl(rawUrl)
    if (!validation.valid || !validation.provider || !validation.normalizedUrl) {
      throw validationFailure(validation)
    }

    const ytDlpPath = this.options.getYtDlpPath()
    if (!ytDlpPath) {
      fail('YTDLP_MISSING', 'yt-dlp não encontrado', 'O motor de extração yt-dlp não está instalado.', {
        hint: 'Use "Instalar yt-dlp" na faixa de dependências ou em Configurações → Motor.',
      })
    }

    const settings = this.options.getSettings()
    ensureCookiesFile(settings.cookiesFile)
    const startedAt = this.now()
    const provider = validation.provider
    const sourceUrl = validation.normalizedUrl
    this.log.info('Iniciando inspeção.', { provider: provider.id, url: sourceUrl })

    try {
      const rawInfo = await this.adapter.inspect(
        sourceUrl,
        { ytDlpPath, cookiesFile: settings.cookiesFile },
        { timeoutMs: this.inspectTimeoutMs },
      )

      const rawThumbnail = pickRawThumbnail(rawInfo)
      const thumbnail = rawThumbnail ? await this.options.cacheThumbnail(rawThumbnail) : undefined
      const inspectionId = crypto.randomUUID()
      const mapped = mapYtDlpInfo(rawInfo, {
        inspectionId,
        url: sourceUrl,
        provider,
        thumbnail: thumbnail ?? rawThumbnail,
      })

      if (mapped.media.isLive) {
        fail('LIVE_UNSUPPORTED', 'Transmissão ao vivo não suportada', 'Este link é uma transmissão ao vivo ou uma estreia agendada.', {
          hint: 'Baixe apenas vídeos já gravados. Após o fim da transmissão, o link passa a funcionar.',
        })
      }

      const record: InspectionRecord = {
        inspectionId,
        sourceUrl,
        provider,
        media: mapped.media,
        catalog: mapped.catalog,
        createdAtMs: this.now(),
      }
      this.remember(record)
      this.log.info('Inspeção concluída.', {
        inspectionId,
        provider: provider.id,
        title: mapped.media.title,
        elapsedMs: this.now() - startedAt,
        formats: mapped.catalog.formats.length,
        qualities: mapped.media.qualities.length,
        subtitles: mapped.media.subtitles.length,
      })
      return mapped.media
    } catch (error) {
      if (error instanceof AppErrorException) {
        this.log.warn('Inspeção falhou.', { provider: provider.id, code: error.appError.code, elapsedMs: this.now() - startedAt })
        throw error
      }
      const appErr = toAppError(error)
      this.log.error('Erro inesperado na inspeção.', { provider: provider.id, error })
      throw new AppErrorException(appErr)
    }
  }

  getRecord(inspectionId: string): InspectionRecord | null {
    const record = this.records.get(inspectionId)
    if (!record) return null
    if (this.now() - record.createdAtMs > this.ttlMs) {
      this.records.delete(inspectionId)
      return null
    }
    return record
  }

  private remember(record: InspectionRecord): void {
    this.records.set(record.inspectionId, record)
    while (this.records.size > this.maxRecords) {
      const oldest = this.records.keys().next().value as string | undefined
      if (!oldest) break
      this.records.delete(oldest)
    }
  }
}
