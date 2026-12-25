import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppErrorException } from '../src/main/core/errors'
import { createDefaultSettings } from '../src/main/core/stores/settingsStore'
import {
  AppCore,
  historyEntryFromJob,
  missingToolError,
  validateSettingsPatch,
} from '../src/main/services/appCore'
import type { AppSettings, DownloadJob, SettingsPatch } from '../src/shared/types'

let tmpDir: string
let cookiesDir: string

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onda-core-'))
  cookiesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onda-cookies-'))
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
  fs.rmSync(cookiesDir, { recursive: true, force: true })
})

function expectCode(fn: () => unknown, code: string): AppErrorException {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(AppErrorException)
    expect((error as AppErrorException).appError.code).toBe(code)
    return error as AppErrorException
  }
  expect.unreachable(`esperava erro ${code}`)
}

async function expectCodeAsync(promise: Promise<unknown>, code: string): Promise<AppErrorException> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(AppErrorException)
    expect((error as AppErrorException).appError.code).toBe(code)
    return error as AppErrorException
  }
  expect.unreachable(`esperava erro ${code}`)
}

function makeJob(overrides: Partial<DownloadJob> = {}): DownloadJob {
  return {
    id: 'job-1',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: 'Vídeo de teste',
    thumbnail: 'onda-thumb://cache/a.jpg',
    provider: { id: 'youtube', name: 'YouTube', color: '#ff5d5d' },
    uploader: 'Canal',
    mode: 'video',
    formatSummary: '1080p · MP4 · H.264 + AAC',
    qualityLabel: 'Melhor (1080p)',
    destination: path.join(tmpDir, 'destino'),
    status: 'completed',
    progress: { percent: 100, downloadedBytes: 10, totalBytes: 10, speedBps: 0, stage: 'done' },
    filePath: path.join(tmpDir, 'destino', 'Video [abc].mp4'),
    fileName: 'Video [abc].mp4',
    fileSize: 10,
    createdAt: '2026-01-01T10:00:00.000Z',
    startedAt: '2026-01-01T10:00:01.000Z',
    completedAt: '2026-01-01T10:00:30.000Z',
    attempts: 1,
    ...overrides,
  }
}

describe('historyEntryFromJob', () => {
  it('ignora jobs que ainda não terminaram', () => {
    expect(historyEntryFromJob(makeJob({ status: 'queued' }))).toBeNull()
    expect(historyEntryFromJob(makeJob({ status: 'downloading' }))).toBeNull()
    expect(historyEntryFromJob(makeJob({ status: 'processing' }))).toBeNull()
    expect(historyEntryFromJob(makeJob({ status: 'paused' }))).toBeNull()
  })

  it('converte job concluído em entrada de histórico', () => {
    const entry = historyEntryFromJob(makeJob())!
    expect(entry).toMatchObject({
      id: 'job-1',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      title: 'Vídeo de teste',
      mode: 'video',
      status: 'completed',
      filePath: path.join(tmpDir, 'destino', 'Video [abc].mp4'),
      fileName: 'Video [abc].mp4',
      fileSize: 10,
      createdAt: '2026-01-01T10:00:00.000Z',
      finishedAt: '2026-01-01T10:00:30.000Z',
    })
    expect(entry.provider).toEqual({ id: 'youtube', name: 'YouTube', color: '#ff5d5d' })
    expect(entry.error).toBeUndefined()
  })

  it('preserva erro em jobs falhos e usa completedAt ausente como agora', () => {
    const error = { code: 'NETWORK_ERROR' as const, title: 'Falha', message: 'Sem rede', retryable: true }
    const failed = historyEntryFromJob(makeJob({ status: 'failed', error, completedAt: undefined }))!
    expect(failed.status).toBe('failed')
    expect(failed.error).toEqual(error)
    expect(Number.isNaN(Date.parse(failed.finishedAt))).toBe(false)

    const cancelled = historyEntryFromJob(makeJob({ status: 'cancelled' }))!
    expect(cancelled.status).toBe('cancelled')
  })
})

