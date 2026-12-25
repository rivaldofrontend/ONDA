import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DependencyManager,
  managedBinaryPath,
  parseToolVersion,
  probeBinary,
  resolveToolPath,
} from '../src/main/core/dependencyManager'
import { AppErrorException } from '../src/main/core/errors'
import { createNullLogger } from '../src/main/core/logger'

const logger = createNullLogger()
let tmpDir: string

function touch(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, 'binario-falso')
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onda-deps-'))
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('managedBinaryPath', () => {
  it('usa .exe no Windows e nome simples nos demais sistemas', () => {
    expect(managedBinaryPath('/dados/bin', 'yt-dlp', 'win32')).toBe(path.join('/dados/bin', 'yt-dlp.exe'))
    expect(managedBinaryPath('/dados/bin', 'yt-dlp', 'linux')).toBe(path.join('/dados/bin', 'yt-dlp'))
    expect(managedBinaryPath('/dados/bin', 'ffmpeg', 'darwin')).toBe(path.join('/dados/bin', 'ffmpeg'))
  })
})

describe('resolveToolPath', () => {
  const managedDir = () => path.join(tmpDir, 'managed')
  const bundledDir = () => path.join(tmpDir, 'bundled')
  const pathDir = () => path.join(tmpDir, 'pathdir')
  const envDir = () => path.join(tmpDir, 'envdir')
  const envFile = () => path.join(tmpDir, 'custom', 'yt-dlp-custom.exe')

  it('segue a prioridade env → managed → bundled → PATH', () => {
    touch(envFile())
    touch(path.join(managedDir(), 'yt-dlp.exe'))
    touch(path.join(bundledDir(), 'yt-dlp.exe'))
    touch(path.join(pathDir(), 'yt-dlp.exe'))

    const base = { platform: 'win32' as const, managedDir: managedDir(), bundledDir: bundledDir() }

    // 1. Variável de ambiente com caminho de arquivo
    expect(
      resolveToolPath('yt-dlp', { ...base, env: { ONDA_YTDLP_PATH: envFile(), PATH: pathDir() } }),
    ).toEqual({ path: path.resolve(envFile()), source: 'env' })

    // 2. Variável de ambiente com pasta (procura o nome padrão do binário dentro dela)
    touch(path.join(envDir(), 'yt-dlp.exe'))
    expect(
      resolveToolPath('yt-dlp', { ...base, env: { YTDLP_PATH: envDir(), PATH: pathDir() } }),
    ).toEqual({ path: path.resolve(path.join(envDir(), 'yt-dlp.exe')), source: 'env' })

    // 3. Variável de ambiente inválida é ignorada → binário gerenciado
    expect(
      resolveToolPath('yt-dlp', { ...base, env: { ONDA_YTDLP_PATH: path.join(tmpDir, 'nao-existe'), PATH: pathDir() } }),
    ).toEqual({ path: path.join(managedDir(), 'yt-dlp.exe'), source: 'managed' })

    // 4. Sem gerenciado → embarcado
    fs.rmSync(path.join(managedDir(), 'yt-dlp.exe'))
    expect(resolveToolPath('yt-dlp', { ...base, env: { PATH: pathDir() } })).toEqual({
      path: path.join(bundledDir(), 'yt-dlp.exe'),
      source: 'bundled',
    })

    // 5. Sem embarcado → PATH do sistema (aceita aspas e entradas vazias)
    fs.rmSync(path.join(bundledDir(), 'yt-dlp.exe'))
    expect(
      resolveToolPath('yt-dlp', { ...base, env: { PATH: `;${path.join(tmpDir, 'vazio')};;"${pathDir()}";` } }),
    ).toEqual({ path: path.resolve(path.join(pathDir(), 'yt-dlp.exe')), source: 'path' })

    // 6. Nada encontrado
    fs.rmSync(path.join(pathDir(), 'yt-dlp.exe'))
    expect(resolveToolPath('yt-dlp', { ...base, env: { PATH: pathDir() } })).toEqual({ path: null, source: null })
  })

  it('funciona com ffmpeg e com a chave Path (Windows)', () => {
    const ffmpeg = path.join(pathDir(), 'ffmpeg.exe')
    touch(ffmpeg)
    const result = resolveToolPath('ffmpeg', {
      platform: 'win32',
      env: { Path: pathDir() },
      managedDir: managedDir(),
      bundledDir: bundledDir(),
    })
    expect(result).toEqual({ path: path.resolve(ffmpeg), source: 'path' })

    touch(path.join(bundledDir(), 'ffmpeg.exe'))
    const bundled = resolveToolPath('ffmpeg', {
      platform: 'win32',
      env: { FFMPEG_PATH: path.join(bundledDir(), 'ffmpeg.exe') },
      managedDir: managedDir(),
      bundledDir: bundledDir(),
    })
    expect(bundled.source).toBe('env')
  })

  it('no Linux/macOS aceita apenas o nome sem extensão e separador ":"', () => {
    const dir = path.join(tmpDir, 'posix')
    touch(path.join(dir, 'yt-dlp'))
    const result = resolveToolPath('yt-dlp', {
      platform: 'linux',
      env: { PATH: `${path.join(tmpDir, 'nada')}:${dir}` },
      managedDir: managedDir(),
      bundledDir: bundledDir(),
    })
    expect(result.source).toBe('path')
    expect(result.path).toBe(path.join(dir, 'yt-dlp'))
  })
})

