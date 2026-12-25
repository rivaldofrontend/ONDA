import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import type { Logger } from '../core/logger'

const MAX_THUMBNAIL_BYTES = 8 * 1024 * 1024
const MAX_REDIRECTS = 4
const THUMBNAIL_PROTOCOL = 'onda-thumb'
const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
}
const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
}

export function thumbnailProtocolUrl(fileName: string): string {
  return `${THUMBNAIL_PROTOCOL}://cache/${fileName}`
}

export function mimeForThumbnail(fileName: string): string {
  const extension = fileName.split('.').pop()?.toLowerCase() ?? ''
  return EXT_TO_MIME[extension] ?? 'application/octet-stream'
}

export function isValidThumbnailFileName(fileName: string): boolean {
  return /^[a-f0-9]{64}\.(jpg|png|webp|gif|avif)$/.test(fileName)
}

function extensionFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    const ext = parsed.pathname.split('.').pop()?.toLowerCase() ?? ''
    if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'].includes(ext)) return ext === 'jpeg' ? 'jpg' : ext
  } catch {
    // ignora
  }
  return null
}

/**
 * Baixa miniaturas para o cache local e as expõe via protocolo customizado
 * `onda-thumb://cache/<arquivo>`, evitando links remotos quebrados no histórico.
 * Se o download falhar, mantém a URL remota original.
 */
export class ThumbnailCache {
  private readonly log: Logger | undefined

  constructor(
    private readonly cacheDir: string,
    logger?: Logger,
  ) {
    this.log = logger?.child('thumbs')
  }

  private findCached(hash: string): string | null {
    for (const ext of ['jpg', 'png', 'webp', 'gif', 'avif']) {
      const file = path.join(this.cacheDir, `${hash}.${ext}`)
      if (fs.existsSync(file)) return thumbnailProtocolUrl(`${hash}.${ext}`)
    }
    return null
  }

  async cache(url: string | undefined, timeoutMs = 5000): Promise<string | undefined> {
    if (!url) return undefined
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return undefined
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return url

    const hash = crypto.createHash('sha256').update(url).digest('hex')
    const existing = this.findCached(hash)
    if (existing) return existing

    try {
      const buffer = await this.download(parsed, timeoutMs)
      if (!buffer) return url
      const { data, ext } = buffer
      fs.mkdirSync(this.cacheDir, { recursive: true })
      const fileName = `${hash}.${ext}`
      const target = path.join(this.cacheDir, fileName)
      const temp = `${target}.${process.pid}.tmp`
      fs.writeFileSync(temp, data)
      fs.renameSync(temp, target)
      return thumbnailProtocolUrl(fileName)
    } catch (error) {
      this.log?.debug('Miniatura não pôde ser armazenada em cache; usando URL remota.', {
        error: error instanceof Error ? error.message : String(error),
      })
      return url
    }
  }

  private download(url: URL, timeoutMs: number, redirectsLeft = MAX_REDIRECTS): Promise<{ data: Buffer; ext: string } | null> {
    return new Promise((resolve, reject) => {
      const client = url.protocol === 'https:' ? https : http
      let settled = false
      const done = (callback: () => void): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        callback()
      }
      const request = client.get(
        url,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
            Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
          },
        },
        (response) => {
          const status = response.statusCode ?? 0
          if (status >= 300 && status < 400 && response.headers.location) {
            response.resume()
            if (redirectsLeft <= 0) {
              done(() => reject(new Error('Redirecionamentos excessivos')))
              return
            }
            const next = new URL(response.headers.location, url).toString()
            this.download(new URL(next), timeoutMs, redirectsLeft - 1).then(
              (result) => done(() => resolve(result)),
              (error) => done(() => reject(error)),
            )
            return
          }
          if (status < 200 || status >= 300) {
            response.resume()
            done(() => reject(new Error(`HTTP ${status}`)))
            return
          }
          const contentType = String(response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
          let ext = MIME_TO_EXT[contentType] ?? extensionFromUrl(url.toString())
          if (contentType && !contentType.startsWith('image/')) {
            response.resume()
            done(() => reject(new Error(`Conteúdo não é imagem (${contentType})`)))
            return
          }
          if (!ext) {
            // Conteúdo parece imagem, mas sem tipo reconhecido: usa fallback jpg apenas se for informado.
            response.resume()
            done(() => resolve(null))
            return
          }
          const chunks: Buffer[] = []
          let received = 0
          response.on('data', (chunk: Buffer) => {
            received += chunk.length
            if (received > MAX_THUMBNAIL_BYTES) {
              response.destroy()
              done(() => reject(new Error('Miniatura grande demais')))
              return
            }
            chunks.push(chunk)
          })
          response.on('end', () => {
            done(() => resolve({ data: Buffer.concat(chunks), ext: ext as string }))
          })
          response.on('error', (error) => done(() => reject(error)))
        },
      )
      const timer = setTimeout(() => {
        request.destroy(new Error('Tempo esgotado ao baixar miniatura'))
      }, timeoutMs)
      request.on('error', (error) => done(() => reject(error)))
    })
  }
}