describe('validateSettingsPatch', () => {
  let current: AppSettings
  beforeEach(() => {
    current = createDefaultSettings(path.join(tmpDir, 'Onda'))
  })
  const validCookies = () => {
    const file = path.join(cookiesDir, 'cookies.txt')
    fs.writeFileSync(file, '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tvalor\n')
    return file
  }

  it('aceita patch vazio', () => {
    expect(validateSettingsPatch(current, {})).toEqual({})
  })

  it('cria e normaliza a pasta de destino', () => {
    const target = path.join(tmpDir, 'novos', 'downloads')
    const validated = validateSettingsPatch(current, { downloadDir: `  ${target}  ` })
    expect(validated.downloadDir).toBe(path.resolve(target))
    expect(fs.statSync(target).isDirectory()).toBe(true)
    expectCode(() => validateSettingsPatch(current, { downloadDir: '   ' }), 'INVALID_INPUT')
  })

  it('rejeita destino impossível com PERMISSION_DENIED', () => {
    const file = path.join(tmpDir, 'arquivo-existente')
    fs.writeFileSync(file, 'x')
    // Criar uma pasta dentro de um arquivo falha no mkdir recursivo.
    const error = expectCode(
      () => validateSettingsPatch(current, { downloadDir: path.join(file, 'subpasta') }),
      'PERMISSION_DENIED',
    )
    expect(error.appError.title).toBe('Não foi possível usar esta pasta')
  })

  it('valida cookies no formato Netscape', () => {
    const file = validCookies()
    expect(validateSettingsPatch(current, { cookiesFile: file }).cookiesFile).toBe(path.resolve(file))
    expect(validateSettingsPatch(current, { cookiesFile: null }).cookiesFile).toBeNull()
    expect(validateSettingsPatch(current, { cookiesFile: '' }).cookiesFile).toBeNull()

    const invalid = path.join(cookiesDir, 'invalido.json')
    fs.writeFileSync(invalid, '{"cookies": []}')
    const error = expectCode(() => validateSettingsPatch(current, { cookiesFile: invalid }), 'COOKIES_INVALID')
    expect(error.appError.title).toBe('Arquivo de cookies inválido')

    expectCode(() => validateSettingsPatch(current, { cookiesFile: path.join(cookiesDir, 'nao-existe.txt') }), 'COOKIES_INVALID')
    expectCode(() => validateSettingsPatch(current, { cookiesFile: 123 as unknown as string }), 'INVALID_INPUT')
  })

  it('valida limites de concorrência e padrões', () => {
    expect(validateSettingsPatch(current, { maxConcurrent: 1 }).maxConcurrent).toBe(1)
    expect(validateSettingsPatch(current, { maxConcurrent: 4 }).maxConcurrent).toBe(4)
    expectCode(() => validateSettingsPatch(current, { maxConcurrent: 0 }), 'INVALID_INPUT')
    expectCode(() => validateSettingsPatch(current, { maxConcurrent: 5 }), 'INVALID_INPUT')
    expectCode(() => validateSettingsPatch(current, { maxConcurrent: 1.5 }), 'INVALID_INPUT')

    expect(validateSettingsPatch(current, { defaultQuality: 'best' }).defaultQuality).toBe('best')
    expect(validateSettingsPatch(current, { defaultQuality: '1080' }).defaultQuality).toBe('1080')
    expectCode(() => validateSettingsPatch(current, { defaultQuality: '4k' }), 'INVALID_INPUT')
    expectCode(() => validateSettingsPatch(current, { defaultQuality: '12' }), 'INVALID_INPUT')

    expect(validateSettingsPatch(current, { defaultContainer: 'mkv' }).defaultContainer).toBe('mkv')
    expectCode(() => validateSettingsPatch(current, { defaultContainer: 'avi' as 'mp4' }), 'INVALID_INPUT')

    for (const format of ['mp3', 'aac', 'opus', 'flac', 'wav'] as const) {
      expect(validateSettingsPatch(current, { defaultAudioFormat: format }).defaultAudioFormat).toBe(format)
    }
    expectCode(
      () => validateSettingsPatch(current, { defaultAudioFormat: 'ogg' as 'mp3' }),
      'INVALID_INPUT',
    )
  })

  it('rejeita patch que não é objeto', () => {
    expectCode(() => validateSettingsPatch(current, null as unknown as SettingsPatch), 'INVALID_INPUT')
  })
})

