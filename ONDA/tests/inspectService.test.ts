import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppErrorException, appError } from '../src/main/core/errors'
import type { RawYtDlpInfo } from '../src/main/core/formatMapper'
import { createNullLogger } from '../src/main/core/logger'
import type { DownloadAdapter } from '../src/main/core/ytDlpAdapter'
import { InspectService } from '../src/main/services/inspectService'
import { PROVIDERS } from '../src/shared/providers'
import { createDefaultSettings } from '../src/main/core/stores/settingsStore'
import type { AppSettings } from '../src/shared/types'

const RAW_INFO: RawYtDlpInfo = {
  title: 'Vídeo de teste',
  channel: 'Canal',
  duration: 100,
  webpage_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  extractor_key: 'Youtube',
  thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  formats: [
    { format_id: '137', ext: 'mp4', vcodec: 'avc1.640028', acodec: 'none', width: 1920, height: 1080, filesize: 10_000_000 },
    { format_id: '140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 128, filesize: 1_000_000 },
  ],
  subtitles: { pt: [{ ext: 'vtt', url: 'https://example.com/pt.vtt' }] },
}

let tmpDir: string

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onda-inspect-'))
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

function setup(overrides: Partial<ConstructorParameters<typeof InspectService>[0]> = {}) {
  const inspect = vi.fn(async (): Promise<RawYtDlpInfo> => RAW_INFO)
  const adapter: DownloadAdapter = {
    inspect,
    download: vi.fn(async () => {
      throw new Error('não usado')
    }),
  }
  const settings: AppSettings = { ...createDefaultSettings(path.join(tmpDir, 'destino')), cookiesFile: null }
  const cacheThumbnail = vi.fn(async (url: string | undefined) => (url ? 'onda-thumb://cache/abc123.jpg' : undefined))
  let clock = 1_000_000
  const service = new InspectService({
    adapter,
    getYtDlpPath: () => 'C:\\bin\\yt-dlp.exe',
    getSettings: () => settings,
    cacheThumbnail,
    logger: createNullLogger(),
    now: () => clock,
    inspectTimeoutMs: 1234,
    ttlMs: 10_000,
    maxRecords: 2,
    ...overrides,
  })
  return {
    service,
    inspect,
    cacheThumbnail,
    settings,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<AppErrorException> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(AppErrorException)
    expect((error as AppErrorException).appError.code).toBe(code)
    return error as AppErrorException
  }
  expect.unreachable(`esperava erro ${code}`)
}

describe('InspectService', () => {
  it('valida o link antes de chamar o extrator', async () => {
    const { service, inspect } = setup()
    const error = await expectCode(service.inspect('https://www.youtube.com/playlist?list=PL123'), 'PLAYLIST_UNSUPPORTED')
    expect(error.appError.hint).toContain('individual')
    await expectCode(service.inspect('texto qualquer'), 'INVALID_URL')
    await expectCode(service.inspect('https://www.youtube.com/@canal'), 'UNSUPPORTED_URL')
    expect(inspect).not.toHaveBeenCalled()
  })

  it('exige yt-dlp instalado', async () => {
    const { service, inspect } = setup({ getYtDlpPath: () => null })
    await expectCode(service.inspect('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'YTDLP_MISSING')
    expect(inspect).not.toHaveBeenCalled()
  })

  it('valida cookies configurados antes de inspecionar', async () => {
    const { service, settings, inspect } = setup()
    settings.cookiesFile = path.join(tmpDir, 'cookies-inexistente.txt')
    await expectCode(service.inspect('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'COOKIES_INVALID')
    expect(inspect).not.toHaveBeenCalled()
  })

  it('inspeciona, guarda miniatura em cache e mantém o catálogo interno', async () => {
    const { service, inspect, cacheThumbnail } = setup()
    const media = await service.inspect('https://youtu.be/dQw4w9WgXcQ?si=xyz')

    expect(inspect).toHaveBeenCalledTimes(1)
    const [url, runtime, options] = inspect.mock.calls[0] as unknown as [string, { ytDlpPath: string; cookiesFile: string | null }, { timeoutMs: number }]
    expect(url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(runtime).toEqual({ ytDlpPath: 'C:\\bin\\yt-dlp.exe', cookiesFile: null })
    expect(options).toEqual({ timeoutMs: 1234 })

    expect(cacheThumbnail).toHaveBeenCalledWith('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')
    expect(media.thumbnail).toBe('onda-thumb://cache/abc123.jpg')
    expect(media.provider).toEqual(PROVIDERS.youtube)
    expect(media.url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(media.title).toBe('Vídeo de teste')
    expect(media.qualities.map((q) => q.id)).toEqual(['best', '1080'])
    expect(media.subtitles.map((s) => s.lang)).toEqual(['pt'])

    const record = service.getRecord(media.inspectionId)
    expect(record).not.toBeNull()
    expect(record!.sourceUrl).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(record!.provider).toEqual(PROVIDERS.youtube)
    expect(record!.catalog.formats.map((f) => f.id)).toEqual(['137', '140'])
    expect(service.getRecord('inexistente')).toBeNull()
  })

  it('mantém a URL original como miniatura quando o cache falha', async () => {
    const { service } = setup({ cacheThumbnail: async () => undefined })
    const media = await service.inspect('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(media.thumbnail).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')
  })

  it('rejeita transmissão ao vivo sem guardar registro', async () => {
    const live: RawYtDlpInfo = { ...RAW_INFO, is_live: true }
    const { service } = setup({ adapter: { inspect: async () => live, download: async () => ({ filePath: '' }) } })
    const error = await expectCode(service.inspect('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'LIVE_UNSUPPORTED')
    expect(error.appError.title).toBe('Transmissão ao vivo não suportada')
  })

  it('rejeita playlists retornadas pelo extrator', async () => {
    const playlist: RawYtDlpInfo = { _type: 'playlist', entries: [{ id: 'a' }] }
    const { service } = setup({ adapter: { inspect: async () => playlist, download: async () => ({ filePath: '' }) } })
    await expectCode(service.inspect('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'PLAYLIST_UNSUPPORTED')
  })

  it('propaga AppError do adapter e converte erros inesperados', async () => {
    const known = setup({
      adapter: {
        inspect: async () => {
          throw new AppErrorException(appError('NETWORK_ERROR', 'Falha de conexão', 'Sem rede'))
        },
        download: async () => ({ filePath: '' }),
      },
    })
    const first = await expectCode(known.service.inspect('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'NETWORK_ERROR')
    expect(first.appError.title).toBe('Falha de conexão')

    const unknown = setup({
      adapter: {
        inspect: async () => {
          throw new Error('inesperado')
        },
        download: async () => ({ filePath: '' }),
      },
    })
    const second = await expectCode(unknown.service.inspect('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'INTERNAL_ERROR')
    expect(second.appError.detail).toBe('inesperado')
  })

  it('expira registros conforme o TTL', async () => {
    const { service, advance } = setup({ ttlMs: 10_000 })
    const media = await service.inspect('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    advance(9_999)
    expect(service.getRecord(media.inspectionId)).not.toBeNull()
    advance(2)
    expect(service.getRecord(media.inspectionId)).toBeNull()
  })

  it('descarta os registros mais antigos ao exceder maxRecords', async () => {
    const { service } = setup({ maxRecords: 2 })
    const a = await service.inspect('https://www.youtube.com/watch?v=aaaaaaaaaaa')
    const b = await service.inspect('https://www.youtube.com/watch?v=bbbbbbbbbbb')
    const c = await service.inspect('https://www.youtube.com/watch?v=ccccccccccc')
    expect(service.getRecord(a.inspectionId)).toBeNull()
    expect(service.getRecord(b.inspectionId)).not.toBeNull()
    expect(service.getRecord(c.inspectionId)).not.toBeNull()
  })

  it('passa cookies configurados ao adapter', async () => {
    const { service, settings, inspect } = setup()
    const cookies = path.join(tmpDir, 'cookies.txt')
    fs.writeFileSync(cookies, '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tA\tB\n')
    settings.cookiesFile = cookies
    await service.inspect('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    const runtime = (inspect.mock.calls[0] as unknown as [string, { cookiesFile: string | null }])[1]
    expect(runtime.cookiesFile).toBe(cookies)
  })
})
