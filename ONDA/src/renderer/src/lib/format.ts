import type { ProcessingStage } from '@shared/types'

const numberFormatters = new Map<string, Intl.NumberFormat>()

function numberFormat(minimumFractionDigits: number, maximumFractionDigits: number): Intl.NumberFormat {
  const key = `${minimumFractionDigits}:${maximumFractionDigits}`
  let formatter = numberFormatters.get(key)
  if (!formatter) {
    formatter = new Intl.NumberFormat('pt-BR', { minimumFractionDigits, maximumFractionDigits })
    numberFormatters.set(key, formatter)
  }
  return formatter
}

/** Formata bytes usando unidades binárias e separador decimal pt-BR. */
export function formatBytes(bytes: number | null | undefined, options: { approximate?: boolean } = {}): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  let text: string
  if (unitIndex === 0) {
    text = `${Math.round(value)} B`
  } else {
    const decimals = value >= 100 ? 0 : value >= 10 ? 1 : 2
    text = `${numberFormat(0, decimals).format(value)} ${units[unitIndex]}`
  }
  return options.approximate ? `~${text}` : text
}

export function formatSpeed(bytesPerSecond: number | null | undefined): string {
  if (!bytesPerSecond || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '—'
  return `${formatBytes(bytesPerSecond)}/s`
}

/** Relógio no formato 1:02:03 ou 2:03. */
export function formatClock(totalSeconds: number | null | undefined): string {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds) || totalSeconds < 0) return '—'
  const seconds = Math.round(totalSeconds)
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '—'
  const total = Math.ceil(seconds)
  if (total < 1) return 'menos de 1 s'
  if (total < 60) return `${total} s`
  const minutes = Math.floor(total / 60)
  const secs = total % 60
  if (minutes < 60) return secs > 0 ? `${minutes} min ${secs} s` : `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const restMinutes = minutes % 60
  return restMinutes > 0 ? `${hours} h ${restMinutes} min` : `${hours} h`
}

export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) return '—'
  if (value < 1000) return numberFormat(0, 0).format(Math.round(value))
  if (value < 1_000_000) {
    const n = value / 1000
    return `${numberFormat(0, n >= 100 ? 0 : 1).format(n)} mil`
  }
  if (value < 1_000_000_000) {
    const n = value / 1_000_000
    return `${numberFormat(0, n >= 100 ? 0 : 1).format(n)} mi`
  }
  const n = value / 1_000_000_000
  return `${numberFormat(0, n >= 100 ? 0 : 1).format(n)} bi`
}

/** Converte "YYYY-MM-DD" (sem hora) em Date local sem deslocamento de fuso. */
function parseDateValue(value: string): Date | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number)
    return new Date(y, m - 1, d, 12, 0, 0)
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export function formatDay(value: string | undefined | null): string | null {
  if (!value) return null
  const date = parseDateValue(value)
  if (!date) return null
  try {
    return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).format(date)
  } catch {
    return null
  }
}

const timeFormatter = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' })
const shortDayFormatter = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' })

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** Data amigável para o histórico: "Hoje, 14:32", "Ontem, 09:10" ou "12 de dez., 14:32". */
export function formatWhen(iso: string | undefined | null, now: Date = new Date()): string {
  if (!iso) return '—'
  const date = parseDateValue(iso)
  if (!date) return '—'
  const time = timeFormatter.format(date)
  const dayDiff = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000)
  if (dayDiff === 0) return `Hoje, ${time}`
  if (dayDiff === 1) return `Ontem, ${time}`
  if (date.getFullYear() === now.getFullYear()) return `${shortDayFormatter.format(date).replace('.', '')}, ${time}`
  return `${shortDayFormatter.format(date).replace('.', '')} ${date.getFullYear()}, ${time}`
}

export function formatFullDate(iso: string | undefined | null): string {
  if (!iso) return ''
  const date = parseDateValue(iso)
  if (!date) return ''
  try {
    return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeStyle: 'short' }).format(date)
  } catch {
    return date.toLocaleString('pt-BR')
  }
}

export function formatRelative(iso: string | undefined | null, now: Date = new Date()): string {
  if (!iso) return '—'
  const date = parseDateValue(iso)
  if (!date) return '—'
  const diffMs = now.getTime() - date.getTime()
  if (diffMs < 45_000) return 'agora mesmo'
  const minutes = Math.floor(diffMs / 60_000)
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `há ${hours} h`
  const days = Math.floor(hours / 24)
  if (days < 7) return `há ${days} ${days === 1 ? 'dia' : 'dias'}`
  return `${shortDayFormatter.format(date).replace('.', '')}${date.getFullYear() !== now.getFullYear() ? ` ${date.getFullYear()}` : ''}`
}

export const STAGE_LABELS: Record<ProcessingStage, string> = {
  downloading: 'Baixando',
  merging: 'Mesclando vídeo e áudio',
  converting: 'Convertendo arquivo',
  embedding: 'Incorporando legendas',
  finalizing: 'Finalizando arquivo',
  done: 'Concluído',
}

export function stageLabel(stage: ProcessingStage): string {
  return STAGE_LABELS[stage] ?? 'Processando'
}

/** Nome do arquivo ou pasta a partir de um caminho Windows ou POSIX. */
export function baseName(filePath: string): string {
  const trimmed = filePath.replace(/[\\/]+$/, '')
  const parts = trimmed.split(/[\\/]/)
  return parts[parts.length - 1] || filePath
}

export function directoryDisplay(filePath: string): string {
  const name = baseName(filePath)
  return name || filePath
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
