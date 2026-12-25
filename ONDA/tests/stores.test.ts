import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createNullLogger } from '../src/main/core/logger'
import { HistoryStore } from '../src/main/core/stores/historyStore'
import { JsonFileStore } from '../src/main/core/stores/jsonFileStore'
import {
  SettingsStore,
  createDefaultSettings,
  sanitizeSettings,
} from '../src/main/core/stores/settingsStore'
import type { AppSettings, HistoryEntry } from '../src/shared/types'

const logger = createNullLogger()
let tmpDir: string

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onda-stores-'))
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('JsonFileStore', () => {
  it('retorna os padrões quando o arquivo não existe e persiste com escrita atômica', () => {
    const file = path.join(tmpDir, 'dados.json')
    const store = new JsonFileStore(file, () => ({ total: 0 }))
    expect(store.load()).toEqual({ total: 0 })
    expect(fs.existsSync(file)).toBe(false)

    store.save({ total: 42 })
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ total: 42 })
    expect(new JsonFileStore(file, () => ({ total: 0 })).load()).toEqual({ total: 42 })
    expect(fs.readdirSync(tmpDir).filter((name) => name.includes('.tmp'))).toEqual([])
  })

  it('move arquivo corrompido para quarentena e usa padrões', () => {
    const file = path.join(tmpDir, 'corrompido.json')
    fs.writeFileSync(file, '{ não é json')
    const store = new JsonFileStore(file, () => ({ ok: true }), { logger })
    expect(store.load()).toEqual({ ok: true })
    const files = fs.readdirSync(tmpDir)
    expect(files.some((name) => name.startsWith('corrompido.json.corrupt-'))).toBe(true)
    expect(fs.existsSync(file)).toBe(false)
  })

  it('quarentena conteúdo reprovado pelo validador', () => {
    const file = path.join(tmpDir, 'invalido.json')
    fs.writeFileSync(file, JSON.stringify({ formato: 'errado' }))
    const store = new JsonFileStore(
      file,
      () => ({ formato: 'certo' }),
      { logger, validate: (raw) => ((raw as { formato?: string }).formato === 'certo' ? (raw as { formato: string }) : null) },
    )
    expect(store.load()).toEqual({ formato: 'certo' })
    expect(fs.readdirSync(tmpDir).some((name) => name.startsWith('invalido.json.corrupt-'))).toBe(true)
  })
})

describe('settingsStore', () => {
  const defaults: AppSettings = {
    downloadDir: path.join(os.tmpdir(), 'Onda'),
    cookiesFile: null,
    maxConcurrent: 2,
    defaultQuality: 'best',
    defaultContainer: 'mp4',
    defaultAudioFormat: 'mp3',
  }

  it('createDefaultSettings usa os padrões esperados', () => {
    const created = createDefaultSettings('/tmp/Onda')
    expect(created).toEqual({
      downloadDir: '/tmp/Onda',
      cookiesFile: null,
      maxConcurrent: 2,
      defaultQuality: 'best',
      defaultContainer: 'mp4',
      defaultAudioFormat: 'mp3',
    })
  })

  it('sanitizeSettings aplica limites e fallbacks', () => {
    const sanitized = sanitizeSettings(
      {
        downloadDir: 'relativo/inexistente',
        cookiesFile: '  ',
        maxConcurrent: 99,
        defaultQuality: '4k',
        defaultContainer: 'avi',
        defaultAudioFormat: 'ogg',
      },
      defaults,
    )
    // maxConcurrent é limitado entre 1 e 4 (99 → 4); os demais inválidos caem no padrão.
    expect(sanitized).toEqual({ ...defaults, maxConcurrent: 4 })

    const clampedHigh = sanitizeSettings({ ...defaults, maxConcurrent: 10 }, defaults)
    expect(clampedHigh.maxConcurrent).toBe(4)
    const clampedLow = sanitizeSettings({ ...defaults, maxConcurrent: 0 }, defaults)
    expect(clampedLow.maxConcurrent).toBe(1)
    const rounded = sanitizeSettings({ ...defaults, maxConcurrent: 2.6 }, defaults)
    expect(rounded.maxConcurrent).toBe(3)
    const nan = sanitizeSettings({ ...defaults, maxConcurrent: Number.NaN }, defaults)
    expect(nan.maxConcurrent).toBe(2)

    const valid = sanitizeSettings(
      {
        downloadDir: path.join(tmpDir, 'Destino'),
        cookiesFile: path.join(tmpDir, 'cookies.txt'),
        maxConcurrent: 3,
        defaultQuality: '1080',
        defaultContainer: 'mkv',
        defaultAudioFormat: 'flac',
      },
      defaults,
    )
    expect(valid).toEqual({
      downloadDir: path.join(tmpDir, 'Destino'),
      cookiesFile: path.join(tmpDir, 'cookies.txt'),
      maxConcurrent: 3,
      defaultQuality: '1080',
      defaultContainer: 'mkv',
      defaultAudioFormat: 'flac',
    })

    expect(sanitizeSettings(null, defaults)).toEqual(defaults)
    expect(sanitizeSettings('texto', defaults)).toEqual(defaults)
  })

  it('persiste atualizações e recarrega do disco', () => {
    const file = path.join(tmpDir, 'settings.json')
    const store = new SettingsStore(file, defaults, logger)
    expect(store.get()).toEqual(defaults)

    const updated = store.update({ maxConcurrent: 4, defaultAudioFormat: 'opus', defaultQuality: '720' })
    expect(updated).toMatchObject({ maxConcurrent: 4, defaultAudioFormat: 'opus', defaultQuality: '720' })
    expect(updated.downloadDir).toBe(defaults.downloadDir)

    const reloaded = new SettingsStore(file, defaults, logger)
    expect(reloaded.get()).toEqual(updated)

    // Valores fora dos limites são sanitizados mesmo em update()
    reloaded.update({ maxConcurrent: 99, defaultContainer: 'mkv' })
    expect(reloaded.get().maxConcurrent).toBe(4)
    expect(reloaded.get().defaultContainer).toBe('mkv')

    // get() devolve cópia
    const copy = reloaded.get()
    copy.maxConcurrent = 1
    expect(reloaded.get().maxConcurrent).toBe(4)
  })

  it('recupera de arquivo corrompido usando padrões', () => {
    const file = path.join(tmpDir, 'settings.json')
    fs.writeFileSync(file, '{{{')
    const store = new SettingsStore(file, defaults, logger)
    expect(store.get()).toEqual(defaults)
  })
})

