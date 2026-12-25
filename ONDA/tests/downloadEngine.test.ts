import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DownloadEngine, type EnqueueJobInput } from '../src/main/core/downloadEngine'
import { AppErrorException, appError } from '../src/main/core/errors'
import { createNullLogger } from '../src/main/core/logger'
import type {
  AdapterDownloadHooks,
  AdapterDownloadResult,
  DownloadAdapter,
  InspectCallOptions,
} from '../src/main/core/ytDlpAdapter'
import type { AdapterDownloadTask, AdapterRuntime } from '../src/main/core/ytDlpArgs'
import type { DownloadJob, DownloadPlan } from '../src/shared/types'
import type { RawYtDlpInfo } from '../src/main/core/formatMapper'

interface PendingDownload {
  task: AdapterDownloadTask
  runtime: AdapterRuntime
  hooks: AdapterDownloadHooks
  resolve: (result: AdapterDownloadResult) => void
  reject: (error: unknown) => void
  settled: boolean
}

class FakeAdapter implements DownloadAdapter {
  readonly pending: PendingDownload[] = []

  async inspect(_url: string, _runtime: unknown, _options?: InspectCallOptions): Promise<RawYtDlpInfo> {
    throw new Error('inspect não é usado nestes testes')
  }

  download(task: AdapterDownloadTask, runtime: AdapterRuntime, hooks: AdapterDownloadHooks): Promise<AdapterDownloadResult> {
    return new Promise<AdapterDownloadResult>((resolve, reject) => {
      const entry: PendingDownload = {
        task,
        runtime,
        hooks,
        settled: false,
        resolve: (result) => {
          if (entry.settled) return
          entry.settled = true
          resolve(result)
        },
        reject: (error) => {
          if (entry.settled) return
          entry.settled = true
          reject(error)
        },
      }
      this.pending.push(entry)
      hooks.signal.addEventListener(
        'abort',
        () => {
          entry.reject(new AppErrorException(appError('CANCELLED', 'Download cancelado', 'O download foi cancelado.')))
        },
        { once: true },
      )
    })
  }

  last(): PendingDownload {
    const entry = this.pending[this.pending.length - 1]
    if (!entry) throw new Error('Nenhum download pendente')
    return entry
  }

  running(): PendingDownload[] {
    return this.pending.filter((entry) => !entry.settled)
  }
}

const flush = async (ms = 0): Promise<void> => {
  await new Promise<void>((resolve) => setTimeout(resolve, ms))
}

const videoPlan: DownloadPlan = {
  mode: 'video',
  selector: '137+140',
  needsMerge: true,
  mergeContainer: 'mp4',
  components: [],
  formatSummary: '1080p · MP4 · H.264 + AAC',
  qualityLabel: 'Melhor (1080p)',
}

const runtime: AdapterRuntime = { ytDlpPath: 'C:\\bin\\yt-dlp.exe', ffmpegPath: 'C:\\bin\\ffmpeg.exe', cookiesFile: null }

function makeInput(overrides: Partial<EnqueueJobInput> = {}): EnqueueJobInput {
  return {
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: 'Vídeo de teste',
    provider: { id: 'youtube', name: 'YouTube', color: '#ff5d5d' },
    mode: 'video',
    formatSummary: videoPlan.formatSummary,
    qualityLabel: videoPlan.qualityLabel,
    destination: path.join(os.tmpdir(), 'onda-testes-destino'),
    filenameTemplate: '%(title)s [%(id)s].%(ext)s',
    plan: videoPlan,
    runtime,
    uploader: 'Canal de teste',
    ...overrides,
  }
}

