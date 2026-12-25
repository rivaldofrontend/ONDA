import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { validateMediaUrl } from '@shared/providers'
import type {
  ApiResult,
  AppError,
  AppInfo,
  AppSettings,
  DependenciesStatus,
  DependencyProgress,
  DownloadJob,
  HistoryEntry,
  MediaInfo,
  SettingsPatch,
  UrlValidation,
} from '@shared/types'
import { errorMessage } from '../lib/format'
import {
  defaultSelection,
  fallbackSelection,
  summarizeSelection,
  toFormatSelection,
  type SelectionState,
  type SelectionSummary,
} from '../lib/selection'

export type ActivityTab = 'queue' | 'history'
export type ActivityFilter = 'all' | 'active' | 'completed' | 'failed' | 'cancelled'
export type SettingsTab = 'engine' | 'downloads' | 'cookies' | 'about'
export type ToastKind = 'success' | 'error' | 'info'

export interface ToastAction {
  label: string
  run: () => void
}

export interface Toast {
  id: number
  kind: ToastKind
  title: string
  message?: string
  action?: ToastAction
}

export interface ConfirmState {
  title: string
  message: string
  confirmLabel: string
  tone: 'danger' | 'default'
  action: () => void | Promise<void>
}

export interface InspectState {
  status: 'idle' | 'loading' | 'success' | 'error'
  media: MediaInfo | null
  error: AppError | null
  url: string
}

const FALLBACK_SETTINGS: AppSettings = {
  downloadDir: '',
  cookiesFile: null,
  maxConcurrent: 2,
  defaultQuality: 'best',
  defaultContainer: 'mp4',
  defaultAudioFormat: 'mp3',
}

const INITIAL_INSPECT: InspectState = { status: 'idle', media: null, error: null, url: '' }

export function validationError(validation: UrlValidation): AppError {
  switch (validation.code) {
    case 'PLAYLIST_UNSUPPORTED':
      return {
        code: 'PLAYLIST_UNSUPPORTED',
        title: 'Playlists não são suportadas',
        message: validation.message ?? 'Este link aponta para uma lista de mídias.',
        hint: 'Cole o link de um vídeo ou faixa individual.',
        retryable: false,
      }
    case 'CHANNEL_UNSUPPORTED':
      return {
        code: 'UNSUPPORTED_URL',
        title: 'Link não suportado',
        message: validation.message ?? 'Este tipo de link não é suportado.',
        hint: 'Cole o link de uma mídia individual (vídeo, reel, faixa ou publicação).',
        retryable: false,
      }
    case 'UNSUPPORTED_PROTOCOL':
      return {
        code: 'INVALID_URL',
        title: 'Protocolo não suportado',
        message: validation.message ?? 'Somente links http e https são suportados.',
        hint: 'Copie o endereço completo começando por https://.',
        retryable: false,
      }
    case 'EMPTY_URL':
      return {
        code: 'INVALID_URL',
        title: 'Cole um link para começar',
        message: 'Copie o endereço de um vídeo ou faixa e cole na barra acima.',
        hint: 'Você também pode usar o botão de colar na barra de endereço.',
        retryable: false,
      }
    default:
      return {
        code: 'INVALID_URL',
        title: 'Link inválido',
        message: validation.message ?? 'O endereço informado não parece ser um link válido.',
        hint: 'Confira o endereço e cole novamente. Ex.: https://www.youtube.com/watch?v=…',
        retryable: false,
      }
  }
}

function upsertJob(list: DownloadJob[], job: DownloadJob): DownloadJob[] {
  const index = list.findIndex((item) => item.id === job.id)
  if (index === -1) return [...list, job]
  const next = list.slice()
  next[index] = job
  return next
}

function tabForError(error: AppError): { tab: SettingsTab; label: string } | null {
  if (error.code === 'COOKIES_INVALID') return { tab: 'cookies', label: 'Abrir Cookies' }
  if (error.code === 'YTDLP_MISSING' || error.code === 'FFMPEG_MISSING') return { tab: 'engine', label: 'Abrir Motor' }
  if (['LOGIN_REQUIRED', 'AGE_RESTRICTED', 'ACCESS_BLOCKED'].includes(error.code)) {
    return { tab: 'cookies', label: 'Configurar cookies' }
  }
  return null
}

