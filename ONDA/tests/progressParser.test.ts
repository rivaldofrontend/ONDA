import { describe, expect, it } from 'vitest'
import {
  FILE_PREFIX,
  PROGRESS_PREFIX,
  ProgressAggregator,
  parseYtDlpLine,
} from '../src/main/core/progressParser'

describe('parseYtDlpLine', () => {
  it('interpreta linhas de progresso JSON com prefixo', () => {
    const line = `[download] ${PROGRESS_PREFIX}${JSON.stringify({
      status: 'downloading',
      downloaded_bytes: 1024,
      total_bytes: 4096,
      speed: 512,
      eta: 6,
    })}`
    const parsed = parseYtDlpLine(line)
    expect(parsed).toEqual({
      kind: 'progress',
      data: { status: 'downloading', downloaded_bytes: 1024, total_bytes: 4096, speed: 512, eta: 6 },
    })
  })

  it('ignora JSON malformado de progresso', () => {
    expect(parseYtDlpLine(`${PROGRESS_PREFIX}{incompleto`)).toBeNull()
    expect(parseYtDlpLine(`${PROGRESS_PREFIX}null`)).toBeNull()
  })

  it('interpreta o caminho final do arquivo', () => {
    expect(parseYtDlpLine(`${FILE_PREFIX}C:\\Users\\ana\\Videos\\Onda\\Video [abc].mp4`)).toEqual({
      kind: 'file',
      path: 'C:\\Users\\ana\\Videos\\Onda\\Video [abc].mp4',
    })
    expect(parseYtDlpLine(`${FILE_PREFIX}   `)).toBeNull()
  })

  it('identifica estágios de pós-processamento', () => {
    expect(parseYtDlpLine('[Merger] Merging formats into "video.mp4"')).toMatchObject({
      kind: 'stage',
      stage: 'merging',
    })
    expect(parseYtDlpLine('[ExtractAudio] Destination: faixa.mp3')).toMatchObject({
      kind: 'stage',
      stage: 'converting',
    })
    expect(parseYtDlpLine('[VideoRemuxer] Remuxing video')).toMatchObject({ kind: 'stage', stage: 'converting' })
    expect(parseYtDlpLine('[VideoConvertor] Converting video')).toMatchObject({ kind: 'stage', stage: 'converting' })
    expect(parseYtDlpLine('[EmbedSubtitle] Embedding subtitles')).toMatchObject({ kind: 'stage', stage: 'embedding' })
    expect(parseYtDlpLine('[SubtitlesConvertor] Converting subtitles')).toMatchObject({
      kind: 'stage',
      stage: 'embedding',
    })
    expect(parseYtDlpLine('[Metadata] Adding metadata')).toMatchObject({ kind: 'stage', stage: 'finalizing' })
    expect(parseYtDlpLine('[FixupM3u8] Fixing')).toMatchObject({ kind: 'stage', stage: 'finalizing' })
  })

  it('ignora linhas irrelevantes e linhas vazias', () => {
    expect(parseYtDlpLine('')).toBeNull()
    expect(parseYtDlpLine('[youtube] Extraindo URL do player')).toBeNull()
    expect(parseYtDlpLine('WARNING: No supported JavaScript runtime could be found')).toBeNull()
  })

  it('tolera CRLF no final da linha', () => {
    const parsed = parseYtDlpLine(`${PROGRESS_PREFIX}${JSON.stringify({ status: 'downloading' })}\r`)
    expect(parsed).toMatchObject({ kind: 'progress' })
  })
})

