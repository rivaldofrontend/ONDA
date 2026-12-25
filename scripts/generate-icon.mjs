#!/usr/bin/env node
/**
 * Gera o ícone do Onda sem dependências externas:
 *   resources/icon.svg  — vetor da marca (viewBox 0 0 32 32)
 *   resources/icon.png  — 512×512 com canal alfa
 *   resources/icon.ico  — múltiplos tamanhos (PNG comprimido) para o instalador Windows
 *
 * A rasterização usa supersampling + SDF do retângulo arredondado e das ondas,
 * com um encoder PNG próprio (zlib do Node).
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const resourcesDir = path.resolve(__dirname, '..', 'resources')

// ---------------------------------------------------------------------------
// Geometria da marca (mesmas curvas do componente LogoMark)
// ---------------------------------------------------------------------------

const WAVE_1 = [
  // M6.4 18.9 c 2 0, 2.6 -6.2, 4.8 -6.2 s ...
  [[6.4, 18.9], [8.4, 18.9], [9.0, 12.7], [11.2, 12.7]],
  [[11.2, 12.7], [13.4, 12.7], [13.8, 18.9], [15.9, 18.9]],
  [[15.9, 18.9], [18.0, 18.9], [18.6, 12.7], [20.7, 12.7]],
  [[20.7, 12.7], [22.8, 12.7], [23.3, 18.9], [25.6, 18.9]],
]

const WAVE_2 = [
  // M9.6 23.4 c 1.6 0, 2.2 -2.5, 3.8 -2.5 s ...
  [[9.6, 23.4], [11.2, 23.4], [11.8, 20.9], [13.4, 20.9]],
  [[13.4, 20.9], [15.0, 20.9], [15.6, 23.4], [17.2, 23.4]],
  [[17.2, 23.4], [18.8, 23.4], [19.4, 20.9], [21.0, 20.9]],
  [[21.0, 20.9], [22.6, 20.9], [23.1, 23.4], [24.5, 23.4]],
]

function sampleCubic(segment, steps) {
  const [p0, p1, p2, p3] = segment
  const points = []
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    const u = 1 - t
    const x = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0]
    const y = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]
    points.push([x, y])
  }
  return points
}

function buildPolyline(segments, steps = 22) {
  const points = []
  for (const segment of segments) {
    const sampled = sampleCubic(segment, steps)
    for (let i = points.length === 0 ? 0 : 1; i < sampled.length; i += 1) points.push(sampled[i])
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of points) {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  return { points, minX, minY, maxX, maxY }
}

const POLY_1 = buildPolyline(WAVE_1)
const POLY_2 = buildPolyline(WAVE_2)

function distanceToPolyline(poly, x, y) {
  let best = Infinity
  const pts = poly.points
  for (let i = 0; i < pts.length - 1; i += 1) {
    const ax = pts[i][0]
    const ay = pts[i][1]
    const bx = pts[i + 1][0]
    const by = pts[i + 1][1]
    const dx = bx - ax
    const dy = by - ay
    const lengthSq = dx * dx + dy * dy
    let t = lengthSq > 0 ? ((x - ax) * dx + (y - ay) * dy) / lengthSq : 0
    if (t < 0) t = 0
    else if (t > 1) t = 1
    const px = ax + t * dx - x
    const py = ay + t * dy - y
    const distSq = px * px + py * py
    if (distSq < best) best = distSq
  }
  return Math.sqrt(best)
}

// ---------------------------------------------------------------------------
// Rasterização
// ---------------------------------------------------------------------------

const GRADIENT_STOPS = [
  { at: 0, color: [180, 249, 225] }, // #b4f9e1
  { at: 0.5, color: [116, 235, 196] }, // #74ebc4
  { at: 1, color: [75, 185, 239] }, // #4bb9ef
]

function gradientAt(t) {
  const clamped = Math.min(1, Math.max(0, t))
  for (let i = 0; i < GRADIENT_STOPS.length - 1; i += 1) {
    const a = GRADIENT_STOPS[i]
    const b = GRADIENT_STOPS[i + 1]
    if (clamped <= b.at) {
      const local = (clamped - a.at) / (b.at - a.at)
      return [
        a.color[0] + (b.color[0] - a.color[0]) * local,
        a.color[1] + (b.color[1] - a.color[1]) * local,
        a.color[2] + (b.color[2] - a.color[2]) * local,
      ]
    }
  }
  return GRADIENT_STOPS[GRADIENT_STOPS.length - 1].color
}

const INK = [5, 42, 32] // #052a20
const HALF_WIDTH_1 = 2.35 / 2
const HALF_WIDTH_2 = 2.0 / 2
const EDGE_EPS = 0.012

function samplePixel(ux, uy) {
  // SDF de retângulo arredondado: centro (16,16), meia-caixa 15, raio 9.5
  const qx = Math.abs(ux - 16) - (15 - 9.5)
  const qy = Math.abs(uy - 16) - (15 - 9.5)
  const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 9.5
  if (d > 0) return null

  // Gradiente diagonal (x1=2,y1=1 → x2=30,y2=31)
  const t = ((ux - 2) * 28 + (uy - 1) * 30) / (28 * 28 + 30 * 30)
  let [r, g, b] = gradientAt(t)

  // Onda superior (traço cheio)
  if (ux >= POLY_1.minX - 2 && ux <= POLY_1.maxX + 2 && uy >= POLY_1.minY - 2 && uy <= POLY_1.maxY + 2) {
    if (distanceToPolyline(POLY_1, ux, uy) <= HALF_WIDTH_1 + EDGE_EPS) {
      r = INK[0]
      g = INK[1]
      b = INK[2]
    }
  }

  // Onda inferior (traço com 50% de opacidade)
  if (ux >= POLY_2.minX - 2 && ux <= POLY_2.maxX + 2 && uy >= POLY_2.minY - 2 && uy <= POLY_2.maxY + 2) {
    if (distanceToPolyline(POLY_2, ux, uy) <= HALF_WIDTH_2 + EDGE_EPS) {
      r = r * 0.5 + INK[0] * 0.5
      g = g * 0.5 + INK[1] * 0.5
      b = b * 0.5 + INK[2] * 0.5
    }
  }

  return [r, g, b]
}

function renderIcon(size) {
  const ss = size >= 512 ? 3 : size >= 128 ? 3 : 4
  const samples = size * ss
  const accum = new Float64Array(size * size * 4)

  for (let sy = 0; sy < samples; sy += 1) {
    const uy = ((sy + 0.5) / samples) * 32
    const py = Math.floor(sy / ss)
    for (let sx = 0; sx < samples; sx += 1) {
      const ux = ((sx + 0.5) / samples) * 32
      const color = samplePixel(ux, uy)
      if (!color) continue
      const px = Math.floor(sx / ss)
      const index = (py * size + px) * 4
      accum[index] += color[0]
      accum[index + 1] += color[1]
      accum[index + 2] += color[2]
      accum[index + 3] += 255
    }
  }

  const total = ss * ss
  const out = Buffer.alloc(size * size * 4)
  for (let i = 0; i < size * size; i += 1) {
    const index = i * 4
    const alphaSum = accum[index + 3]
    if (alphaSum <= 0) continue
    out[index] = Math.round(accum[index] / alphaSum * 255) // média ponderada pela cobertura (cores já em 0..255)
    out[index + 1] = Math.round(accum[index + 1] / alphaSum * 255)
    out[index + 2] = Math.round(accum[index + 2] / alphaSum * 255)
    out[index + 3] = Math.round(alphaSum / total)
  }
  return out
}

// ---------------------------------------------------------------------------
// Encoder PNG
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeBuffer = Buffer.from(type, 'ascii')
  const crcBuffer = Buffer.alloc(4)
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0)
  return Buffer.concat([length, typeBuffer, data, crcBuffer])
}

function encodePng(rgba, size) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const stride = size * 4
  const raw = Buffer.alloc((stride + 1) * size)
  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0 // filtro None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const idat = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

// ---------------------------------------------------------------------------
// Encoder ICO (entradas PNG, suportado desde o Windows Vista)
// ---------------------------------------------------------------------------

function encodeIco(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // tipo: ícone
  header.writeUInt16LE(entries.length, 4)

  const directory = Buffer.alloc(16 * entries.length)
  let offset = 6 + directory.length
  entries.forEach((entry, index) => {
    const base = index * 16
    directory[base] = entry.size >= 256 ? 0 : entry.size
    directory[base + 1] = entry.size >= 256 ? 0 : entry.size
    directory[base + 2] = 0
    directory[base + 3] = 0
    directory.writeUInt16LE(1, base + 4)
    directory.writeUInt16LE(32, base + 6)
    directory.writeUInt32LE(entry.png.length, base + 8)
    directory.writeUInt32LE(offset, base + 12)
    offset += entry.png.length
  })

  return Buffer.concat([header, directory, ...entries.map((entry) => entry.png)])
}

// ---------------------------------------------------------------------------
// SVG
// ---------------------------------------------------------------------------

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 32 32" fill="none">
  <defs>
    <linearGradient id="onda-icon-gradient" x1="2" y1="1" x2="30" y2="31" gradientUnits="userSpaceOnUse">
      <stop stop-color="#b4f9e1" />
      <stop offset="0.5" stop-color="#74ebc4" />
      <stop offset="1" stop-color="#4bb9ef" />
    </linearGradient>
  </defs>
  <rect x="1" y="1" width="30" height="30" rx="9.5" fill="url(#onda-icon-gradient)" />
  <path
    d="M6.4 18.9c2 0 2.6-6.2 4.8-6.2s2.6 6.2 4.7 6.2 2.7-6.2 4.8-6.2 2.6 6.2 4.9 6.2"
    stroke="#052a20"
    stroke-width="2.35"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <path
    d="M9.6 23.4c1.6 0 2.2-2.5 3.8-2.5s2.2 2.5 3.8 2.5 2.2-2.5 3.8-2.5 2.1 2.5 3.5 2.5"
    stroke="#052a20"
    stroke-opacity="0.5"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
</svg>
`

// ---------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------

fs.mkdirSync(resourcesDir, { recursive: true })
console.log('Gerando ícone do Onda…')

const startedAt = Date.now()
const png512 = encodePng(renderIcon(512), 512)
fs.writeFileSync(path.join(resourcesDir, 'icon.png'), png512)
console.log(`  resources/icon.png  (512×512, ${(png512.length / 1024).toFixed(1)} KB)`)

const icoSizes = [256, 128, 64, 48, 32, 24, 16]
const icoEntries = icoSizes.map((size) => {
  const png = size === 256 ? encodePng(renderIcon(256), 256) : encodePng(renderIcon(size), size)
  return { size, png }
})
const ico = encodeIco(icoEntries)
fs.writeFileSync(path.join(resourcesDir, 'icon.ico'), ico)
console.log(`  resources/icon.ico  (${icoSizes.join(', ')} px, ${(ico.length / 1024).toFixed(1)} KB)`)

fs.writeFileSync(path.join(resourcesDir, 'icon.svg'), SVG, 'utf8')
console.log('  resources/icon.svg  (vetor)')
console.log(`Pronto em ${((Date.now() - startedAt) / 1000).toFixed(1)}s.`)