export function useOndaApp() {
  const api = window.onda

  // -------------------------------------------------------------------------
  // Bootstrap e eventos do processo principal
  // -------------------------------------------------------------------------

  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [deps, setDeps] = useState<DependenciesStatus | null>(null)
  const [queue, setQueue] = useState<DownloadJob[]>([])
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [depsProgress, setDepsProgressState] = useState<DependencyProgress | null>(null)
  const [installing, setInstalling] = useState(false)
  const installingRef = useRef(false)

  useEffect(() => {
    if (!api) {
      setPhase('error')
      setLoadError('A ponte com o processo principal do Onda não está disponível. Reinicie o aplicativo.')
      return
    }
    let cancelled = false
    const unsubscribers = [
      api.onJobUpdated((job) => setQueue((prev) => upsertJob(prev, job))),
      api.onJobRemoved((jobId) => setQueue((prev) => prev.filter((item) => item.id !== jobId))),
      api.onHistoryUpdated((list) => setHistory(list)),
      api.onSettingsUpdated((updated) => setSettings(updated)),
      api.onDepsUpdated((status) => setDeps(status)),
      api.onDepsProgress((progress) => setDepsProgressState(progress)),
    ]

    api
      .bootstrap()
      .then((result) => {
        if (cancelled) return
        if (!result.ok) {
          setPhase('error')
          setLoadError(`${result.error.title}: ${result.error.message}`)
          return
        }
        const payload = result.data
        setSettings(payload.settings)
        setDeps(payload.dependencies)
        setQueue(payload.queue)
        setHistory(payload.history)
        setInfo(payload.info)
        setPhase('ready')
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setPhase('error')
        setLoadError(errorMessage(error))
      })

    return () => {
      cancelled = true
      for (const unsubscribe of unsubscribers) unsubscribe()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // -------------------------------------------------------------------------
  // Toasts
  // -------------------------------------------------------------------------

  const [toasts, setToasts] = useState<Toast[]>([])
  const toastTimers = useRef(new Map<number, number>())
  const toastSeq = useRef(0)

  const dismissToast = useCallback((id: number) => {
    const timer = toastTimers.current.get(id)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      toastTimers.current.delete(id)
    }
    setToasts((prev) => prev.filter((toast) => toast.id !== id))
  }, [])

  const pushToast = useCallback(
    (toast: Omit<Toast, 'id'>) => {
      const id = ++toastSeq.current
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }])
      const ttl = toast.kind === 'error' ? 8000 : 4800
      const timer = window.setTimeout(() => dismissToast(id), ttl)
      toastTimers.current.set(id, timer)
    },
    [dismissToast],
  )

  useEffect(() => {
    const timers = toastTimers.current
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer)
      timers.clear()
    }
  }, [])

  // -------------------------------------------------------------------------
  // Configurações, dependências e diálogos
  // -------------------------------------------------------------------------

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('engine')
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)

  const refreshDependencies = useCallback(
    async (notify = false): Promise<DependenciesStatus | null> => {
      if (!api) return null
      const result = await api.refreshDependencies()
      if (result.ok) {
        setDeps(result.data)
        if (notify) {
          pushToast({
            kind: result.data.ytDlp.available ? 'success' : 'info',
            title: 'Dependências verificadas',
            message: result.data.ytDlp.available
              ? 'yt-dlp pronto para uso.'
              : 'yt-dlp ainda não foi encontrado. Instale-o para começar.',
          })
        }
        return result.data
      }
      pushToast({ kind: 'error', title: result.error.title, message: result.error.message })
      return null
    },
    [api, pushToast],
  )

  const openSettings = useCallback(
    (tab: SettingsTab = 'downloads') => {
      setSettingsTab(tab)
      setSettingsOpen(true)
      if (tab === 'engine' && api) {
        void api.refreshDependencies().then((result) => {
          if (result.ok) setDeps(result.data)
        })
      }
    },
    [api],
  )

  const closeSettings = useCallback(() => setSettingsOpen(false), [])

  const toastAppError = useCallback(
    (error: AppError) => {
      const settingsHint = tabForError(error)
      pushToast({
        kind: 'error',
        title: error.title,
        message: error.message,
        action: settingsHint
          ? {
              label: settingsHint.label,
              run: () => openSettings(settingsHint.tab),
            }
          : undefined,
      })
    },
    [openSettings, pushToast],
  )

  const installYtDlp = useCallback(async () => {
    if (!api) return
    if (installingRef.current) return
    installingRef.current = true
    setInstalling(true)
    setDepsProgressState({ tool: 'yt-dlp', phase: 'resolving', message: 'Localizando a versão mais recente…' })
    try {
      const result = await api.installYtDlp()
      if (result.ok) {
        setDeps(result.data)
        pushToast({
          kind: 'success',
          title: 'yt-dlp instalado',
          message: `Versão ${result.data.ytDlp.version ?? 'mais recente'} pronta para uso.`,
        })
      } else {
        toastAppError(result.error)
      }
    } catch (error) {
      pushToast({ kind: 'error', title: 'Falha ao instalar o yt-dlp', message: errorMessage(error) })
    } finally {
      installingRef.current = false
      setInstalling(false)
      setDepsProgressState(null)
    }
  }, [api, pushToast, toastAppError])

  const commitSettings = useCallback(
    async (patch: SettingsPatch): Promise<ApiResult<AppSettings>> => {
      if (!api) {
        return {
          ok: false,
          error: {
            code: 'INTERNAL_ERROR',
            title: 'Aplicativo indisponível',
            message: 'A ponte com o processo principal não está disponível.',
            retryable: false,
          },
        }
      }
      const result = await api.updateSettings(patch)
      if (result.ok) setSettings(result.data)
      return result
    },
    [api],
  )

  const chooseDestination = useCallback(async () => {
    if (!api) return
    const picked = await api.chooseDirectory()
    if (!picked.ok) {
      toastAppError(picked.error)
      return
    }
    const directory = picked.data
    if (!directory || directory === settings?.downloadDir) return
    const updated = await commitSettings({ downloadDir: directory })
    if (updated.ok) {
      pushToast({ kind: 'success', title: 'Pasta de destino atualizada', message: directory })
    } else {
      toastAppError(updated.error)
    }
  }, [api, commitSettings, settings?.downloadDir, pushToast, toastAppError])

  const copyText = useCallback(
    async (text: string, successTitle = 'Copiado para a área de transferência') => {
      if (!api) return
      const result = await api.writeClipboard(text)
      if (result.ok) pushToast({ kind: 'success', title: successTitle })
      else toastAppError(result.error)
    },
    [api, pushToast, toastAppError],
  )

  // -------------------------------------------------------------------------
  // Inspeção de link e seleção de formato
  // -------------------------------------------------------------------------

  const [urlInput, setUrlInput] = useState('')
  const [inspectState, setInspectState] = useState<InspectState>(INITIAL_INSPECT)
  const [selection, setSelection] = useState<SelectionState>(fallbackSelection)
  const [enqueuing, setEnqueuing] = useState(false)
  const inspectSeq = useRef(0)
  const enqueueBusy = useRef(false)

  const liveValidation = useMemo<UrlValidation | null>(() => {
    const text = urlInput.trim()
    return text ? validateMediaUrl(text) : null
  }, [urlInput])

  const inspectUrl = useCallback(
    async (raw?: string) => {
      if (!api) return
      const target = (raw ?? '').trim()
      const validation = validateMediaUrl(target)
      if (!validation.valid || !validation.normalizedUrl) {
        inspectSeq.current += 1
        setInspectState({ status: 'error', media: null, error: validationError(validation), url: target })
        return
      }
      const seq = ++inspectSeq.current
      setInspectState({ status: 'loading', media: null, error: null, url: validation.normalizedUrl })
      try {
        const result = await api.inspect(validation.normalizedUrl)
        if (seq !== inspectSeq.current) return
        if (result.ok) {
          setInspectState({ status: 'success', media: result.data, error: null, url: validation.normalizedUrl })
          setSelection(defaultSelection(result.data, settings ?? FALLBACK_SETTINGS))
        } else {
          setInspectState({ status: 'error', media: null, error: result.error, url: validation.normalizedUrl })
          if (result.error.code === 'YTDLP_MISSING') {
            void api.refreshDependencies().then((refreshed) => {
              if (refreshed.ok) setDeps(refreshed.data)
            })
          }
        }
      } catch (error) {
        if (seq !== inspectSeq.current) return
        setInspectState({
          status: 'error',
          media: null,
          url: validation.normalizedUrl,
          error: {
            code: 'INTERNAL_ERROR',
            title: 'Erro inesperado na análise',
            message: 'Não foi possível concluir a análise do link.',
            detail: errorMessage(error),
            retryable: true,
          },
        })
      }
    },
    [api, settings],
  )

  const submitInspect = useCallback(() => {
    void inspectUrl(urlInput)
  }, [inspectUrl, urlInput])

  const retryInspect = useCallback(() => {
    const target = inspectState.url || urlInput
    if (target) {
      void inspectUrl(target)
    } else {
      void inspectUrl(urlInput)
    }
  }, [inspectState.url, inspectUrl, urlInput])

  const pasteFromClipboard = useCallback(async () => {
    if (!api) return
    const result = await api.readClipboard()
    if (!result.ok) {
      toastAppError(result.error)
      return
    }
    const text = result.data.trim()
    if (!text) {
      pushToast({ kind: 'info', title: 'A área de transferência está vazia', message: 'Copie o link de um vídeo ou faixa e tente novamente.' })
      return
    }
    const firstLine = text.split(/\r?\n/).find((line) => line.trim())?.trim() ?? text
    setUrlInput(firstLine.slice(0, 4096))
  }, [api, pushToast, toastAppError])

  const updateSelection = useCallback((patch: Partial<SelectionState>) => {
    setSelection((prev) => ({ ...prev, ...patch }))
  }, [])

  const selectionSummary: SelectionSummary | null = useMemo(
    () => (inspectState.media ? summarizeSelection(inspectState.media, selection) : null),
    [inspectState.media, selection],
  )

  const enqueue = useCallback(async () => {
    if (!api || !inspectState.media || enqueueBusy.current) return
    if (deps && !deps.ytDlp.available) {
      toastAppError({
        code: 'YTDLP_MISSING',
        title: 'yt-dlp não está instalado',
        message: 'Instale o motor de downloads para baixar este conteúdo.',
        retryable: false,
      })
      return
    }
    enqueueBusy.current = true
    setEnqueuing(true)
    try {
      const result = await api.enqueue({
        inspectionId: inspectState.media.inspectionId,
        selection: toFormatSelection(selection),
      })
      if (result.ok) {
        pushToast({
          kind: 'success',
          title: 'Download adicionado à fila',
          message: `${result.data.qualityLabel} · ${result.data.formatSummary}`,
        })
        setActivityTab('queue')
        setActivityFilter('all')
      } else {
        toastAppError(result.error)
        if (result.error.code === 'FFMPEG_MISSING' || result.error.code === 'YTDLP_MISSING') {
          void api.refreshDependencies().then((refreshed) => {
            if (refreshed.ok) setDeps(refreshed.data)
          })
        }
      }
    } catch (error) {
      pushToast({ kind: 'error', title: 'Não foi possível enfileirar', message: errorMessage(error) })
    } finally {
      enqueueBusy.current = false
      setEnqueuing(false)
    }
  }, [api, deps, inspectState.media, pushToast, selection, toastAppError])

  // -------------------------------------------------------------------------
  // Fila e histórico
  // -------------------------------------------------------------------------

  const [activityTab, setActivityTabState] = useState<ActivityTab>('queue')
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all')
  const [historyQuery, setHistoryQuery] = useState('')

  const setActivityTab = useCallback((tab: ActivityTab) => {
    setActivityTabState(tab)
    setActivityFilter((prev) => (tab === 'history' && prev === 'active' ? 'all' : prev))
  }, [])

  const runJobAction = useCallback(
    async (action: 'pause' | 'resume' | 'cancel' | 'retry', id: string) => {
      if (!api) return
      try {
        const result = await api[action](id)
        if (!result.ok) toastAppError(result.error)
      } catch (error) {
        pushToast({ kind: 'error', title: 'Ação não concluída', message: errorMessage(error) })
      }
    },
    [api, pushToast, toastAppError],
  )

  const pauseJob = useCallback((id: string) => void runJobAction('pause', id), [runJobAction])
  const resumeJob = useCallback((id: string) => void runJobAction('resume', id), [runJobAction])
  const cancelJob = useCallback((id: string) => void runJobAction('cancel', id), [runJobAction])
  const retryJob = useCallback((id: string) => void runJobAction('retry', id), [runJobAction])

  const removeJob = useCallback(
    async (id: string) => {
      if (!api) return
      const result = await api.remove(id)
      if (!result.ok) toastAppError(result.error)
    },
    [api, toastAppError],
  )

  const clearFinishedJobs = useCallback(async () => {
    if (!api) return
    const result = await api.clearFinished()
    if (!result.ok) {
      toastAppError(result.error)
      return
    }
    if (result.data.length > 0) {
      pushToast({ kind: 'info', title: `${result.data.length} ${result.data.length === 1 ? 'item removido' : 'itens removidos'} da fila` })
    }
  }, [api, pushToast, toastAppError])

  const requestClearHistory = useCallback(() => {
    setConfirm({
      title: 'Limpar todo o histórico?',
      message: 'Os registros locais de downloads serão apagados. Os arquivos já baixados no seu computador não são afetados.',
      confirmLabel: 'Limpar histórico',
      tone: 'danger',
      action: async () => {
        if (!api) return
        const result = await api.historyClear()
        if (!result.ok) toastAppError(result.error)
      },
    })
  }, [api, toastAppError])

  const closeConfirm = useCallback(() => setConfirm(null), [])

  const runConfirm = useCallback(async () => {
    if (!confirm) return
    const action = confirm.action
    setConfirm(null)
    await action()
  }, [confirm])

  const removeHistoryEntry = useCallback(
    async (id: string) => {
      if (!api) return
      const result = await api.historyRemove(id)
      if (!result.ok) toastAppError(result.error)
    },
    [api, toastAppError],
  )

  const reuseHistoryEntry = useCallback(
    (entry: HistoryEntry) => {
      setUrlInput(entry.url)
      void inspectUrl(entry.url)
    },
    [inspectUrl],
  )

  const openJobFolder = useCallback(
    async (id: string) => {
      if (!api) return
      const result = await api.openJobFolder(id)
      if (!result.ok) toastAppError(result.error)
    },
    [api, toastAppError],
  )

  const openHistoryFolder = useCallback(
    async (id: string) => {
      if (!api) return
      const result = await api.openHistoryFolder(id)
      if (!result.ok) toastAppError(result.error)
    },
    [api, toastAppError],
  )

  const openDownloadDir = useCallback(async () => {
    if (!api) return
    const result = await api.openDownloadDir()
    if (!result.ok) toastAppError(result.error)
  }, [api, toastAppError])

  const openLogs = useCallback(async () => {
    if (!api) return
    const result = await api.openLogs()
    if (!result.ok) toastAppError(result.error)
  }, [api, toastAppError])

  // Se o filtro "Cancelados" deixar de existir na aba atual, volta para "Todos".
  useEffect(() => {
    if (activityFilter !== 'cancelled') return
    const hasCancelled =
      activityTab === 'queue'
        ? queue.some((job) => job.status === 'cancelled')
        : history.some((entry) => entry.status === 'cancelled')
    if (!hasCancelled) setActivityFilter('all')
  }, [activityFilter, activityTab, queue, history])

  const filteredQueue = useMemo(() => {
    switch (activityFilter) {
      case 'active':
        return queue.filter((job) => !['completed', 'failed', 'cancelled'].includes(job.status))
      case 'completed':
        return queue.filter((job) => job.status === 'completed')
      case 'failed':
        return queue.filter((job) => job.status === 'failed')
      case 'cancelled':
        return queue.filter((job) => job.status === 'cancelled')
      default:
        return queue
    }
  }, [queue, activityFilter])

  const filteredHistory = useMemo(() => {
    const query = historyQuery.trim().toLowerCase()
    return history.filter((entry) => {
      if (activityFilter === 'completed' && entry.status !== 'completed') return false
      if (activityFilter === 'failed' && entry.status !== 'failed') return false
      if (activityFilter === 'cancelled' && entry.status !== 'cancelled') return false
      if (activityFilter === 'active') return false
      if (!query) return true
      return (
        entry.title.toLowerCase().includes(query) ||
        entry.provider.name.toLowerCase().includes(query) ||
        (entry.fileName ?? '').toLowerCase().includes(query) ||
        entry.formatSummary.toLowerCase().includes(query)
      )
    })
  }, [history, historyQuery, activityFilter])

  return {
    apiAvailable: Boolean(api),
    phase,
    loadError,
    settings,
    deps,
    depsProgress,
    installing,
    queue,
    history,
    info,

    settingsOpen,
    settingsTab,
    setSettingsTab,
    openSettings,
    closeSettings,
    commitSettings,
    installYtDlp,
    refreshDependencies,

    toasts,
    pushToast,
    dismissToast,
    toastAppError,
    copyText,

    urlInput,
    setUrlInput,
    liveValidation,
    inspectState,
    submitInspect,
    retryInspect,
    pasteFromClipboard,

    selection,
    updateSelection,
    selectionSummary,
    enqueue,
    enqueuing,

    chooseDestination,
    openDownloadDir,
    openLogs,
    openJobFolder,
    openHistoryFolder,

    activityTab,
    setActivityTab,
    activityFilter,
    setActivityFilter,
    historyQuery,
    setHistoryQuery,
    filteredQueue,
    filteredHistory,
    pauseJob,
    resumeJob,
    cancelJob,
    retryJob,
    removeJob,
    clearFinishedJobs,
    removeHistoryEntry,
    reuseHistoryEntry,
    requestClearHistory,

    confirm,
    closeConfirm,
    runConfirm,
  }
}

export type OndaApp = ReturnType<typeof useOndaApp>