describe('ProgressAggregator', () => {
  it('agrega dois arquivos (vídeo + áudio) em um único percentual', () => {
    const aggregator = new ProgressAggregator(3000)

    const first = aggregator.update({
      status: 'downloading',
      tmpfilename: 'video.f137.mp4.part',
      downloaded_bytes: 1000,
      total_bytes: 2000,
      speed: 100,
    })
    expect(first.downloadedBytes).toBe(1000)
    expect(first.totalBytes).toBe(3000)
    expect(first.percent).toBeCloseTo(33.333, 2)
    expect(first.speedBps).toBe(100)
    expect(first.etaSeconds).toBe(20)
    expect(first.tmpPath).toBe('video.f137.mp4.part')

    const second = aggregator.update({
      status: 'downloading',
      tmpfilename: 'audio.f140.m4a.part',
      downloaded_bytes: 500,
      total_bytes: 1000,
      speed: 50,
      fragment_index: 2,
      fragment_count: 5,
    })
    expect(second.downloadedBytes).toBe(1500)
    expect(second.totalBytes).toBe(3000)
    expect(second.percent).toBeCloseTo(50, 5)
    expect(second.etaSeconds).toBe(30)
    expect(second.fragmentIndex).toBe(2)
    expect(second.fragmentCount).toBe(5)
  })

  it('marca o arquivo como completo quando status = finished', () => {
    const aggregator = new ProgressAggregator(3000)
    aggregator.update({ status: 'downloading', tmpfilename: 'a', downloaded_bytes: 1000, total_bytes: 2000, speed: 100 })
    aggregator.update({ status: 'downloading', tmpfilename: 'b', downloaded_bytes: 500, total_bytes: 1000, speed: 50 })

    const doneA = aggregator.update({ status: 'finished', tmpfilename: 'a', downloaded_bytes: 2000, total_bytes: 2000 })
    expect(doneA.downloadedBytes).toBe(2500)
    expect(doneA.percent).toBeCloseTo(83.333, 2)
    expect(doneA.speedBps).toBe(0)
    expect(doneA.etaSeconds).toBeUndefined()

    const doneB = aggregator.update({ status: 'finished', tmpfilename: 'b', downloaded_bytes: 800 })
    expect(doneB.downloadedBytes).toBe(3000)
    expect(doneB.percent).toBe(100)
  })

  it('usa estimativa e nunca ultrapassa 100%', () => {
    const aggregator = new ProgressAggregator(1000)
    const update = aggregator.update({
      status: 'downloading',
      filename: 'video.mp4',
      downloaded_bytes: 5000,
      total_bytes_estimate: 4000,
      speed: 0,
    })
    expect(update.totalBytes).toBe(5000)
    expect(update.percent).toBe(100)
    expect(update.etaSeconds).toBeUndefined()
  })

  it('usa total_bytes_estimate quando total_bytes está ausente', () => {
    const aggregator = new ProgressAggregator()
    const update = aggregator.update({
      status: 'downloading',
      tmpfilename: 'x',
      downloaded_bytes: 250,
      total_bytes_estimate: 1000,
      speed: 125,
    })
    expect(update.totalBytes).toBe(1000)
    expect(update.percent).toBe(25)
    expect(update.etaSeconds).toBe(6)
  })

  it('gera chave por ctx_id quando não há nomes de arquivo', () => {
    const aggregator = new ProgressAggregator()
    aggregator.update({ status: 'downloading', ctx_id: '1', downloaded_bytes: 100, total_bytes: 100, speed: 10 })
    const second = aggregator.update({
      status: 'downloading',
      ctx_id: '2',
      downloaded_bytes: 300,
      total_bytes: 300,
      speed: 10,
    })
    expect(second.downloadedBytes).toBe(400)
    expect(second.totalBytes).toBe(400)
    expect(second.percent).toBe(100)
  })

  it('ignora valores inválidos sem lançar exceção', () => {
    const aggregator = new ProgressAggregator(Number.NaN)
    const update = aggregator.update({
      status: 'downloading',
      tmpfilename: 'x',
      downloaded_bytes: Number.NaN,
      total_bytes: -5,
      speed: -10,
    })
    expect(update.downloadedBytes).toBe(0)
    expect(update.totalBytes).toBe(0)
    expect(update.percent).toBe(0)
    expect(update.speedBps).toBe(0)
    expect(update.etaSeconds).toBeUndefined()
  })
})