describe('historyStore', () => {
  function entry(id: string, overrides: Partial<HistoryEntry> = {}): HistoryEntry {
    return {
      id,
      url: `https://www.youtube.com/watch?v=${id}`,
      title: `Vídeo ${id}`,
      provider: { id: 'youtube', name: 'YouTube', color: '#ff5d5d' },
      mode: 'video',
      formatSummary: '1080p · MP4 · H.264 + AAC',
      qualityLabel: 'Melhor (1080p)',
      destination: path.join(tmpDir, 'destino'),
      status: 'completed',
      createdAt: '2026-01-01T00:00:00.000Z',
      finishedAt: '2026-01-01T00:01:00.000Z',
      ...overrides,
    }
  }

  it('insere mais recente primeiro, atualiza por id e persiste', () => {
    const file = path.join(tmpDir, 'history.json')
    const store = new HistoryStore(file, logger)
    expect(store.list()).toEqual([])

    store.upsert(entry('a'))
    store.upsert(entry('b'))
    expect(store.list().map((e) => e.id)).toEqual(['b', 'a'])

    store.upsert(entry('a', { title: 'Vídeo A atualizado' }))
    expect(store.list().map((e) => e.id)).toEqual(['a', 'b'])
    expect(store.find('a')?.title).toBe('Vídeo A atualizado')

    const reloaded = new HistoryStore(file, logger)
    expect(reloaded.list().map((e) => e.id)).toEqual(['a', 'b'])
  })

  it('remove e limpa entradas', () => {
    const file = path.join(tmpDir, 'history.json')
    const store = new HistoryStore(file, logger)
    store.upsert(entry('a'))
    store.upsert(entry('b'))
    store.upsert(entry('c'))

    expect(store.remove('b').map((e) => e.id)).toEqual(['c', 'a'])
    expect(store.remove('inexistente').map((e) => e.id)).toEqual(['c', 'a'])
    expect(store.clear()).toEqual([])
    expect(new HistoryStore(file, logger).list()).toEqual([])
  })

  it('limita a 200 entradas mais recentes', () => {
    const store = new HistoryStore(path.join(tmpDir, 'history.json'), logger)
    for (let i = 0; i < 205; i += 1) store.upsert(entry(`id-${i}`))
    const list = store.list()
    expect(list).toHaveLength(200)
    expect(list[0].id).toBe('id-204')
    expect(list[199].id).toBe('id-5')
  })

  it('descarta entradas inválidas ao carregar e ignora arquivo que não é lista', () => {
    const file = path.join(tmpDir, 'history.json')
    fs.writeFileSync(
      file,
      JSON.stringify([
        entry('valido'),
        { id: 'sem-campos' },
        entry('status-invalido', { status: 'downloading' as HistoryEntry['status'] }),
        entry('cancelado', { status: 'cancelled' }),
      ]),
    )
    const store = new HistoryStore(file, logger)
    expect(store.list().map((e) => e.id)).toEqual(['valido', 'cancelado'])

    const otherFile = path.join(tmpDir, 'history2.json')
    fs.writeFileSync(otherFile, JSON.stringify({ nao: 'lista' }))
    const other = new HistoryStore(otherFile, logger)
    expect(other.list()).toEqual([])
    expect(fs.readdirSync(tmpDir).some((name) => name.startsWith('history2.json.corrupt-'))).toBe(true)
  })

  it('list() devolve cópias rasas', () => {
    const store = new HistoryStore(path.join(tmpDir, 'history.json'), logger)
    store.upsert(entry('a'))
    const list = store.list()
    list[0].title = 'Alterado externamente'
    expect(store.list()[0].title).toBe('Vídeo a')
  })
})
