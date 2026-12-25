#!/usr/bin/env node
/**
 * Smoke test E2E do Onda usando o build de produção (`out/`) e o Electron real.
 *
 * Uso:
 *   npm run build
 *   npm run e2e            (ou: node scripts/e2e-smoke.mjs)
 *
 * Variáveis de ambiente opcionais:
 *   ONDA_E2E_OUT   pasta de saída (padrão: <tmp>/onda-e2e-<timestamp>)
 *   ONDA_E2E_VIDEO URL do vídeo de teste (padrão: "Me at the zoo", 19 s)
 *   ONDA_E2E_SKIP_INSTALL=1  pula o cenário de instalação automática do yt-dlp
 *
 * Requer rede (YouTube, GitHub) e ffmpeg no PATH ou em ONDA_FFMPEG_PATH/FFMPEG_PATH.
 * O teste nunca usa o perfil real do usuário: tudo roda em pastas temporárias.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const runId = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
const outDir = process.env.ONDA_E2E_OUT || path.join(os.tmpdir(), `onda-e2e-${runId}`)
const shotsDir = path.join(outDir, 'shots')
const videoUrl = process.env.ONDA_E2E_VIDEO || 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
const directUrl = 'https://download.samplelib.com/mp4/sample-30s.mp4'
const electronExe = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron')

fs.mkdirSync(shotsDir, { recursive: true })

const results = []
const failures = []
let stepIndex = 0
let activeApp = null
let consoleLines = []

function log(message) {
  console.log(`[e2e] ${message}`)
}

function check(condition, label, detail = '') {
  if (condition) {
    results.push({ ok: true, label })
    log(`  ok  ${label}${detail ? ` — ${detail}` : ''}`)
  } else {
    results.push({ ok: false, label })
    failures.push(label)
    log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

async function step(name, fn) {
  stepIndex += 1
  const title = `${String(stepIndex).padStart(2, '0')} ${name}`
  log(`\n== ${title}`)
  try {
    return await fn()
  } catch (error) {
    failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
    log(`ERRO em "${name}": ${error instanceof Error ? error.stack || error.message : String(error)}`)
    try {
      const page = activeApp?.windows?.()[0]
      if (page) await page.screenshot({ path: path.join(shotsDir, `erro-${String(stepIndex).padStart(2, '0')}.png`) }).catch(() => {})
    } catch {
      /* ignore */
    }
    return undefined
  }
}

async function launchApp({ appDir, userData, downloadsRoot, extraEnv = {}, label = 'app' }) {
  const env = { ...process.env, ...extraEnv }
  delete env.ELECTRON_RUN_AS_NODE
  env.ONDA_USER_DATA = userData
  env.ONDA_DOWNLOAD_ROOT = downloadsRoot
  env.ONDA_LOG_CONSOLE = '0'
  if (!('ONDA_YTDLP_PATH' in extraEnv)) delete env.ONDA_YTDLP_PATH
  if (!('YTDLP_PATH' in extraEnv)) delete env.YTDLP_PATH

  consoleLines = []
  const app = await electron.launch({
    executablePath: electronExe,
    args: ['.'],
    cwd: appDir,
    env,
    timeout: 45_000,
  })
  activeApp = app
  const page = await app.firstWindow({ timeout: 45_000 })
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleLines.push(`[${label}] console.error: ${msg.text()}`)
  })
  page.on('pageerror', (error) => consoleLines.push(`[${label}] pageerror: ${error.message}`))
  await page.waitForSelector('.topbar', { timeout: 45_000 })
  return { app, page }
}

async function closeApp(app) {
  if (!app) return
  try {
    await app.close()
  } catch {
    /* ignore */
  }
  if (activeApp === app) activeApp = null
}

async function shot(page, name) {
  const file = path.join(shotsDir, `${name}.png`)
  await page.screenshot({ path: file })
  log(`  📸 ${file}`)
  return file
}

async function bootstrap(page) {
  const result = await page.evaluate(() => window.onda.bootstrap())
  if (!result.ok) throw new Error(`bootstrap falhou: ${JSON.stringify(result.error)}`)
  return result.data
}