describe('parseToolVersion', () => {
  it('extrai versão do yt-dlp', () => {
    expect(parseToolVersion('yt-dlp', '2026.12.12\n')).toBe('2026.12.12')
    expect(parseToolVersion('yt-dlp', '\n  2025.01.01  \nlinha extra')).toBe('2025.01.01')
    expect(parseToolVersion('yt-dlp', '')).toBeNull()
    expect(parseToolVersion('yt-dlp', '   \n ')).toBeNull()
  })

  it('extrai versão do ffmpeg em diferentes formatos de build', () => {
    expect(
      parseToolVersion('ffmpeg', 'ffmpeg version 9.1-full_build-www.gyan.dev Copyright (c) 2000-2026 the FFmpeg developers'),
    ).toBe('9.1')
    expect(parseToolVersion('ffmpeg', 'ffmpeg version n7.1 Copyright (c) 2000-2024')).toBe('n7.1')
    expect(parseToolVersion('ffmpeg', 'ffmpeg version 6.1.1-3ubuntu5 Copyright')).toBe('6.1.1')
    expect(parseToolVersion('ffmpeg', 'linha desconhecida')).toBe('linha desconhecida')
    expect(parseToolVersion('ffmpeg', '')).toBeNull()
  })
})

describe('probeBinary', () => {
  it('executa o binário e captura a versão', async () => {
    const result = await probeBinary(process.execPath, 'yt-dlp')
    expect(result.ok).toBe(true)
    expect(result.version).toMatch(/^v?\d+\./)
  })

  it('retorna ok=false com diagnóstico quando o binário não pode ser executado', async () => {
    const result = await probeBinary(path.join(tmpDir, 'nao-existe.exe'), 'yt-dlp')
    expect(result.ok).toBe(false)
    expect(result.version).toBeNull()
    expect(result.diagnostic).toBeTruthy()
  })
})

describe('DependencyManager', () => {
  it('checkAll informa ferramentas ausentes sem lançar exceção', async () => {
    const manager = new DependencyManager({
      platform: 'win32',
      env: { PATH: '' },
      managedDir: path.join(tmpDir, 'managed'),
      bundledDir: path.join(tmpDir, 'bundled'),
      logger,
    })
    const status = await manager.checkAll()
    expect(status.ytDlp).toEqual({ available: false, path: null, version: null, source: null })
    expect(status.ffmpeg).toEqual({ available: false, path: null, version: null, source: null })
    expect(Number.isNaN(Date.parse(status.checkedAt))).toBe(false)
    expect(manager.isInstalling()).toBe(false)
    expect(manager.getYtDlpBinary()).toBeNull()
    expect(manager.getManagedYtDlpPath()).toBe(path.join(tmpDir, 'managed', 'yt-dlp.exe'))
  })

  it('getYtDlpBinary e getFfmpegBinary usam a resolução por prioridade', () => {
    const bundled = path.join(tmpDir, 'bundled')
    touch(path.join(bundled, 'yt-dlp.exe'))
    touch(path.join(bundled, 'ffmpeg.exe'))
    const manager = new DependencyManager({
      platform: 'win32',
      env: { PATH: '' },
      managedDir: path.join(tmpDir, 'managed'),
      bundledDir: bundled,
      logger,
    })
    expect(manager.resolve('yt-dlp')).toEqual({ path: path.join(bundled, 'yt-dlp.exe'), source: 'bundled' })
    expect(manager.getYtDlpBinary()).toBe(path.join(bundled, 'yt-dlp.exe'))
    expect(manager.getFfmpegBinary()).toBe(path.join(bundled, 'ffmpeg.exe'))
  })

  it('instalação em plataforma não suportada falha com INTERNAL_ERROR e libera o lock', async () => {
    const manager = new DependencyManager({
      platform: 'freebsd' as NodeJS.Platform,
      env: { PATH: '' },
      managedDir: path.join(tmpDir, 'managed'),
      bundledDir: path.join(tmpDir, 'bundled'),
      logger,
    })
    await expect(manager.installYtDlp()).rejects.toSatisfy(
      (error: unknown) => error instanceof AppErrorException && error.appError.code === 'INTERNAL_ERROR',
    )
    expect(manager.isInstalling()).toBe(false)
  })
})
