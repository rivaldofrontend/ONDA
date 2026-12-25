import fs from 'node:fs'
import path from 'node:path'
import type { Logger } from '../logger'

/**
 * Armazenamento JSON local, síncrono e atômico, com recuperação de arquivos corrompidos.
 * Adequado para configurações e histórico (pequenos volumes).
 */
export class JsonFileStore<T> {
  constructor(
    private readonly filePath: string,
    private readonly createDefaults: () => T,
    private readonly options: {
      logger?: Logger
      validate?: (raw: unknown) => T | null
    } = {},
  ) {}

  load(): T {
    if (!fs.existsSync(this.filePath)) return this.createDefaults()
    try {
      const text = fs.readFileSync(this.filePath, 'utf8')
      const parsed: unknown = JSON.parse(text)
      if (this.options.validate) {
        const validated = this.options.validate(parsed)
        if (validated === null) {
          this.quarantine('conteúdo inválido')
          return this.createDefaults()
        }
        return validated
      }
      return parsed as T
    } catch (error) {
      this.quarantine(error instanceof Error ? error.message : 'erro de leitura')
      return this.createDefaults()
    }
  }

  save(value: T): void {
    const directory = path.dirname(this.filePath)
    fs.mkdirSync(directory, { recursive: true })
    const serialized = JSON.stringify(value, null, 2)
    const tempPath = `${this.filePath}.${process.pid}.tmp`
    fs.writeFileSync(tempPath, serialized, 'utf8')
    try {
      fs.renameSync(tempPath, this.filePath)
    } catch {
      // No Windows o rename pode falhar se o destino estiver bloqueado por antivírus/indexador.
      try {
        fs.rmSync(this.filePath, { force: true })
        fs.renameSync(tempPath, this.filePath)
      } catch {
        fs.writeFileSync(this.filePath, serialized, 'utf8')
        fs.rmSync(tempPath, { force: true })
      }
    }
  }

  private quarantine(reason: string): void {
    const backupPath = `${this.filePath}.corrupt-${Date.now()}`
    try {
      if (fs.existsSync(this.filePath)) fs.renameSync(this.filePath, backupPath)
      this.options.logger?.warn('Arquivo de dados corrompido; backup criado e padrões restaurados.', {
        file: path.basename(this.filePath),
        backup: path.basename(backupPath),
        reason,
      })
    } catch (error) {
      this.options.logger?.warn('Não foi possível criar backup do arquivo corrompido.', {
        file: path.basename(this.filePath),
        error,
      })
    }
  }
}
