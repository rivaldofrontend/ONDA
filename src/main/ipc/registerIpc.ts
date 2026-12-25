import fs from 'node:fs'
import path from 'node:path'
import { clipboard, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { z } from 'zod'
import { IPC } from '../../shared/ipc'
import {
  AUDIO_FORMATS,
  VIDEO_CONTAINERS,
  type ApiResult,
  type SettingsPatch,
} from '../../shared/types'
import { fail, toAppError } from '../core/errors'
import type { AppCore } from '../services/appCore'

export interface IpcContext {
  core: AppCore
  getWindow: () => BrowserWindow | null
}

const idSchema = z.string().min(1).max(128)
const noInputSchema = z.undefined()

const enqueueSchema = z
  .object({
    inspectionId: z.string().min(8).max(64),
    selection: z
      .object({
        mode: z.enum(['video', 'audio']),
        quality: z.string().regex(/^(best|\d{3,4})$/),
        container: z.enum(VIDEO_CONTAINERS),
        audioFormat: z.enum(AUDIO_FORMATS),
        subtitle: z
          .object({
            lang: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),
            auto: z.boolean(),
            embed: z.boolean(),
          })
          .nullable(),
      })
      .strict(),
  })
  .strict()

const settingsPatchSchema = z
  .object({
    downloadDir: z.string().min(1).max(1024).optional(),
    cookiesFile: z.union([z.string().max(1024), z.null()]).optional(),
    maxConcurrent: z.number().int().min(1).max(4).optional(),
    defaultQuality: z.string().regex(/^(best|\d{3,4})$/).optional(),
    defaultContainer: z.enum(VIDEO_CONTAINERS).optional(),
    defaultAudioFormat: z.enum(AUDIO_FORMATS).optional(),
  })
  .strict()

