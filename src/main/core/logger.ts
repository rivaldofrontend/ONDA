import fs from 'node:fs'
import path from 'node:path'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export type LogContext = Record<string, unknown>

export interface Logger {
  debug(message: string, context?: LogContext): void
  info(message: string, context?: LogContext): void
  warn(message: string, context?: LogContext): void
  error(message: string, context?: LogContext): void
  child(component: string): Logger
}

const LEVEL_WEIGHT: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

export interface LoggerOptions {
  /** Caminho do arquivo JSONL. `null` desativa a escrita em arquivo. */
  filePath?: string | null
  level?: LogLevel
  /** Também escreve no console (útil em desenvolvimento). */
  console?: boolean
  maxBytes?: number
  maxFiles?: number
}

interface SinkOptions {
  filePath: string | null
  level: LogLevel
  console: boolean
  maxBytes: number
  maxFiles: number
}

function normalizeValue(value: unknown, depth = 0): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack?.split('\n').slice(0, 6).join('\n') }
  }
  if (value === undefined) return undefined
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (depth > 3) return '[profundo]'
  if (Array.isArray(value)) return value.slice(0, 30).map((item) => normalizeValue(item, depth + 1))
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      result[key] = normalizeValue(item, depth + 1)
    }
    return result
  }
  return String(value)
}

class LogSink {
  private readonly options: SinkOptions
  private fileSize = 0
  private fileSizeLoaded = false
  private fileErrorLogged = false

  constructor(options: SinkOptions) {
    this.options = options
    if (this.options.filePath) {
      try {
        fs.mkdirSync(path.dirname(this.options.filePath), { recursive: true })
      } catch {
        // tratado no primeiro write
      }
    }
  }

  private ensureSize(): void {
    if (this.fileSizeLoaded || !this.options.filePath) return
    this.fileSizeLoaded = true
    try {
      this.fileSize = fs.statSync(this.options.filePath).size
    } catch {
      this.fileSize = 0
    }
  }

  private rotate(): void {
    const filePath = this.options.filePath
    if (!filePath) return
    for (let index = this.options.maxFiles - 1; index >= 1; index -= 1) {
      const from = index === 1 ? filePath : `${filePath}.${index - 1}`
      const to = `${filePath}.${index}`
      try {
        if (fs.existsSync(from)) {
          if (fs.existsSync(to)) fs.rmSync(to, { force: true })
          fs.renameSync(from, to)
        }
      } catch {
        // rotação é melhor esforço
      }
    }
    this.fileSize = 0
  }

  write(level: LogLevel, component: string, message: string, context?: LogContext): void {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[this.options.level]) return

    const timestamp = new Date().toISOString()
    const normalizedContext = context ? (normalizeValue(context) as Record<string, unknown>) : undefined
    const record = { ts: timestamp, level, component, message, ...(normalizedContext ?? {}) }
    let line: string
    try {
      line = JSON.stringify(record)
    } catch {
      line = JSON.stringify({ ts: timestamp, level, component, message, context: '[não serializável]' })
    }

    if (this.options.console) {
      const prefix = `[${timestamp.slice(11, 23)}] ${level.toUpperCase().padEnd(5)} ${component}`
      const suffix = normalizedContext && Object.keys(normalizedContext).length > 0 ? ` ${JSON.stringify(normalizedContext)}` : ''
      // eslint-disable-next-line no-console
      console[level === 'debug' ? 'log' : level](`${prefix} ${message}${suffix}`)
    }

    if (!this.options.filePath) return
    try {
      this.ensureSize()
      if (this.fileSize + Buffer.byteLength(line) > this.options.maxBytes) this.rotate()
      fs.appendFileSync(this.options.filePath, `${line}\n`, 'utf8')
      this.fileSize += Buffer.byteLength(line) + 1
    } catch (error) {
      if (!this.fileErrorLogged) {
        this.fileErrorLogged = true
        // eslint-disable-next-line no-console
        console.error('[onda] não foi possível escrever o log:', error)
      }
    }
  }
}

class ComponentLogger implements Logger {
  constructor(
    private readonly sink: LogSink,
    private readonly component: string,
  ) {}

  debug(message: string, context?: LogContext): void {
    this.sink.write('debug', this.component, message, context)
  }

  info(message: string, context?: LogContext): void {
    this.sink.write('info', this.component, message, context)
  }

  warn(message: string, context?: LogContext): void {
    this.sink.write('warn', this.component, message, context)
  }

  error(message: string, context?: LogContext): void {
    this.sink.write('error', this.component, message, context)
  }

  child(component: string): Logger {
    return new ComponentLogger(this.sink, `${this.component}:${component}`)
  }
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const envLevel = process.env.ONDA_LOG_LEVEL as LogLevel | undefined
  const level = options.level ?? (envLevel && envLevel in LEVEL_WEIGHT ? envLevel : 'info')
  const sink = new LogSink({
    filePath: options.filePath ?? null,
    level,
    console: options.console ?? false,
    maxBytes: options.maxBytes ?? 5 * 1024 * 1024,
    maxFiles: options.maxFiles ?? 3,
  })
  return new ComponentLogger(sink, 'onda')
}

/** Logger silencioso para testes unitários. */
export function createNullLogger(): Logger {
  const noop = (): void => undefined
  const logger: Logger = {
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
    child: () => logger,
  }
  return logger
}
