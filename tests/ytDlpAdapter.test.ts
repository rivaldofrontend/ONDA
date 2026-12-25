import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppErrorException, appError } from '../src/main/core/errors'
import { createNullLogger } from '../src/main/core/logger'
import {
  YtDlpAdapter,
  ensureCookiesFile,
  looksLikeNetscapeCookies,
  type AdapterDownloadHooks,
} from '../src/main/core/ytDlpAdapter'
import type { AdapterDownloadTask } from '../src/main/core/ytDlpArgs'
import type { DownloadPlan } from '../src/shared/types'

let tmpDir: string
const logger = createNullLogger()
const adapter = new YtDlpAdapter(logger)

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onda-adapter-'))
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('ensureCookiesFile', () => {
  it('não faz nada quando não há cookies configurados', () => {
    expect(() => ensureCookiesFile(null)).not.toThrow()
    expect(() => ensureCookiesFile(undefined)).not.toThrow()
    expect(() => ensureCookiesFile('')).not.toThrow()
  })

  it('rejeita arquivo inexistente', () => {
    try {
      ensureCookiesFile(path.join(tmpDir, 'nao-existe.txt'))
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(AppErrorException)
      expect((error as AppErrorException).appError.code).toBe('COOKIES_INVALID')
      expect((error as AppErrorException).appError.title).toBe('Arquivo de cookies não encontrado')
    }
  })

  it('rejeita arquivo vazio, diretório e arquivo grande demais', () => {
    const empty = path.join(tmpDir, 'vazio.txt')
    fs.writeFileSync(empty, '')
    expect(() => ensureCookiesFile(empty)).toThrowError(AppErrorException)

    expect(() => ensureCookiesFile(tmpDir)).toThrowError(AppErrorException)

    const big = path.join(tmpDir, 'grande.txt')
    fs.writeFileSync(big, Buffer.alloc(10 * 1024 * 1024 + 1, 0x23))
    expect(() => ensureCookiesFile(big)).toThrowError(AppErrorException)
  })

  it('aceita arquivo comum dentro do limite', () => {
    const file = path.join(tmpDir, 'cookies.txt')
    fs.writeFileSync(file, '# Netscape HTTP Cookie File\n')
    expect(() => ensureCookiesFile(file)).not.toThrow()
  })
})

describe('looksLikeNetscapeCookies', () => {
  it('aceita cabeçalho Netscape', () => {
    expect(looksLikeNetscapeCookies('# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tA\tB')).toBe(true)
    expect(looksLikeNetscapeCookies('\uFEFF# HTTP Cookie File\n')).toBe(true)
  })

  it('aceita linhas tabuladas com domínio válido mesmo sem cabeçalho', () => {
    expect(looksLikeNetscapeCookies('.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSID\tvalor')).toBe(true)
  })

  it('rejeita JSON, texto comum e conteúdo vazio', () => {
    expect(looksLikeNetscapeCookies('')).toBe(false)
    expect(looksLikeNetscapeCookies('{"cookies": []}')).toBe(false)
    expect(looksLikeNetscapeCookies('apenas uma linha qualquer')).toBe(false)
    expect(looksLikeNetscapeCookies('# comentário\n\n')).toBe(false)
  })
})

describe('YtDlpAdapter', () => {
  it('inspect falha com YTDLP_MISSING quando o binário não existe', async () => {
    const missing = path.join(tmpDir, 'yt-dlp-inexistente.exe')
    await expect(adapter.inspect('https://example.com/video', { ytDlpPath: missing, cookiesFile: null })).rejects.toSatisfy(
      (error: unknown) => error instanceof AppErrorException && error.appError.code === 'YTDLP_MISSING',
    )
  })

  it('inspect valida cookies antes de iniciar o processo', async () => {
    await expect(
      adapter.inspect('https://example.com/video', {
        ytDlpPath: process.execPath,
        cookiesFile: path.join(tmpDir, 'nao-existe.txt'),
      }),
    ).rejects.toSatisfy(
      (error: unknown) => error instanceof AppErrorException && error.appError.code === 'COOKIES_INVALID',
    )
  })

  const planBase: DownloadPlan = {
    mode: 'video',
    selector: '137+140',
    needsMerge: true,
    mergeContainer: 'mp4',
    components: [],
    formatSummary: '1080p · MP4 · H.264 + AAC',
    qualityLabel: 'Melhor (1080p)',
  }

  const task: AdapterDownloadTask = {
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    destination: tmpDir,
    filenameTemplate: '%(title)s.%(ext)s',
    plan: planBase,
    title: 'Teste',
  }

  function hooks(signal = new AbortController().signal): AdapterDownloadHooks {
    return { signal, onProgress: () => undefined, onStage: () => undefined, onPartialFile: () => undefined }
  }

  it('download exige ffmpeg quando o plano precisa de mesclagem', async () => {
    await expect(
      adapter.download(task, { ytDlpPath: process.execPath, ffmpegPath: null }, hooks()),
    ).rejects.toSatisfy(
      (error: unknown) => error instanceof AppErrorException && error.appError.code === 'FFMPEG_MISSING',
    )
  })

  it('download exige ffmpeg no modo áudio', async () => {
    const audioTask: AdapterDownloadTask = {
      ...task,
      plan: { ...planBase, mode: 'audio', audioFormat: 'mp3', needsMerge: false, mergeContainer: undefined },
    }
    await expect(
      adapter.download(audioTask, { ytDlpPath: process.execPath, ffmpegPath: null }, hooks()),
    ).rejects.toSatisfy(
      (error: unknown) => error instanceof AppErrorException && error.appError.code === 'FFMPEG_MISSING',
    )
  })

  it('download com sinal já abortado falha com CANCELLED sem iniciar processo', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(
      adapter.download(task, { ytDlpPath: process.execPath, ffmpegPath: process.execPath }, hooks(controller.signal)),
    ).rejects.toSatisfy(
      (error: unknown) => error instanceof AppErrorException && error.appError.code === 'CANCELLED',
    )
  })

  it('download retorna YTDLP_MISSING quando o binário não pode ser iniciado', async () => {
    const simpleTask: AdapterDownloadTask = {
      ...task,
      plan: { ...planBase, needsMerge: false, mergeContainer: undefined, selector: '18' },
    }
    await expect(
      adapter.download(simpleTask, { ytDlpPath: path.join(tmpDir, 'nao-existe.exe'), ffmpegPath: null }, hooks()),
    ).rejects.toSatisfy((error: unknown) => error instanceof AppErrorException && error.appError.code === 'YTDLP_MISSING')
  })

  it('erro interno do adapter é exposto como AppErrorException', () => {
    const error = new AppErrorException(appError('NETWORK_ERROR', 't', 'm'))
    expect(error.appError.code).toBe('NETWORK_ERROR')
  })
})
