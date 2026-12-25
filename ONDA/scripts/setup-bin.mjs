#!/usr/bin/env node
/**
 * Baixa o binário oficial do yt-dlp para resources/bin (usado em desenvolvimento
 * e empacotado como recurso extra no instalador).
 *
 * Uso:
 *   node scripts/setup-bin.mjs            # baixa se não existir
 *   node scripts/setup-bin.mjs --force    # força nova versão (atualização)
 *
 * Verifica SHA-256 com o arquivo oficial SHA2-256SUMS quando disponível.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const binDir = path.resolve(__dirname, '..', 'resources', 'bin')
const RELEASE_BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download'
const force = process.argv.includes('--force') || process.argv.includes('-f')

function assetName() {
  const platform = process.platform
  const arch = process.arch
  if (platform === 'win32') return 'yt-dlp.exe'
  if (platform === 'darwin') return 'yt-dlp_macos'
  if (platform === 'linux') {
    if (arch === 'arm64') return 'yt-dlp_linux_aarch64'
    if (arch === 'arm') return 'yt-dlp_linux_armv7l'
    return 'yt-dlp_linux'
  }
  throw new Error(`Plataforma não suportada: ${platform}/${arch}`)
}

function targetName() {
  return process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

async function fetchWithTimeout(url, timeoutMs = 30_000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'onda-setup-bin/1.0' },
    })
    if (!response.ok) throw new Error(`HTTP ${response.status} ao acessar ${url}`)
    return response
  } finally {
    clearTimeout(timer)
  }
}

async function downloadTo(url, destination) {
  const response = await fetchWithTimeout(url, 120_000)
  const total = Number(response.headers.get('content-length')) || 0
  const chunks = []
  let received = 0
  let lastPrint = 0
  for await (const chunk of response.body) {
    chunks.push(Buffer.from(chunk))
    received += chunk.length
    const now = Date.now()
    if (now - lastPrint > 400) {
      lastPrint = now
      const mb = (received / 1024 / 1024).toFixed(1)
      const suffix = total > 0 ? ` / ${(total / 1024 / 1024).toFixed(1)} MB (${Math.round((received / total) * 100)}%)` : ' MB'
      process.stdout.write(`\r  baixando… ${mb}${suffix}   `)
    }
  }
  process.stdout.write('\n')
  const buffer = Buffer.concat(chunks)
  fs.writeFileSync(destination, buffer)
  return buffer
}

async function fetchChecksum(asset) {
  try {
    const response = await fetchWithTimeout(`${RELEASE_BASE}/SHA2-256SUMS`, 20_000)
    const text = await response.text()
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/)
      if (match && match[2].trim() === asset) return match[1].toLowerCase()
    }
  } catch (error) {
    console.warn(`  aviso: não foi possível obter SHA2-256SUMS (${error instanceof Error ? error.message : error})`)
  }
  return null
}

async function main() {
  const asset = assetName()
  const target = path.join(binDir, targetName())
  fs.mkdirSync(binDir, { recursive: true })

  if (fs.existsSync(target) && !force) {
    console.log(`✓ yt-dlp já existe em ${path.relative(process.cwd(), target)} (use --force para atualizar).`)
    return
  }

  console.log(`Baixando ${asset} do repositório oficial do yt-dlp…`)
  const temp = `${target}.download`
  try {
    const buffer = await downloadTo(`${RELEASE_BASE}/${asset}`, temp)
    console.log(`  arquivo recebido: ${(buffer.length / 1024 / 1024).toFixed(1)} MB`)

    const expected = await fetchChecksum(asset)
    if (expected) {
      const actual = sha256(buffer)
      if (actual !== expected) {
        throw new Error(`SHA-256 divergente! esperado=${expected} obtido=${actual}`)
      }
      console.log(`✓ SHA-256 verificado (${actual.slice(0, 16)}…)`)
    } else {
      console.warn('  aviso: checksum oficial indisponível; arquivo obtido via HTTPS do GitHub Releases.')
    }

    fs.rmSync(target, { force: true })
    fs.renameSync(temp, target)
    if (process.platform !== 'win32') fs.chmodSync(target, 0o755)

    console.log(`✓ Instalado em ${path.relative(process.cwd(), target)}`)
    console.log('  Próximo passo: npm run dev (ou npm run build && npm start)')
  } catch (error) {
    fs.rmSync(temp, { force: true })
    console.error(`\n✗ Falha ao baixar o yt-dlp: ${error instanceof Error ? error.message : error}`)
    console.error('  Alternativas: defina ONDA_YTDLP_PATH, instale pelo app em Configurações → Ferramentas,')
    console.error('  ou baixe manualmente em https://github.com/yt-dlp/yt-dlp/releases e coloque em resources/bin.')
    process.exitCode = 1
  }
}

await main()