describe('AppCore (integração sem binários)', () => {
  let core: AppCore
  const paths = () => ({
    userDataDir: path.join(tmpDir, 'userdata'),
    bundledBinDir: path.join(tmpDir, 'bundled-bin'),
    defaultDownloadsRoot: path.join(tmpDir, 'downloads'),
    version: '1.2.3-test',
    platform: 'win32' as const,
    env: { PATH: '' } as NodeJS.ProcessEnv,
    consoleLogs: false,
  })

  beforeEach(async () => {
    core = new AppCore(paths())
    await core.init()
  })

  afterEach(() => {
    core.dispose()
  })

  it('inicializa com configurações padrão, dependências ausentes e fila vazia', () => {
    const bootstrap = core.getBootstrap()
    expect(bootstrap.settings).toEqual(createDefaultSettings(path.join(tmpDir, 'downloads', 'Onda')))
    expect(fs.statSync(bootstrap.settings.downloadDir).isDirectory()).toBe(true)
    expect(bootstrap.dependencies.ytDlp.available).toBe(false)
    expect(bootstrap.dependencies.ffmpeg.available).toBe(false)
    expect(bootstrap.queue).toEqual([])
    expect(bootstrap.history).toEqual([])
    expect(bootstrap.info).toEqual({
      version: '1.2.3-test',
      platform: 'win32',
      userDataDir: path.join(tmpDir, 'userdata'),
      logFile: path.join(tmpDir, 'userdata', 'logs', 'onda.log'),
    })
    expect(fs.existsSync(bootstrap.info.logFile)).toBe(true)
    // O log é JSON Lines estruturado.
    const firstLog = JSON.parse(fs.readFileSync(bootstrap.info.logFile, 'utf8').split('\n')[0]!)
    expect(firstLog).toMatchObject({ level: 'info', component: 'onda:core', message: expect.stringContaining('Inicializando') })
    expect(typeof firstLog.ts).toBe('string')
  })

  it('persiste configurações e emite evento de atualização', () => {
    const events: AppSettings[] = []
    core.setEvents({ onSettingsUpdated: (settings) => events.push(settings) })

    const updated = core.updateSettings({ maxConcurrent: 3, defaultContainer: 'mkv', defaultAudioFormat: 'flac' })
    expect(updated).toMatchObject({ maxConcurrent: 3, defaultContainer: 'mkv', defaultAudioFormat: 'flac' })
    expect(events).toEqual([updated])

    const onDisk = JSON.parse(fs.readFileSync(path.join(tmpDir, 'userdata', 'settings.json'), 'utf8'))
    expect(onDisk).toMatchObject({ maxConcurrent: 3, defaultContainer: 'mkv', defaultAudioFormat: 'flac' })
    expect(core.getSettings()).toEqual(updated)

    expectCode(() => core.updateSettings({ maxConcurrent: 99 }), 'INVALID_INPUT')
    expect(core.getSettings().maxConcurrent).toBe(3)
  })

  it('rejeita cookies removidos depois de configurados', () => {
    const cookies = path.join(cookiesDir, 'cookies.txt')
    fs.writeFileSync(cookies, '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tA\tB\n')
    expect(core.updateSettings({ cookiesFile: cookies }).cookiesFile).toBe(path.resolve(cookies))
    fs.rmSync(cookies)
    // A validação ocorre ao reenviar o mesmo caminho ou ao inspecionar/enfileirar.
    expectCode(() => core.updateSettings({ cookiesFile: cookies }), 'COOKIES_INVALID')
  })

  it('valida links na inspeção e informa dependência ausente', async () => {
    await expectCodeAsync(core.inspect('https://www.youtube.com/playlist?list=PL1'), 'PLAYLIST_UNSUPPORTED')
    await expectCodeAsync(core.inspect('não é um link'), 'INVALID_URL')
    // Link válido: passa pela validação, mas o yt-dlp não está disponível neste ambiente de teste.
    await expectCodeAsync(core.inspect('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'YTDLP_MISSING')
  })

  it('operações sobre jobs inexistentes falham com INVALID_INPUT', () => {
    expectCode(() => core.enqueue({ inspectionId: 'expirada', selection: { mode: 'video', quality: 'best', container: 'mp4', audioFormat: 'mp3', subtitle: null } }), 'INVALID_INPUT')
    expectCode(() => core.pauseJob('x'), 'INVALID_INPUT')
    expectCode(() => core.resumeJob('x'), 'INVALID_INPUT')
    expectCode(() => core.cancelJob('x'), 'INVALID_INPUT')
    expectCode(() => core.retryJob('x'), 'INVALID_INPUT')
    expectCode(() => core.removeJob('x'), 'INVALID_INPUT')
    expect(core.findJob('x')).toBeNull()
    expect(core.getActiveDownloadCount()).toBe(0)
    expect(core.clearFinishedJobs()).toEqual([])
  })

  it('gerencia histórico vazio e expõe estado das dependências', async () => {
    expect(core.getHistory()).toEqual([])
    expect(core.removeHistoryEntry('x')).toEqual([])
    expect(core.clearHistory()).toEqual([])
    expect(core.findHistoryEntry('x')).toBeUndefined()

    const refreshed = await core.refreshDependencies()
    expect(refreshed.ytDlp.available).toBe(false)
    expect(core.getDependencies()).toEqual(refreshed)
  })

  it('erros padrão de ferramenta ausente', () => {
    expect(missingToolError('yt-dlp')).toMatchObject({ code: 'YTDLP_MISSING', retryable: false })
    expect(missingToolError('ffmpeg')).toMatchObject({ code: 'FFMPEG_MISSING', retryable: false })
  })
})