export function registerIpcHandlers(context: IpcContext): void {
  const { core, getWindow } = context
  const log = core.logger.child('ipc')

  const handle = <TInput, TOutput>(
    channel: string,
    schema: z.ZodType<TInput>,
    handler: (input: TInput) => Promise<TOutput> | TOutput,
  ): void => {
    ipcMain.handle(channel, async (_event, rawInput: unknown): Promise<ApiResult<TOutput>> => {
      const parsed = schema.safeParse(rawInput)
      if (!parsed.success) {
        log.warn('Requisição IPC inválida.', {
          channel,
          issues: parsed.error.issues.slice(0, 4).map((issue) => `${issue.path.join('.') || '(raiz)'}: ${issue.message}`),
        })
        return {
          ok: false,
          error: {
            code: 'INVALID_INPUT',
            title: 'Requisição inválida',
            message: 'Os dados enviados ao motor eram inválidos.',
            hint: 'Tente novamente. Se o problema persistir, reinicie o Onda.',
            retryable: false,
          },
        }
      }
      try {
        const data = await handler(parsed.data)
        return { ok: true, data }
      } catch (error) {
        const appErr = toAppError(error)
        if (appErr.code === 'INVALID_INPUT') {
          log.warn('Ação recusada pelo serviço.', { channel, code: appErr.code, title: appErr.title })
        } else {
          log.error('Falha ao processar IPC.', {
            channel,
            code: appErr.code,
            title: appErr.title,
            detail: appErr.detail,
          })
        }
        return { ok: false, error: appErr }
      }
    })
  }

  const openDirectory = async (directory: string): Promise<void> => {
    try {
      if (!fs.statSync(directory).isDirectory()) throw new Error('O caminho não é uma pasta.')
    } catch (error) {
      fail('OUTPUT_NOT_FOUND', 'Pasta não encontrada', 'A pasta de destino não existe mais.', {
        hint: 'Escolha outra pasta de destino ou crie a pasta novamente.',
        detail: error instanceof Error ? error.message : String(error),
      })
    }
    const errorMessage = await shell.openPath(directory)
    if (errorMessage) {
      fail('PERMISSION_DENIED', 'Não foi possível abrir a pasta', 'O sistema recusou a solicitação para abrir a pasta.', {
        detail: errorMessage,
      })
    }
  }

  const revealFileOrFolder = async (filePath: string | undefined, destination: string): Promise<void> => {
    if (filePath) {
      try {
        if (fs.existsSync(filePath)) {
          shell.showItemInFolder(filePath)
          return
        }
      } catch {
        // segue para abrir a pasta de destino
      }
    }
    await openDirectory(destination)
  }

  // -------------------------------------------------------------------------
  // Núcleo / inspeção / fila
  // -------------------------------------------------------------------------

  handle(IPC.bootstrap, noInputSchema, () => core.getBootstrap())
  handle(IPC.inspect, z.string().max(8192), (url) => core.inspect(url))
  handle(IPC.enqueue, enqueueSchema, (request) => core.enqueue(request))

  handle(IPC.pause, idSchema, (id) => core.pauseJob(id))
  handle(IPC.resume, idSchema, (id) => core.resumeJob(id))
  handle(IPC.cancel, idSchema, (id) => core.cancelJob(id))
  handle(IPC.retry, idSchema, (id) => core.retryJob(id))
  handle(IPC.remove, idSchema, (id) => {
    core.removeJob(id)
    return null
  })
  handle(IPC.clearFinished, noInputSchema, () => core.clearFinishedJobs())

  handle(IPC.openJobFolder, idSchema, async (id) => {
    const job = core.findJob(id)
    if (!job) {
      fail('INVALID_INPUT', 'Item não encontrado', 'Este download não está mais na fila.')
    }
    await revealFileOrFolder(job.filePath, job.destination)
    return null
  })

  handle(IPC.openHistoryFolder, idSchema, async (id) => {
    const entry = core.findHistoryEntry(id)
    if (!entry) {
      fail('INVALID_INPUT', 'Registro não encontrado', 'Este item não está mais no histórico.')
    }
    await revealFileOrFolder(entry.filePath, entry.destination)
    return null
  })

  handle(IPC.openDownloadDir, noInputSchema, async () => {
    await openDirectory(core.getSettings().downloadDir)
    return null
  })

  handle(IPC.openLogs, noInputSchema, async () => {
    const logDir = path.dirname(core.logFile)
    fs.mkdirSync(logDir, { recursive: true })
    await openDirectory(logDir)
    return null
  })

  // -------------------------------------------------------------------------
  // Histórico
  // -------------------------------------------------------------------------

  handle(IPC.historyRemove, idSchema, (id) => core.removeHistoryEntry(id))
  handle(IPC.historyClear, noInputSchema, () => core.clearHistory())

  // -------------------------------------------------------------------------
  // Sistema / configurações / dependências
  // -------------------------------------------------------------------------

  handle(IPC.readClipboard, noInputSchema, async () => {
    const text = await clipboard.readText()
    return String(text ?? '').slice(0, 8192)
  })

  handle(IPC.writeClipboard, z.string().max(16384), async (text) => {
    await clipboard.writeText(text)
    return null
  })

  handle(IPC.chooseDirectory, noInputSchema, async () => {
    const options: Electron.OpenDialogOptions = {
      title: 'Escolha a pasta de destino',
      defaultPath: core.getSettings().downloadDir,
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Usar esta pasta',
    }
    const win = getWindow()
    const result = win && !win.isDestroyed() ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  handle(IPC.chooseCookies, noInputSchema, async () => {
    const options: Electron.OpenDialogOptions = {
      title: 'Selecione seu arquivo cookies.txt (formato Netscape)',
      defaultPath: core.getSettings().cookiesFile ?? undefined,
      properties: ['openFile'],
      filters: [
        { name: 'Cookies Netscape (*.txt)', extensions: ['txt'] },
        { name: 'Todos os arquivos', extensions: ['*'] },
      ],
      buttonLabel: 'Selecionar cookies',
    }
    const win = getWindow()
    const result = win && !win.isDestroyed() ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  handle(IPC.updateSettings, settingsPatchSchema, (patch) => core.updateSettings(patch as SettingsPatch))

  handle(IPC.installYtDlp, noInputSchema, () => core.installYtDlp())
  handle(IPC.refreshDependencies, noInputSchema, () => core.refreshDependencies())
}