describe('DownloadEngine', () => {
  let engine: DownloadEngine
  let adapter: FakeAdapter
  let tmpDir: string
  let updated: DownloadJob[]
  let removed: string[]
  let terminal: DownloadJob[]

  const createEngine = (concurrency = 2, progressIntervalMs = 1000): DownloadEngine =>
    new DownloadEngine({
      adapter,
      concurrency,
      logger: createNullLogger(),
      progressIntervalMs,
      createId: (() => {
        let n = 0
        return () => `job-${++n}`
      })(),
      now: () => new Date('2026-01-02T03:04:05.000Z'),
      onJobUpdated: (job) => updated.push(job),
      onJobRemoved: (id) => removed.push(id),
      onTerminal: (job) => terminal.push(job),
    })

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onda-engine-'))
    adapter = new FakeAdapter()
    updated = []
    removed = []
    terminal = []
    engine = createEngine()
  })

  afterEach(() => {
    engine.dispose()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('enfileira e inicia imediatamente respeitando a concorrência', () => {
    const a = engine.enqueue(makeInput({ title: 'A' }))
    const b = engine.enqueue(makeInput({ title: 'B' }))
    const c = engine.enqueue(makeInput({ title: 'C' }))

    expect(a.id).toBe('job-1')
    expect(a.status).toBe('queued')
    expect(a.attempts).toBe(0)
    expect(a.provider).toEqual({ id: 'youtube', name: 'YouTube', color: '#ff5d5d' })

    expect(engine.getActiveCount()).toBe(2)
    expect(adapter.running()).toHaveLength(2)
    expect(engine.getJob(a.id)?.status).toBe('downloading')
    expect(engine.getJob(b.id)?.status).toBe('downloading')
    expect(engine.getJob(c.id)?.status).toBe('queued')
    expect(engine.getJob(b.id)?.attempts).toBe(1)
  })

  it('inicia o próximo job da fila ao concluir um download e emite estado final', async () => {
    const a = engine.enqueue(makeInput({ title: 'A' }))
    engine.enqueue(makeInput({ title: 'B' }))
    const c = engine.enqueue(makeInput({ title: 'C' }))

    const fileA = path.join(tmpDir, 'A.mp4')
    fs.writeFileSync(fileA, 'conteúdo')
    adapter.pending[0].resolve({ filePath: fileA, fileSize: 2048 })
    await flush()

    const jobA = engine.getJob(a.id)!
    expect(jobA.status).toBe('completed')
    expect(jobA.filePath).toBe(fileA)
    expect(jobA.fileName).toBe('A.mp4')
    expect(jobA.fileSize).toBe(2048)
    expect(jobA.progress.percent).toBe(100)
    expect(jobA.progress.stage).toBe('done')
    expect(jobA.completedAt).toBe('2026-01-02T03:04:05.000Z')

    expect(terminal).toHaveLength(1)
    expect(terminal[0].id).toBe(a.id)
    expect(terminal[0].status).toBe('completed')

    expect(engine.getJob(c.id)?.status).toBe('downloading')
    expect(adapter.pending.map((p) => p.task.title)).toEqual(['A', 'B', 'C'])
    expect(engine.getActiveCount()).toBe(2)
  })

  it('propaga o plano, destino e runtime ao adapter', () => {
    engine.enqueue(makeInput())
    const call = adapter.last()
    expect(call.task.plan).toEqual(videoPlan)
    expect(call.task.destination).toBe(path.join(os.tmpdir(), 'onda-testes-destino'))
    expect(call.task.filenameTemplate).toBe('%(title)s [%(id)s].%(ext)s')
    expect(call.runtime).toEqual(runtime)
  })

  it('faz throttle de progresso e entrega o último evento pendente', async () => {
    engine.dispose()
    engine = createEngine(2, 40)
    const job = engine.enqueue(makeInput())
    updated = []
    const hooks = adapter.last().hooks

    hooks.onProgress({ percent: 10, downloadedBytes: 100, totalBytes: 1000, speedBps: 10, etaSeconds: 90 })
    hooks.onProgress({ percent: 20, downloadedBytes: 200, totalBytes: 1000, speedBps: 20, etaSeconds: 40 })
    // O primeiro evento é entregue imediatamente (não houve evento nos últimos 40 ms).
    expect(engine.getJob(job.id)?.progress.percent).toBe(10)

    hooks.onProgress({ percent: 30, downloadedBytes: 300, totalBytes: 1000, speedBps: 30, etaSeconds: 23 })
    hooks.onProgress({ percent: 45, downloadedBytes: 450, totalBytes: 1000, speedBps: 45, etaSeconds: 12 })
    expect(engine.getJob(job.id)?.progress.percent).toBe(10)

    await flush(70)
    const progress = engine.getJob(job.id)!.progress
    expect(progress.percent).toBe(45)
    expect(progress.downloadedBytes).toBe(450)
    expect(progress.speedBps).toBe(45)
    expect(progress.etaSeconds).toBe(12)
  })

  it('limita percentual a 100 e ignora progresso após pedido de pausa', async () => {
    engine.dispose()
    engine = createEngine(2, 0)
    const job = engine.enqueue(makeInput())
    const hooks = adapter.last().hooks
    hooks.onProgress({ percent: 150, downloadedBytes: 10, totalBytes: 10, speedBps: 0 })
    expect(engine.getJob(job.id)?.progress.percent).toBe(100)

    engine.pause(job.id)
    hooks.onProgress({ percent: 55, downloadedBytes: 5, totalBytes: 10, speedBps: 1 })
    await flush(10)
    expect(engine.getJob(job.id)?.status).toBe('paused')
    expect(engine.getJob(job.id)?.progress.percent).toBe(100)
  })

  it('entra em pós-processamento ao receber estágio e emite atualizações', () => {
    const job = engine.enqueue(makeInput())
    const hooks = adapter.last().hooks
    hooks.onStage('merging', 'Mesclando vídeo e áudio…')

    const processing = engine.getJob(job.id)!
    expect(processing.status).toBe('processing')
    expect(processing.progress.stage).toBe('merging')
    expect(processing.progress.percent).toBe(100)
    expect(processing.progress.speedBps).toBe(0)
    expect(engine.getActiveCount()).toBe(1)

    hooks.onStage('embedding', 'Incorporando legendas…')
    expect(engine.getJob(job.id)?.progress.stage).toBe('embedding')
  })

  it('marca como failed, preserva o erro e permite retry', async () => {
    const job = engine.enqueue(makeInput())
    const first = adapter.last()
    first.reject(new AppErrorException(appError('NETWORK_ERROR', 'Falha de conexão', 'Sem rede')))

    // O retry pode ser chamado antes do processamento assíncrono do catch.
    await flush()
    const failed = engine.getJob(job.id)!
    expect(failed.status).toBe('failed')
    expect(failed.error?.code).toBe('NETWORK_ERROR')
    expect(failed.progress.speedBps).toBe(0)
    expect(terminal.map((j) => j.status)).toEqual(['failed'])

    // Com vaga livre, o retry já coloca o job em execução (pump síncrono).
    const retried = engine.retry(job.id)!
    expect(retried.error).toBeUndefined()
    expect(retried.completedAt).toBeUndefined()
    expect(retried.attempts).toBe(2)
    await flush()
    const running = engine.getJob(job.id)!
    expect(running.status).toBe('downloading')
    expect(running.attempts).toBe(2)
    expect(running.error).toBeUndefined()
    expect(adapter.pending).toHaveLength(2)

    const file = path.join(tmpDir, 'ok.mp4')
    fs.writeFileSync(file, 'ok')
    adapter.last().resolve({ filePath: file })
    await flush()
    expect(engine.getJob(job.id)?.status).toBe('completed')
    expect(engine.getJob(job.id)?.fileSize).toBe(2)
    expect(terminal.map((j) => j.status)).toEqual(['failed', 'completed'])
  })

  it('converte erros não tratados em INTERNAL_ERROR', async () => {
    const job = engine.enqueue(makeInput())
    adapter.last().reject(new Error('falha inesperada'))
    await flush()
    const failed = engine.getJob(job.id)!
    expect(failed.status).toBe('failed')
    expect(failed.error?.code).toBe('INTERNAL_ERROR')
    expect(failed.error?.detail).toBe('falha inesperada')
  })

  it('pausa um download ativo preservando arquivos parciais e retoma com --continue (novo processo)', async () => {
    engine.dispose()
    engine = createEngine(1, 0)
    const job = engine.enqueue(makeInput())
    const hooks = adapter.last().hooks
    const partFile = path.join(tmpDir, 'video.f137.mp4.part')
    fs.writeFileSync(partFile, 'parcial')
    hooks.onPartialFile(partFile)
    hooks.onProgress({ percent: 42, downloadedBytes: 420, totalBytes: 1000, speedBps: 100, etaSeconds: 6 })

    const paused = engine.pause(job.id)!
    expect(paused.status).toBe('paused')
    expect(paused.progress.speedBps).toBe(0)
    expect(paused.progress.etaSeconds).toBeUndefined()
    expect(paused.progress.percent).toBe(42)

    await flush()
    expect(engine.getActiveCount()).toBe(0)
    expect(adapter.running()).toHaveLength(0)
    expect(fs.existsSync(partFile)).toBe(true)
    expect(engine.getJob(job.id)?.status).toBe('paused')

    const resumed = engine.resume(job.id)!
    expect(resumed.status).toBe('downloading')
    expect(resumed.attempts).toBe(2)
    expect(adapter.pending).toHaveLength(2)
    await flush()
    expect(engine.getJob(job.id)?.status).toBe('downloading')

    const file = path.join(tmpDir, 'final.mp4')
    fs.writeFileSync(file, 'final')
    adapter.last().resolve({ filePath: file, fileSize: 5 })
    await flush()
    expect(engine.getJob(job.id)?.status).toBe('completed')
    expect(engine.getJob(job.id)?.progress.percent).toBe(100)
  })

  it('pausa e retoma job na fila (queued) sem iniciar processo', async () => {
    engine.dispose()
    engine = createEngine(1, 0)
    const first = engine.enqueue(makeInput({ title: 'Primeiro' }))
    const second = engine.enqueue(makeInput({ title: 'Segundo' }))

    const paused = engine.pause(second.id)!
    expect(paused.status).toBe('paused')
    expect(adapter.pending).toHaveLength(1)

    adapter.pending[0].resolve({ filePath: path.join(tmpDir, 'a.mp4') })
    await flush()
    expect(engine.getJob(first.id)?.status).toBe('completed')
    expect(engine.getJob(second.id)?.status).toBe('paused')
    expect(adapter.pending).toHaveLength(1)
    expect(engine.getActiveCount()).toBe(0)

    engine.resume(second.id)
    await flush()
    expect(engine.getJob(second.id)?.status).toBe('downloading')
    expect(adapter.pending).toHaveLength(2)
  })

  it('cancelar job ativo remove arquivos parciais rastreados e registra estado terminal', async () => {
    const job = engine.enqueue(makeInput())
    const hooks = adapter.last().hooks
    const partFile = path.join(tmpDir, 'cancelado.mp4.part')
    const tempFile = path.join(tmpDir, 'cancelado.mp4')
    fs.writeFileSync(partFile, 'parcial')
    fs.writeFileSync(tempFile, 'parcial')
    hooks.onPartialFile(partFile)
    hooks.onPartialFile(tempFile)

    const cancelled = engine.cancel(job.id)!
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.completedAt).toBe('2026-01-02T03:04:05.000Z')
    expect(terminal.map((j) => j.status)).toEqual(['cancelled'])

    await flush()
    expect(fs.existsSync(partFile)).toBe(false)
    expect(fs.existsSync(tempFile)).toBe(false)
    expect(engine.getActiveCount()).toBe(0)
    expect(engine.getJob(job.id)?.status).toBe('cancelled')

    // Cancelar novamente é idempotente e não emite novo terminal.
    engine.cancel(job.id)
    expect(terminal).toHaveLength(1)

    const removedIds = engine.clearFinished()
    expect(removedIds).toEqual([job.id])
    expect(engine.getJob(job.id)).toBeNull()
    expect(removed).toEqual([job.id])
  })

  it('cancelar job na fila impede que ele seja iniciado', async () => {
    engine.dispose()
    engine = createEngine(1, 0)
    engine.enqueue(makeInput({ title: 'A' }))
    const second = engine.enqueue(makeInput({ title: 'B' }))

    const cancelled = engine.cancel(second.id)!
    expect(cancelled.status).toBe('cancelled')
    adapter.pending[0].resolve({ filePath: path.join(tmpDir, 'a.mp4') })
    await flush()

    expect(adapter.pending).toHaveLength(1)
    expect(engine.getJob(second.id)?.status).toBe('cancelled')
    expect(terminal.map((j) => `${j.id}:${j.status}`)).toEqual([`${second.id}:cancelled`, 'job-1:completed'])
  })

  it('retry de job cancelado reinicia limpo', async () => {
    const job = engine.enqueue(makeInput())
    adapter.last().hooks.onPartialFile(path.join(tmpDir, 'x.part'))
    engine.cancel(job.id)
    await flush()

    const retried = engine.retry(job.id)!
    expect(retried.completedAt).toBeUndefined()
    expect(retried.progress.percent).toBe(0)
    expect(retried.attempts).toBe(2)
    expect(adapter.pending).toHaveLength(2)
    await flush()
    expect(engine.getJob(job.id)?.status).toBe('downloading')
    expect(engine.getJob(job.id)?.attempts).toBe(2)
  })

  it('remove job finalizado/pausado e recusa remover download ativo', async () => {
    const job = engine.enqueue(makeInput())
    expect(() => engine.remove(job.id)).toThrowError(AppErrorException)
    try {
      engine.remove(job.id)
    } catch (error) {
      expect((error as AppErrorException).appError.code).toBe('INVALID_INPUT')
    }

    adapter.last().resolve({ filePath: path.join(tmpDir, 'z.mp4') })
    await flush()
    expect(engine.remove(job.id)).toBe(true)
    expect(engine.getJob(job.id)).toBeNull()
    expect(removed).toEqual([job.id])
    expect(engine.remove('inexistente')).toBe(false)
  })

  it('remove job pausado e descarta parciais ao encerrar processo remanescente', async () => {
    const job = engine.enqueue(makeInput())
    const part = path.join(tmpDir, 'pausado.part')
    fs.writeFileSync(part, 'x')
    adapter.last().hooks.onPartialFile(part)

    engine.pause(job.id)
    // Remoção imediata, antes de o processo falso terminar.
    expect(engine.remove(job.id)).toBe(true)
    await flush()
    expect(fs.existsSync(part)).toBe(false)
    expect(engine.getJob(job.id)).toBeNull()
    expect(removed).toEqual([job.id])
  })

  it('clearFinished ignora jobs ativos e não finalizados', async () => {
    engine.dispose()
    engine = createEngine(1, 0)
    const a = engine.enqueue(makeInput({ title: 'A' }))
    const b = engine.enqueue(makeInput({ title: 'B' }))
    engine.pause(b.id)

    expect(engine.clearFinished()).toEqual([])
    adapter.pending[0].resolve({ filePath: path.join(tmpDir, 'a.mp4') })
    await flush()
    expect(engine.clearFinished()).toEqual([a.id])
    expect(engine.getJob(b.id)?.status).toBe('paused')
  })

  it('setConcurrency abre vagas e limita valores extremos', async () => {
    engine.dispose()
    engine = createEngine(1, 0)
    engine.enqueue(makeInput({ title: 'A' }))
    engine.enqueue(makeInput({ title: 'B' }))
    engine.enqueue(makeInput({ title: 'C' }))
    expect(adapter.pending).toHaveLength(1)

    engine.setConcurrency(2)
    expect(engine.getConcurrency()).toBe(2)
    expect(adapter.pending).toHaveLength(2)

    engine.setConcurrency(0)
    expect(engine.getConcurrency()).toBe(1)
    engine.setConcurrency(999)
    expect(engine.getConcurrency()).toBe(10)
    engine.setConcurrency(Number.NaN)
    expect(engine.getConcurrency()).toBe(1)
  })

  it('pause fora de estados ativos e resume de job não pausado são no-op', () => {
    const job = engine.enqueue(makeInput())
    expect(engine.resume(job.id)?.status).toBe('downloading')
    expect(engine.pause('inexistente')).toBeNull()
    expect(engine.resume('inexistente')).toBeNull()
    expect(engine.cancel('inexistente')).toBeNull()
    expect(engine.retry('inexistente')).toBeNull()
  })

  it('dispose cancela processos ativos, não inicia pendentes e rejeita novos jobs', async () => {
    engine.dispose()
    engine = createEngine(1, 0)
    const a = engine.enqueue(makeInput({ title: 'A' }))
    const b = engine.enqueue(makeInput({ title: 'B' }))

    engine.dispose()
    await flush()
    expect(adapter.running()).toHaveLength(0)
    expect(engine.getJob(a.id)?.status).toBe('downloading') // não vira failed/cancelled no encerramento
    expect(engine.getJob(b.id)?.status).toBe('queued')
    expect(terminal).toHaveLength(0)

    expect(() => engine.enqueue(makeInput())).toThrowError(AppErrorException)
  })

  it('exceções em callbacks não quebram o motor', async () => {
    engine.dispose()
    engine = new DownloadEngine({
      adapter,
      concurrency: 1,
      logger: createNullLogger(),
      onJobUpdated: () => {
        throw new Error('callback quebrado')
      },
      onTerminal: () => {
        throw new Error('callback quebrado')
      },
    })
    const job = engine.enqueue(makeInput())
    adapter.last().resolve({ filePath: path.join(tmpDir, 'a.mp4') })
    await flush()
    expect(engine.getJob(job.id)?.status).toBe('completed')
  })

  it('retorna cópias defensivas (snapshot) do job', () => {
    const snapshot = engine.enqueue(makeInput())
    snapshot.status = 'failed'
    snapshot.provider.name = 'Alterado'
    snapshot.progress.percent = 99
    const current = engine.getJob(snapshot.id)!
    expect(current.status).not.toBe('failed')
    expect(current.provider.name).toBe('YouTube')
    expect(current.progress.percent).toBe(0)
  })

  it('não dispara callbacks de jobs removidos durante o download', async () => {
    const spy = vi.fn()
    engine.dispose()
    engine = new DownloadEngine({
      adapter,
      concurrency: 1,
      logger: createNullLogger(),
      onJobUpdated: spy,
    })
    const job = engine.enqueue(makeInput())
    spy.mockClear()
    adapter.last().hooks.onProgress({ percent: 5, downloadedBytes: 1, totalBytes: 20, speedBps: 1 })
    engine.pause(job.id)
    adapter.last().hooks.onStage('merging', 'x')
    await flush(10)
    expect(spy).toHaveBeenCalled()
    // Após a pausa, nenhum evento de progresso/estágio deve ser emitido.
    const countAfterPause = spy.mock.calls.length
    adapter.last().hooks.onProgress({ percent: 60, downloadedBytes: 12, totalBytes: 20, speedBps: 1 })
    adapter.last().hooks.onStage('merging', 'x')
    await flush(10)
    expect(spy.mock.calls.length).toBe(countAfterPause)
  })
})