async function waitForQueue(page, predicate, timeoutMs = 180_000, label = 'fila') {
  const start = Date.now()
  let last = null
  while (Date.now() - start < timeoutMs) {
    const data = await bootstrap(page)
    last = data.queue
    if (predicate(last)) return last
    await page.waitForTimeout(350)
  }
  throw new Error(`timeout aguardando ${label}. Estado: ${JSON.stringify((last ?? []).map((j) => ({ id: j.id, status: j.status, percent: j.progress?.percent, error: j.error?.code })))}`)
}

async function inspectViaUi(page, url, { timeout = 90_000, expectError = false } = {}) {
  await page.fill('.url-input', url)
  await page.click('.url-submit')
  if (expectError) {
    await page.waitForSelector('.error-card', { timeout })
    return (await page.locator('.error-card').innerText()).trim()
  }
  await page.waitForSelector('.preview-card:not(.skeleton-card)', { timeout })
  await page.waitForSelector('.format-panel:not(.skeleton-panel)', { timeout })
  return (await page.locator('.preview-card').innerText()).trim()
}

async function main() {
  const userData = path.join(outDir, 'userdata')
  const downloadsRoot = path.join(outDir, 'downloads')
  const destDir = path.join(downloadsRoot, 'Onda')
  fs.rmSync(userData, { recursive: true, force: true })
  fs.rmSync(downloadsRoot, { recursive: true, force: true })

  log(`saída: ${outDir}`)
  log(`vídeo de teste: ${videoUrl}`)

  let main_app = null

  try {
    // ---------------------------------------------------------------------
    await step('Inicialização e estado vazio', async () => {
      const { app, page } = await launchApp({
        appDir: root,
        userData,
        downloadsRoot,
        // Recursos embarcados são encontrados em resources/bin; yt-dlp também é detectado via env.
        extraEnv: { ONDA_YTDLP_PATH: path.join(root, 'resources', 'bin', 'yt-dlp.exe') },
      })
      main_app = app
      await page.waitForSelector('.empty-state', { timeout: 20_000 })
      const data = await bootstrap(page)
      check(data.dependencies.ytDlp.available, 'yt-dlp detectado na inicialização', `${data.dependencies.ytDlp.version} (${data.dependencies.ytDlp.source})`)
      check(data.dependencies.ffmpeg.available, 'ffmpeg detectado na inicialização', `${data.dependencies.ffmpeg.version ?? '?'} (${data.dependencies.ffmpeg.source})`)
      check((await page.locator('.banner').count()) === 0, 'nenhum banner de dependência ausente')
      check(data.settings.downloadDir === destDir, 'pasta de destino padrão criada', data.settings.downloadDir)
      await shot(page, '01-empty')
    })

    // ---------------------------------------------------------------------
    await step('Inspeção de vídeo do YouTube', async () => {
      const page = main_app.windows()[0]
      const text = await inspectViaUi(page, videoUrl)
      check(text.includes('Me at the zoo') || text.includes('YouTube'), 'prévia carregada com título e provedor', text.split('\n').slice(0, 3).join(' | '))
      const qualityCount = await page.locator('.quality-card').count()
      check(qualityCount >= 1, 'qualidades de vídeo listadas', `${qualityCount} opções`)
      const providerChip = await page.locator('.url-provider').innerText().catch(() => '')
      check(/YouTube/i.test(providerChip), 'chip de provedor exibido na barra de URL', providerChip.trim())
      await shot(page, '02-inspected-video')
    })

    // ---------------------------------------------------------------------
    await step('Alternar para áudio e enfileirar MP3 pela interface', async () => {
      const page = main_app.windows()[0]
      await page.getByRole('tab', { name: 'Áudio' }).click()
      await page.waitForSelector('.audio-format-grid')
      const audioCards = await page.locator('.audio-format-card').count()
      check(audioCards === 5, 'cinco formatos de áudio disponíveis', `${audioCards}`)
      await page.locator('.audio-format-card', { hasText: 'MP3' }).first().click()
      const summary = (await page.locator('.format-summary').innerText()).replace(/\s+/g, ' ')
      check(/MP3/i.test(summary), 'resumo do formato de áudio mostra MP3', summary)
      await shot(page, '03-audio-selection')
      await page.locator('.download-btn').click()
      await page.waitForSelector('.job-card', { timeout: 15_000 })
      const queue = await bootstrap(page)
      const audioJob = queue.queue.find((job) => job.mode === 'audio')
      check(Boolean(audioJob), 'job de áudio criado na fila', audioJob ? `${audioJob.qualityLabel} · ${audioJob.formatSummary}` : '')
      check(queue.history.length === 0, 'histórico ainda vazio enquanto baixa')
    })

    // ---------------------------------------------------------------------
    await step('Enfileirar vídeo em MP4 (melhor qualidade) pela interface', async () => {
      const page = main_app.windows()[0]
      await page.getByRole('tab', { name: 'Vídeo' }).click()
      await page.waitForSelector('.quality-grid')
      const summary = (await page.locator('.format-summary').innerText()).replace(/\s+/g, ' ')
      check(/MP4|MKV/.test(summary), 'resumo do vídeo preenchido', summary)
      await page.locator('.download-btn').click()
      await page.waitForFunction(() => document.querySelectorAll('.job-card').length >= 2, null, { timeout: 15_000 })
      // Captura um instante com downloads em andamento (se ainda houver).
      await page.waitForTimeout(250)
      await shot(page, '04-downloading')
    })

    // ---------------------------------------------------------------------
    await step('Conclusão dos downloads pela interface e arquivos no disco', async () => {
      const page = main_app.windows()[0]
      const queue = await waitForQueue(page, (jobs) => jobs.length >= 2 && jobs.every((job) => ['completed', 'failed'].includes(job.status)), 180_000, 'downloads concluírem')
      for (const job of queue) {
        check(job.status === 'completed', `job ${job.mode} concluído`, `${job.qualityLabel} · ${job.fileName ?? '?'} · ${job.fileSize ?? '?'} bytes${job.error ? ` · ${job.error.code}: ${job.error.message}` : ''}`)
        check(Boolean(job.filePath && fs.existsSync(job.filePath)), `arquivo existe no disco (${job.mode})`, job.filePath ?? '')
        if (job.filePath && fs.existsSync(job.filePath)) {
          check(fs.statSync(job.filePath).size > 0, `arquivo não está vazio (${job.mode})`, `${fs.statSync(job.filePath).size} bytes`)
        }
      }
      const audioJob = queue.find((j) => j.mode === 'audio')
      check(audioJob?.filePath?.toLowerCase().endsWith('.mp3') ?? false, 'áudio salvo como .mp3', audioJob?.filePath ?? '')
      const videoJob = queue.find((j) => j.mode === 'video')
      check(videoJob?.filePath?.toLowerCase().endsWith('.mp4') ?? false, 'vídeo salvo como .mp4', videoJob?.filePath ?? '')
      const parts = fs.readdirSync(destDir).filter((name) => /\.(part|ytdl|temp)$/i.test(name))
      check(parts.length === 0, 'nenhum arquivo temporário restante', parts.join(', '))
      await page.waitForSelector('.job-card.tone-completed', { timeout: 10_000 })
      check((await page.locator('.job-card.tone-completed').count()) >= 2, 'cartões de fila marcados como concluídos')
      const data = await bootstrap(page)
      check(data.history.length >= 2, 'histórico registrou os downloads', `${data.history.length} entradas`)
      await shot(page, '05-downloads-completos')
    })

    // ---------------------------------------------------------------------
    let cancelledJobId = null
    await step('Pausa e retomada de download', async () => {
      const page = main_app.windows()[0]
      const paused = await page.evaluate(async (url) => {
        const inspected = await window.onda.inspect(url)
        if (!inspected.ok) return { error: `inspect: ${inspected.error.code}` }
        const enqueued = await window.onda.enqueue({
          inspectionId: inspected.data.inspectionId,
          selection: { mode: 'video', quality: 'best', container: 'mkv', audioFormat: 'mp3', subtitle: null },
        })
        if (!enqueued.ok) return { error: `enqueue: ${enqueued.error.code}` }
        const result = await window.onda.pause(enqueued.data.id)
        if (!result.ok) return { error: `pause: ${result.error.code}` }
        return { id: enqueued.data.id, status: result.data.status }
      }, videoUrl)
      if (paused.error) throw new Error(paused.error)
      check(['paused', 'completed'].includes(paused.status), 'pause aplicado logo após enfileirar', `status=${paused.status}`)
      await page.waitForSelector('.job-card.tone-paused', { timeout: 10_000 }).catch(() => {})
      const pausedCard = await page.locator('.job-card.tone-paused').count()
      check(pausedCard >= 1, 'cartão na fila aparece como pausado')
      await shot(page, '06-pausado')
      // Retoma pelo botão da interface.
      await page.locator('.job-card.tone-paused').first().getByRole('button', { name: 'Retomar' }).click()
      const queue = await waitForQueue(
        page,
        (jobs) => {
          const job = jobs.find((j) => j.id === paused.id)
          return Boolean(job && ['completed', 'failed'].includes(job.status))
        },
        180_000,
        'job pausado concluir após retomar',
      )
      const job = queue.find((j) => j.id === paused.id)
      check(job?.status === 'completed', 'download retomado concluído', `${job?.attempts} tentativas · ${job?.fileName ?? ''}`)
      const pausedCount = await page.locator('.job-card.tone-paused').count()
      check(pausedCount === 0, 'nenhum cartão pausado restante')
    })

    // ---------------------------------------------------------------------
    await step('Cancelamento descarta parciais e registra no histórico', async () => {
      const page = main_app.windows()[0]
      const cancelled = await page.evaluate(async (url) => {
        const inspected = await window.onda.inspect(url)
        if (!inspected.ok) return { error: `inspect: ${inspected.error.code}` }
        const enqueued = await window.onda.enqueue({
          inspectionId: inspected.data.inspectionId,
          selection: { mode: 'video', quality: 'best', container: 'mp4', audioFormat: 'mp3', subtitle: null },
        })
        if (!enqueued.ok) return { error: `enqueue: ${enqueued.error.code}` }
        const result = await window.onda.cancel(enqueued.data.id)
        if (!result.ok) return { error: `cancel: ${result.error.code}` }
        return { id: enqueued.data.id, status: result.data.status }
      }, videoUrl)
      if (cancelled.error) throw new Error(cancelled.error)
      cancelledJobId = cancelled.id
      check(['cancelled', 'completed'].includes(cancelled.status), 'cancelamento aplicado', `status=${cancelled.status}`)
      await page.waitForTimeout(2500)
      const queue = await bootstrap(page)
      const job = queue.queue.find((j) => j.id === cancelled.id)
      check(Boolean(job), 'job permanece listado como cancelado', job?.status ?? '')
      if (job?.status === 'cancelled') {
        check(queue.history.some((entry) => entry.id === cancelled.id && entry.status === 'cancelled'), 'cancelamento registrado no histórico')
        await page.waitForSelector('.job-card.tone-cancelled', { timeout: 10_000 }).catch(() => {})
        await shot(page, '07-cancelado')
        const parts = fs.readdirSync(destDir).filter((name) => /\.(part|ytdl|temp)$/i.test(name))
        check(parts.length === 0, 'nenhum parcial restante após cancelar', parts.join(', '))
        // Remove o job cancelado usando o botão da interface.
        const card = page.locator('.job-card.tone-cancelled').first()
        if ((await card.count()) > 0) {
          await card.locator('[aria-label="Remover da fila"]').click()
          await page.waitForTimeout(500)
          const after = await bootstrap(page)
          check(!after.queue.some((j) => j.id === cancelled.id), 'job cancelado removido da fila')
        }
      }
    })

    // ---------------------------------------------------------------------
    await step('Link direto MP4: progresso em tempo real, pausa e retomada com parcial preservado', async () => {
      const page = main_app.windows()[0]
      await page.evaluate(() => {
        window.__ondaSamples = []
        if (window.__ondaUnsub) window.__ondaUnsub()
        window.__ondaUnsub = window.onda.onJobUpdated((job) => {
          window.__ondaSamples.push({
            id: job.id,
            status: job.status,
            stage: job.progress.stage,
            percent: job.progress.percent,
            downloaded: job.progress.downloadedBytes,
            total: job.progress.totalBytes,
            speed: job.progress.speedBps,
            eta: job.progress.etaSeconds,
          })
        })
      })
      const previewText = await inspectViaUi(page, directUrl, { timeout: 60_000 })
      check(/sample-30s/i.test(previewText), 'prévia de link direto MP4', previewText.split('\n').slice(0, 3).join(' | '))
      await shot(page, '07a-direto-preview')

      const before = await bootstrap(page)
      const knownIds = new Set(before.queue.map((job) => job.id))
      await page.locator('.download-btn').click()

      // Aguarda o job aparecer e algum progresso real antes de pausar.
      let job = null
      const start = Date.now()
      while (Date.now() - start < 30_000) {
        const data = await bootstrap(page)
        job = data.queue.find((item) => !knownIds.has(item.id)) ?? null
        if (job && (job.progress.downloadedBytes >= 800_000 || ['completed', 'failed', 'paused'].includes(job.status))) break
        await page.waitForTimeout(100)
      }
      check(Boolean(job), 'job do link direto enfileirado', job ? `id=${job.id}` : 'não apareceu')
      if (!job) return

      if (job.status === 'downloading' || job.status === 'queued') {
        const pausedResult = await page.evaluate((id) => window.onda.pause(id), job.id)
        if (pausedResult.ok) job = pausedResult.data
      }
      check(
        job.status === 'paused' || job.status === 'completed',
        'pausa durante o download do link direto',
        `status=${job.status} em ${job.progress.percent.toFixed(1)}%`,
      )

      if (job.status === 'paused') {
        await page.waitForTimeout(600)
        const partFiles = fs.readdirSync(destDir).filter((name) => name.startsWith('sample-30s') && /\.part$/i.test(name))
        const partial = partFiles.length > 0 ? fs.statSync(path.join(destDir, partFiles[0])).size : 0
        check(partial > 0, 'arquivo .part preservado após pausa', `${partFiles[0] ?? '—'} · ${partial} bytes`)
        check(
          job.progress.percent > 0 && job.progress.percent < 100,
          'progresso parcial registrado ao pausar',
          `${job.progress.percent.toFixed(1)}% · ${job.progress.downloadedBytes} de ${job.progress.totalBytes} bytes`,
        )
        await page.waitForSelector('.job-card.tone-paused', { timeout: 10_000 })
        await shot(page, '07b-direto-pausado')
        const pausedJob = (await bootstrap(page)).queue.find((item) => item.id === job.id)
        const resumedFrom = pausedJob?.progress.downloadedBytes ?? 0
        await page.locator('.job-card.tone-paused').first().getByRole('button', { name: 'Retomar' }).click()
        const finalQueue = await waitForQueue(
          page,
          (jobs) => {
            const item = jobs.find((candidate) => candidate.id === job.id)
            return Boolean(item && ['completed', 'failed'].includes(item.status))
          },
          180_000,
          'link direto retomado concluir',
        )
        const finalJob = finalQueue.find((item) => item.id === job.id)
        check(finalJob?.status === 'completed', 'download direto retomado e concluído', `${finalJob?.fileName ?? '?'} · ${finalJob?.fileSize ?? '?'} bytes · ${finalJob?.attempts} tentativas`)
        check((finalJob?.fileSize ?? 0) > 20_000_000, 'arquivo final completo após retomada', `${finalJob?.fileSize ?? 0} bytes (retomado a partir de ${resumedFrom} bytes)`)
        check(Boolean(finalJob?.filePath && fs.existsSync(finalJob.filePath)), 'arquivo do link direto existe no destino', finalJob?.filePath ?? '')
        const leftovers = fs.readdirSync(destDir).filter((name) => name.startsWith('sample-30s') && /\.(part|ytdl|temp)$/i.test(name))
        check(leftovers.length === 0, 'nenhum parcial restante após retomada', leftovers.join(', '))
        await shot(page, '07c-direto-concluido')
      }

      const samples = await page.evaluate(() => window.__ondaSamples ?? [])
      const jobSamples = samples.filter((sample) => sample.id === job.id)
      const downloading = jobSamples.filter((sample) => sample.status === 'downloading')
      const withSpeed = downloading.filter(
        (sample) => sample.speed > 0 && sample.total > 0 && sample.eta !== undefined && sample.percent > 0 && sample.percent < 100,
      )
      log(
        `  amostras de progresso: ${jobSamples.length} (${downloading.length} baixando, ${withSpeed.length} com %, velocidade e ETA); estágios: ${[...new Set(jobSamples.map((sample) => sample.stage))].join(', ')}`,
      )
      check(
        withSpeed.length >= 1,
        'progresso em tempo real inclui %, velocidade e ETA',
        withSpeed[0] ? `${withSpeed[0].percent.toFixed(1)}% · ${Math.round(withSpeed[0].speed / 1024)} KB/s · ETA ${withSpeed[0].eta}s` : 'nenhuma amostra',
      )
    })

    // ---------------------------------------------------------------------
    await step('Erros claros: playlist e vídeo indisponível', async () => {
      const page = main_app.windows()[0]
      const playlistText = await inspectViaUi(page, 'https://www.youtube.com/playlist?list=PL590L5WQmH8fJ54F369BLDSqIwcs-TCfs', { expectError: true, timeout: 15_000 })
      check(/playlist/i.test(playlistText), 'erro de playlist explicado em português', playlistText.split('\n').slice(0, 2).join(' | '))
      await shot(page, '08-erro-playlist')

      const unavailableText = await inspectViaUi(page, 'https://www.youtube.com/watch?v=aaaaaaaaaaa', { expectError: true, timeout: 90_000 })
      log(`  texto do erro: ${unavailableText.replace(/\s+/g, ' ').slice(0, 220)}`)
      check(/indispon|não foi possível|falha|erro|unavailable/i.test(unavailableText), 'erro de vídeo indisponível exibido com título e orientação')
      await shot(page, '09-erro-indisponivel')

      const invalidText = await inspectViaUi(page, 'isto não é um link', { expectError: true, timeout: 10_000 })
      check(/link/i.test(invalidText), 'validação local de link inválido', invalidText.split('\n').slice(0, 2).join(' | '))
    })

    // ---------------------------------------------------------------------
    await step('Configurações: downloads, motor, cookies, sobre', async () => {
      const page = main_app.windows()[0]
      await page.locator('[aria-label="Abrir configurações"]').click()
      await page.waitForSelector('.settings-card')
      await page.waitForSelector('[aria-label="Downloads simultâneos"]')
      await shot(page, '10-settings-downloads')
      await page.locator('[aria-label="Downloads simultâneos"]').getByRole('radio', { name: '3', exact: true }).click()
      await page.selectOption('#onda-default-quality', '720')
      await page.locator('.settings-foot').getByRole('button', { name: /Salvar alterações/ }).click()
      await page.waitForSelector('.settings-card', { state: 'detached', timeout: 15_000 })
      const afterSave = await bootstrap(page)
      check(afterSave.settings.maxConcurrent === 3 && afterSave.settings.defaultQuality === '720', 'configurações salvas e persistidas', JSON.stringify({ maxConcurrent: afterSave.settings.maxConcurrent, defaultQuality: afterSave.settings.defaultQuality }))
      const toastText = await page.locator('.toast-stack').innerText().catch(() => '')
      check(/Configurações salvas/i.test(toastText), 'toast de confirmação exibido', toastText.replace(/\s+/g, ' ').slice(0, 80))

      await page.locator('[aria-label="Abrir configurações"]').click()
      await page.waitForSelector('.settings-card')
      await page.locator('.settings-nav').getByRole('button', { name: 'Motor', exact: true }).click()
      await page.waitForSelector('.tool-card', { timeout: 10_000 })
      await page.waitForFunction(
        () => Array.from(document.querySelectorAll('.tool-card')).some((card) => /yt-dlp/i.test(card.textContent ?? '') && /Disponível/i.test(card.textContent ?? '')),
        null,
        { timeout: 15_000 },
      )
      const engineText = (await page.locator('.settings-content').innerText()).replace(/\s+/g, ' ')
      check(/yt-dlp/i.test(engineText) && /Disponível/i.test(engineText), 'aba Motor mostra yt-dlp disponível', engineText.slice(0, 140))
      check(/ffmpeg/i.test(engineText) && /9\.1/.test(engineText), 'aba Motor mostra ffmpeg e versão', engineText.match(/ffmpeg Versão [^·]+· [^ ]+( [^ ]+)?/)?.[0] ?? '')
      await shot(page, '11-settings-motor')

      // Cookies inválidos via API (o seletor de arquivo nativo não é automatizável aqui).
      const badCookies = path.join(outDir, 'cookies-invalido.txt')
      fs.writeFileSync(badCookies, 'isto não é um arquivo netscape')
      const badResult = await page.evaluate((file) => window.onda.updateSettings({ cookiesFile: file }), badCookies)
      check(!badResult.ok && badResult.error.code === 'COOKIES_INVALID', 'cookies inválidos rejeitados com COOKIES_INVALID', badResult.ok ? 'ok inesperado' : badResult.error.message)

      await page.locator('.settings-nav').getByRole('button', { name: 'Cookies' }).click()
      await page.waitForTimeout(200)
      await shot(page, '12-settings-cookies')
      await page.locator('.settings-nav').getByRole('button', { name: /Sobre e diagnóstico/ }).click()
      await page.waitForTimeout(200)
      const aboutText = (await page.locator('.settings-content').innerText()).replace(/\s+/g, ' ')
      check(/Onda/.test(aboutText) && /v1\.0\.0/.test(aboutText), 'aba Sobre mostra versão e diagnóstico', aboutText.slice(0, 120))
      await shot(page, '13-settings-sobre')
      await page.locator('[aria-label="Fechar configurações"]').click()
      await page.waitForSelector('.settings-card', { state: 'detached', timeout: 10_000 })
    })

    // ---------------------------------------------------------------------
    await step('Histórico: busca, confirmação de limpeza e persistência entre sessões', async () => {
      const page = main_app.windows()[0]
      await page.getByRole('tab', { name: /Histórico/ }).click()
      await page.waitForSelector('.history-list', { timeout: 10_000 })
      const before = await page.locator('.history-item').count()
      check(before >= 2, 'itens listados na aba Histórico', `${before} itens`)
      await shot(page, '14-historico')

      await page.fill('[aria-label="Buscar no histórico"]', 'mp3')
      await page.waitForTimeout(300)
      const filtered = await page.locator('.history-item').count()
      check(filtered >= 1 && filtered < before, 'busca no histórico filtra itens', `${filtered} de ${before}`)
      await shot(page, '14b-historico-busca')
      await page.fill('[aria-label="Buscar no histórico"]', '')
      await page.waitForTimeout(200)

      await page.locator('[aria-label="Limpar todo o histórico"]').click()
      await page.waitForSelector('.confirm-card', { timeout: 10_000 })
      await shot(page, '15-confirmar-limpeza')
      await page.locator('.confirm-card').getByRole('button', { name: 'Cancelar' }).click()
      await page.waitForSelector('.confirm-card', { state: 'detached', timeout: 10_000 })
      check((await bootstrap(page)).history.length >= 2, 'cancelar diálogo preserva o histórico')

      // Persistência: fecha e reabre com o mesmo userData.
      await closeApp(main_app)
      main_app = null
      const relaunched = await launchApp({
        appDir: root,
        userData,
        downloadsRoot,
        extraEnv: { ONDA_YTDLP_PATH: path.join(root, 'resources', 'bin', 'yt-dlp.exe') },
        label: 'relaunch',
      })
      main_app = relaunched.app
      const page2 = relaunched.page
      await page2.waitForSelector('.empty-state', { timeout: 20_000 })
      const data = await bootstrap(page2)
      check(data.settings.maxConcurrent === 3 && data.settings.defaultQuality === '720', 'configurações persistem após reiniciar', `${data.settings.maxConcurrent} simultâneos · padrão ${data.settings.defaultQuality}`)
      check(data.history.length >= 2, 'histórico persiste após reiniciar', `${data.history.length} entradas`)
      check(data.queue.length === 0, 'fila não é restaurada após reiniciar')
      await page2.getByRole('tab', { name: /Histórico/ }).click()
      await page2.waitForSelector('.history-list', { timeout: 10_000 })
      await shot(page2, '16-relaunch-historico')
      await closeApp(main_app)
      main_app = null
    })

    // ---------------------------------------------------------------------
    if (process.env.ONDA_E2E_SKIP_INSTALL !== '1') {
      await step('Dependência ausente e instalação automática do yt-dlp', async () => {
        const fakeDir = path.join(outDir, 'app-sem-bin')
        fs.rmSync(fakeDir, { recursive: true, force: true })
        fs.mkdirSync(fakeDir, { recursive: true })
        fs.cpSync(path.join(root, 'out'), path.join(fakeDir, 'out'), { recursive: true })
        fs.copyFileSync(path.join(root, 'package.json'), path.join(fakeDir, 'package.json'))
        fs.symlinkSync(path.join(root, 'node_modules'), path.join(fakeDir, 'node_modules'), 'junction')

        const userData2 = path.join(outDir, 'userdata-sem-bin')
        const downloadsRoot2 = path.join(outDir, 'downloads-sem-bin')
        fs.rmSync(userData2, { recursive: true, force: true })
        const launched = await launchApp({ appDir: fakeDir, userData: userData2, downloadsRoot: downloadsRoot2, label: 'sem-bin' })
        main_app = launched.app
        const page = launched.page
        await page.waitForSelector('.banner-warn', { timeout: 20_000 })
        const bannerText = (await page.locator('.banner-warn').innerText()).replace(/\s+/g, ' ')
        check(/Falta o motor de downloads/i.test(bannerText), 'banner informa yt-dlp ausente', bannerText.slice(0, 90))
        check((await page.locator('.banner-info').count()) === 0 || !/ffmpeg não encontrado/i.test(await page.locator('.banner-info').innerText().catch(() => '')), 'ffmpeg encontrado no PATH sem banner de ausência')
        await shot(page, '17-sem-ytdlp')

        await page.locator('.banner-warn').getByRole('button', { name: /Instalar yt-dlp/ }).click()
        const start = Date.now()
        let installed = false
        while (Date.now() - start < 240_000) {
          const text = await page.locator('.banner-warn').innerText().catch(() => '')
          if (!text) {
            installed = true
            break
          }
          if (/Baixando|Verificando|Instalando/.test(text)) {
            const bannerShot = path.join(shotsDir, '18-instalando-ytdlp.png')
            if (!fs.existsSync(bannerShot)) await shot(page, '18-instalando-ytdlp')
          }
          await page.waitForTimeout(500)
        }
        const data = await bootstrap(page)
        check(installed && data.dependencies.ytDlp.available, 'instalação automática do yt-dlp concluída', `${data.dependencies.ytDlp.version ?? '?'} · ${data.dependencies.ytDlp.source ?? '?'}`)
        const managed = path.join(userData2, 'bin', 'yt-dlp.exe')
        check(fs.existsSync(managed), 'binário instalado em userData/bin', managed)
        let checksum = null
        try {
          const response = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS')
          const sums = await response.text()
          const line = sums.split(/\r?\n/).find((item) => /yt-dlp\.exe\s*$/.test(item))
          const expected = line?.split(/\s+/)[0]?.toLowerCase() ?? ''
          const actual = fs.existsSync(managed) ? crypto.createHash('sha256').update(fs.readFileSync(managed)).digest('hex') : ''
          checksum = { expected, actual, ok: Boolean(expected) && expected === actual }
        } catch (error) {
          checksum = { ok: false, error: error instanceof Error ? error.message : String(error) }
        }
        check(
          checksum.ok === true,
          'SHA-256 do binário instalado confere com SHA2-256SUMS oficial',
          checksum.ok ? `${String(checksum.actual).slice(0, 16)}…` : JSON.stringify(checksum).slice(0, 180),
        )
        await shot(page, '19-ytdlp-instalado')

        if (data.dependencies.ytDlp.available) {
          const text = await inspectViaUi(page, videoUrl, { timeout: 90_000 })
          check(text.includes('Me at the zoo'), 'inspeção funciona após instalar o yt-dlp', text.split('\n')[0])
          await shot(page, '20-pos-instalacao-inspecao')
        }
        await closeApp(main_app)
        main_app = null
      })
    }
  } finally {
    await closeApp(main_app)
  }

  // -------------------------------------------------------------------------
  log('\n================ RESUMO ================')
  log(`passos ok: ${results.filter((r) => r.ok).length} · falhas: ${failures.length}`)
  for (const failure of failures) log(`  - ${failure}`)
  if (consoleLines.length > 0) {
    log('mensagens de erro do renderer:')
    for (const line of [...new Set(consoleLines)].slice(0, 30)) log(`  ${line}`)
  }
  log(`screenshots: ${shotsDir}`)
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ results, failures, consoleLines, when: new Date().toISOString() }, null, 2))
  if (failures.length > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error('[e2e] erro fatal:', error)
  process.exitCode = 1
})
