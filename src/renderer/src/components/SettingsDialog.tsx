import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CircleX,
  CloudDownload,
  Cookie,
  Copy,
  FileText,
  Folder,
  FolderOpen,
  Info,
  LoaderCircle,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Terminal,
  Wrench,
  X,
} from 'lucide-react'
import type {
  ApiResult,
  AppError,
  AppInfo,
  AppSettings,
  AudioFormatId,
  DependenciesStatus,
  DependencyProgress,
  SettingsPatch,
  ToolSource,
  ToolStatus,
} from '@shared/types'
import type { SettingsTab } from '../hooks/useOndaApp'
import { baseName, formatFullDate } from '../lib/format'
import { AUDIO_FORMAT_HINTS, AUDIO_FORMAT_LABELS, AUDIO_FORMAT_ORDER } from '../lib/selection'
import { LogoMark } from './Logo'

interface SettingsDialogProps {
  tab: SettingsTab
  settings: AppSettings
  deps: DependenciesStatus | null
  installing: boolean
  depsProgress: DependencyProgress | null
  info: AppInfo | null
  onTabChange(tab: SettingsTab): void
  onClose(): void
  onSaved(): void
  onCommit(patch: SettingsPatch): Promise<ApiResult<AppSettings>>
  onError(error: AppError): void
  onInstall(): void
  onRefreshDeps(): Promise<DependenciesStatus | null>
  onOpenLogs(): void
  onOpenDownloadDir(): void
  onCopy(text: string, successTitle?: string): void
}

const NAV_ITEMS: Array<{ id: SettingsTab; label: string; icon: typeof Terminal }> = [
  { id: 'engine', label: 'Motor', icon: Terminal },
  { id: 'downloads', label: 'Downloads', icon: FolderOpen },
  { id: 'cookies', label: 'Cookies', icon: Cookie },
  { id: 'about', label: 'Sobre e diagnóstico', icon: Info },
]

const QUALITY_CHOICES = ['best', '2160', '1440', '1080', '720', '480', '360', '240']

function sourceLabel(source: ToolSource | null): string {
  switch (source) {
    case 'env':
      return 'variável de ambiente'
    case 'managed':
      return 'gerenciado pelo Onda'
    case 'bundled':
      return 'embutido no aplicativo'
    case 'path':
      return 'PATH do sistema'
    default:
      return 'origem desconhecida'
  }
}

function platformLabel(platform?: string): string {
  if (platform === 'win32') return 'Windows'
  if (platform === 'darwin') return 'macOS'
  if (platform === 'linux') return 'Linux'
  return platform ?? 'Desconhecida'
}

function ffmpegCommands(platform?: string): { main: string; alt?: string; label: string } {
  if (platform === 'darwin') return { main: 'brew install ffmpeg', label: 'Homebrew' }
  if (platform === 'linux') {
    return { main: 'sudo apt install ffmpeg', alt: 'sudo dnf install ffmpeg', label: 'APT (Debian/Ubuntu)' }
  }
  return { main: 'winget install --id Gyan.FFmpeg -e', alt: 'choco install ffmpeg', label: 'Winget' }
}

function progressPercent(progress: DependencyProgress): number {
  if (progress.percent !== undefined) return Math.max(4, Math.min(100, progress.percent))
  if (progress.phase === 'verifying' || progress.phase === 'installing' || progress.phase === 'done') return 100
  return 8
}

function progressText(progress: DependencyProgress): string {
  switch (progress.phase) {
    case 'resolving':
      return progress.message ?? 'Localizando a versão mais recente…'
    case 'downloading':
      return progress.percent !== undefined
        ? `Baixando o binário oficial… ${Math.round(progress.percent)}%`
        : 'Baixando o binário oficial…'
    case 'verifying':
      return 'Verificando integridade (SHA-256)…'
    case 'installing':
      return 'Instalando binário…'
    case 'done':
      return progress.message ?? 'Instalação concluída.'
    case 'error':
      return progress.message ?? 'A instalação falhou.'
  }
}

function ToolStatusPill({ tool }: { tool: ToolStatus }) {
  return tool.available ? (
    <span className="status-pill is-ok">
      <CheckCircle2 size={12} aria-hidden="true" />
      Disponível
    </span>
  ) : (
    <span className="status-pill is-bad">
      <CircleX size={12} aria-hidden="true" />
      Não encontrado
    </span>
  )
}

export function SettingsDialog(props: SettingsDialogProps) {
  const {
    tab,
    settings,
    deps,
    installing,
    depsProgress,
    info,
    onTabChange,
    onClose,
    onSaved,
    onCommit,
    onError,
    onInstall,
    onRefreshDeps,
    onOpenLogs,
    onOpenDownloadDir,
    onCopy,
  } = props

  const [draft, setDraft] = useState<AppSettings>(settings)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<AppError | null>(null)
  const [pickingDir, setPickingDir] = useState(false)
  const [pickingCookies, setPickingCookies] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    dialogRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !saving) {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose, saving])

  const patch = useMemo<SettingsPatch>(() => {
    const changes: SettingsPatch = {}
    if (draft.downloadDir !== settings.downloadDir) changes.downloadDir = draft.downloadDir
    if (draft.cookiesFile !== settings.cookiesFile) changes.cookiesFile = draft.cookiesFile
    if (draft.maxConcurrent !== settings.maxConcurrent) changes.maxConcurrent = draft.maxConcurrent
    if (draft.defaultQuality !== settings.defaultQuality) changes.defaultQuality = draft.defaultQuality
    if (draft.defaultContainer !== settings.defaultContainer) changes.defaultContainer = draft.defaultContainer
    if (draft.defaultAudioFormat !== settings.defaultAudioFormat) changes.defaultAudioFormat = draft.defaultAudioFormat
    return changes
  }, [draft, settings])

  const dirty = Object.keys(patch).length > 0
  const depsMissing = Boolean(deps && (!deps.ytDlp.available || !deps.ffmpeg.available))

  const updateDraft = (changes: Partial<AppSettings>): void => {
    setDraft((previous) => ({ ...previous, ...changes }))
    setFormError(null)
  }

  const requestClose = (): void => {
    if (!saving) onClose()
  }

  const handleSave = async (): Promise<void> => {
    if (!dirty || saving) return
    setSaving(true)
    setFormError(null)
    try {
      const result = await onCommit(patch)
      if (result.ok) {
        onSaved()
        onClose()
      } else {
        setFormError(result.error)
      }
    } catch (error) {
      setFormError({
        code: 'INTERNAL_ERROR',
        title: 'Não foi possível salvar',
        message: error instanceof Error ? error.message : String(error),
        retryable: true,
      })
    } finally {
      setSaving(false)
    }
  }

  const selectTab = (next: SettingsTab): void => {
    onTabChange(next)
    setFormError(null)
    if (next === 'engine') void handleRefreshDeps()
  }

  const handleRefreshDeps = async (): Promise<void> => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await onRefreshDeps()
    } finally {
      setRefreshing(false)
    }
  }

  const pickDirectory = async (): Promise<void> => {
    if (pickingDir) return
    setPickingDir(true)
    try {
      const result = await window.onda.chooseDirectory()
      if (!result.ok) onError(result.error)
      else if (result.data) updateDraft({ downloadDir: result.data })
    } catch (error) {
      onError({
        code: 'INTERNAL_ERROR',
        title: 'Não foi possível escolher a pasta',
        message: error instanceof Error ? error.message : String(error),
        retryable: true,
      })
    } finally {
      setPickingDir(false)
    }
  }

  const pickCookies = async (): Promise<void> => {
    if (pickingCookies) return
    setPickingCookies(true)
    try {
      const result = await window.onda.chooseCookiesFile()
      if (!result.ok) onError(result.error)
      else if (result.data) updateDraft({ cookiesFile: result.data })
    } catch (error) {
      onError({
        code: 'INTERNAL_ERROR',
        title: 'Não foi possível abrir o seletor de arquivos',
        message: error instanceof Error ? error.message : String(error),
        retryable: true,
      })
    } finally {
      setPickingCookies(false)
    }
  }

  const qualityOptions = QUALITY_CHOICES.includes(draft.defaultQuality)
    ? QUALITY_CHOICES
    : [...QUALITY_CHOICES, draft.defaultQuality]

  // -------------------------------------------------------------------------
  // Seções
  // -------------------------------------------------------------------------

  const renderEngine = (): ReactNode => {
    const ytDlp = deps?.ytDlp
    const ffmpeg = deps?.ffmpeg
    const commands = ffmpegCommands(info?.platform)
    return (
      <section className="settings-section" aria-label="Motor">
        <div className="section-head">
          <div>
            <h3>Motor</h3>
            <p>Ferramentas que fazem o download e a conversão acontecerem.</p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => void handleRefreshDeps()}
            disabled={refreshing}
          >
            <RefreshCw size={13} className={refreshing ? 'spin' : ''} aria-hidden="true" />
            Verificar novamente
          </button>
        </div>

        <div className="tool-card">
          <span className="tool-icon" aria-hidden="true">
            <Terminal size={18} />
          </span>
          <div className="tool-info">
            <div className="tool-title">
              <strong>yt-dlp</strong>
              {ytDlp ? <ToolStatusPill tool={ytDlp} /> : null}
            </div>
            <span className="tool-meta">
              {ytDlp?.available
                ? `Versão ${ytDlp.version ?? 'desconhecida'} · ${sourceLabel(ytDlp.source)}`
                : 'Sem o yt-dlp não é possível analisar links nem baixar conteúdos.'}
            </span>
            {ytDlp?.path ? (
              <code className="tool-path" title={ytDlp.path}>
                {ytDlp.path}
              </code>
            ) : null}
          </div>
          <button type="button" className="btn btn-accent btn-sm" onClick={onInstall} disabled={installing}>
            {installing ? (
              <LoaderCircle size={14} className="spin" aria-hidden="true" />
            ) : ytDlp?.available ? (
              <RefreshCw size={14} aria-hidden="true" />
            ) : (
              <CloudDownload size={14} aria-hidden="true" />
            )}
            {installing ? 'Instalando…' : ytDlp?.available ? 'Atualizar' : 'Instalar'}
          </button>
        </div>

        {installing && depsProgress ? (
          <div className="deps-progress" role="status" aria-live="polite">
            <div className="deps-progress-head">
              <span>{progressText(depsProgress)}</span>
              {depsProgress.percent !== undefined ? <span>{Math.round(depsProgress.percent)}%</span> : null}
            </div>
            <div className="progress-track">
              <div className="progress-fill is-mint" style={{ width: `${progressPercent(depsProgress)}%` }} />
            </div>
          </div>
        ) : null}

        <p className="section-footnote">
          <ShieldCheck size={13} aria-hidden="true" />
          A instalação baixa o binário oficial do repositório yt-dlp/yt-dlp no GitHub e confere o SHA-256 quando
          disponível. Atualize antes de iniciar downloads ativos.
        </p>

        <div className="tool-card">
          <span className="tool-icon" aria-hidden="true">
            <Wrench size={18} />
          </span>
          <div className="tool-info">
            <div className="tool-title">
              <strong>ffmpeg</strong>
              {ffmpeg ? <ToolStatusPill tool={ffmpeg} /> : null}
            </div>
            <span className="tool-meta">
              {ffmpeg?.available
                ? `Versão ${ffmpeg.version ?? 'desconhecida'} · ${sourceLabel(ffmpeg.source)}`
                : 'Necessário para mesclar vídeo + áudio, converter áudio e embutir legendas.'}
            </span>
            {ffmpeg?.path ? (
              <code className="tool-path" title={ffmpeg.path}>
                {ffmpeg.path}
              </code>
            ) : null}
          </div>
        </div>

        {deps && !deps.ffmpeg.available ? (
          <div className="ffmpeg-help">
            <div className="ffmpeg-help-head">
              <Wrench size={15} aria-hidden="true" />
              <strong>Como instalar o ffmpeg no {platformLabel(info?.platform)}</strong>
            </div>
            <p>
              Abra o terminal e execute o comando abaixo. Depois, clique em <strong>Verificar novamente</strong>.
            </p>
            <div className="command-row">
              <code>{commands.main}</code>
              <button
                type="button"
                className="icon-btn sm"
                onClick={() => onCopy(commands.main, 'Comando copiado')}
                title="Copiar comando"
                aria-label="Copiar comando de instalação"
              >
                <Copy size={14} />
              </button>
            </div>
            {commands.alt ? (
              <div className="command-row is-secondary">
                <code>{commands.alt}</code>
                <button
                  type="button"
                  className="icon-btn sm"
                  onClick={() => onCopy(commands.alt as string, 'Comando copiado')}
                  title="Copiar comando alternativo"
                  aria-label="Copiar comando alternativo"
                >
                  <Copy size={14} />
                </button>
              </div>
            ) : null}
            <p className="ffmpeg-help-alt">
              Alternativa: instale manualmente e defina a variável de ambiente <code>ONDA_FFMPEG_PATH</code> apontando
              para o executável (ou coloque o ffmpeg no PATH).
            </p>
          </div>
        ) : null}

        <p className="section-footnote">
          O ffmpeg é detectado automaticamente (variável de ambiente, pasta do Onda ou PATH) e não é instalado
          automaticamente pelo aplicativo.
        </p>
        {deps?.checkedAt ? (
          <p className="section-footnote is-muted">Última verificação: {formatFullDate(deps.checkedAt)}</p>
        ) : null}
      </section>
    )
  }

  const renderDownloads = (): ReactNode => (
    <section className="settings-section" aria-label="Downloads">
      <div className="section-head">
        <div>
          <h3>Downloads</h3>
          <p>Onde salvar, quantos downloads por vez e os padrões da prévia.</p>
        </div>
      </div>

      <div className="setting-block">
        <span className="setting-label">Pasta de destino</span>
        <div className="path-picker">
          <div className="path-value" title={draft.downloadDir}>
            <Folder size={14} aria-hidden="true" />
            <span>{draft.downloadDir || 'Nenhuma pasta escolhida'}</span>
          </div>
          <button type="button" className="btn btn-soft btn-sm" onClick={() => void pickDirectory()} disabled={pickingDir}>
            {pickingDir ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <FolderOpen size={14} aria-hidden="true" />}
            Alterar…
          </button>
        </div>
        <p className="setting-hint">
          Novos downloads usam esta pasta. Itens já na fila mantêm o destino escolhido quando foram adicionados.
        </p>
      </div>

      <div className="setting-row">
        <div className="setting-block">
          <span className="setting-label">Downloads simultâneos</span>
          <div className="segmented is-wide" role="radiogroup" aria-label="Downloads simultâneos">
            {[1, 2, 3, 4].map((count) => (
              <button
                key={count}
                type="button"
                role="radio"
                aria-checked={draft.maxConcurrent === count}
                className={`segmented-btn ${draft.maxConcurrent === count ? 'is-active' : ''}`}
                onClick={() => updateDraft({ maxConcurrent: count })}
              >
                {count}
              </button>
            ))}
          </div>
          <p className="setting-hint">Mais downloads ao mesmo tempo podem dividir a velocidade da conexão.</p>
        </div>

        <div className="setting-block">
          <label className="setting-label" htmlFor="onda-default-quality">
            Qualidade padrão de vídeo
          </label>
          <select
            id="onda-default-quality"
            className="select"
            value={draft.defaultQuality}
            onChange={(event) => updateDraft({ defaultQuality: event.target.value })}
          >
            {qualityOptions.map((quality) => (
              <option key={quality} value={quality}>
                {quality === 'best' ? 'Melhor disponível' : `${quality}p`}
              </option>
            ))}
          </select>
          <p className="setting-hint">Pré-selecionada ao analisar um link, se essa qualidade existir.</p>
        </div>
      </div>

      <div className="setting-row">
        <div className="setting-block">
          <span className="setting-label">Contêiner padrão de vídeo</span>
          <div className="segmented is-wide" role="radiogroup" aria-label="Contêiner padrão de vídeo">
            {(['mp4', 'mkv'] as const).map((container) => (
              <button
                key={container}
                type="button"
                role="radio"
                aria-checked={draft.defaultContainer === container}
                className={`segmented-btn ${draft.defaultContainer === container ? 'is-active' : ''}`}
                onClick={() => updateDraft({ defaultContainer: container })}
              >
                {container.toUpperCase()}
              </button>
            ))}
          </div>
          <p className="setting-hint">MP4 é compatível com mais players; MKV aceita codecs avançados.</p>
        </div>

        <div className="setting-block">
          <label className="setting-label" htmlFor="onda-default-audio">
            Formato padrão de áudio
          </label>
          <select
            id="onda-default-audio"
            className="select"
            value={draft.defaultAudioFormat}
            onChange={(event) => updateDraft({ defaultAudioFormat: event.target.value as AudioFormatId })}
          >
            {AUDIO_FORMAT_ORDER.map((format) => (
              <option key={format} value={format}>
                {AUDIO_FORMAT_LABELS[format]} — {AUDIO_FORMAT_HINTS[format]}
              </option>
            ))}
          </select>
          <p className="setting-hint">Aplicado ao alternar para o modo Áudio na prévia.</p>
        </div>
      </div>
    </section>
  )

  const renderCookies = (): ReactNode => (
    <section className="settings-section" aria-label="Cookies">
      <div className="section-head">
        <div>
          <h3>Cookies de sessão</h3>
          <p>Use seus próprios cookies quando um site pedir login para liberar o conteúdo.</p>
        </div>
      </div>

      <div className="callout is-info">
        <Cookie size={17} aria-hidden="true" />
        <div>
          <strong>Privacidade e uso responsável</strong>
          <p>
            O arquivo fica somente no seu computador e é passado ao yt-dlp para autenticar a sua sessão. O Onda não
            contorna DRM, bloqueios regionais, anúncios ou limites de acesso.
          </p>
        </div>
      </div>

      <div className="setting-block">
        <span className="setting-label">Arquivo de cookies (formato Netscape)</span>
        {draft.cookiesFile ? (
          <div className="cookie-file">
            <span className="cookie-file-icon" aria-hidden="true">
              <FileText size={16} />
            </span>
            <div className="cookie-file-info">
              <strong>{baseName(draft.cookiesFile)}</strong>
              <code title={draft.cookiesFile}>{draft.cookiesFile}</code>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => updateDraft({ cookiesFile: null })}
              title="Desativar cookies ao salvar"
            >
              <X size={14} aria-hidden="true" />
              Remover
            </button>
          </div>
        ) : (
          <div className="cookie-empty">
            <span>Nenhum arquivo selecionado — o Onda acessa os sites sem cookies.</span>
          </div>
        )}
        <div className="cookie-actions">
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={() => void pickCookies()}
            disabled={pickingCookies}
          >
            {pickingCookies ? (
              <LoaderCircle size={14} className="spin" aria-hidden="true" />
            ) : (
              <FolderOpen size={14} aria-hidden="true" />
            )}
            Selecionar cookies.txt…
          </button>
          <span className="setting-hint">O arquivo é validado ao salvar.</span>
        </div>
      </div>

      {draft.cookiesFile !== settings.cookiesFile ? (
        <div className="callout is-warn">
          <Info size={16} aria-hidden="true" />
          <p>
            Clique em <strong>Salvar alterações</strong> para aplicar a mudança nos cookies.
          </p>
        </div>
      ) : null}

      <details className="help-details">
        <summary>Como exportar meus cookies?</summary>
        <ol>
          <li>
            No navegador em que você já está conectado ao site, use uma extensão de sua confiança que exporte cookies
            no formato Netscape (<code>cookies.txt</code>).
          </li>
          <li>Exporte apenas os cookies do site desejado e salve o arquivo .txt no computador.</li>
          <li>Clique em “Selecionar cookies.txt…”, escolha o arquivo e salve as alterações.</li>
        </ol>
        <p>Nunca compartilhe seu cookies.txt: ele equivale à sua sessão naquele site.</p>
      </details>
    </section>
  )

  const renderAbout = (): ReactNode => (
    <section className="settings-section" aria-label="Sobre e diagnóstico">
      <div className="about-card">
        <LogoMark size={44} />
        <div>
          <h3>
            Onda <span className="version-pill">v{info?.version ?? '1.0.0'}</span>
          </h3>
          <p>Um aplicativo local para baixar vídeo e áudio de múltiplas fontes, construído sobre yt-dlp e ffmpeg.</p>
        </div>
      </div>

      <div className="about-grid">
        <div className="about-row">
          <span>Plataforma</span>
          <strong>{platformLabel(info?.platform)}</strong>
        </div>
        <div className="about-row">
          <span>Dados do aplicativo</span>
          <code title={info?.userDataDir}>{info?.userDataDir ?? '—'}</code>
        </div>
        <div className="about-row">
          <span>Arquivo de log</span>
          <code title={info?.logFile}>{info?.logFile ?? '—'}</code>
        </div>
      </div>

      <div className="about-actions">
        <button type="button" className="btn btn-soft btn-sm" onClick={onOpenLogs}>
          <FileText size={14} aria-hidden="true" />
          Abrir pasta de logs
        </button>
        <button type="button" className="btn btn-soft btn-sm" onClick={onOpenDownloadDir}>
          <FolderOpen size={14} aria-hidden="true" />
          Abrir pasta de destino
        </button>
      </div>

      <div className="callout is-neutral">
        <ShieldCheck size={17} aria-hidden="true" />
        <div>
          <strong>Uso responsável</strong>
          <p>
            Baixe apenas conteúdo que você tem direito de acessar. Respeite os termos de uso, os direitos autorais e a
            privacidade de cada site e criador.
          </p>
        </div>
      </div>
    </section>
  )

  return (
    <div
      className="modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose()
      }}
    >
      <div
        ref={dialogRef}
        className="modal-card settings-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        tabIndex={-1}
      >
        <header className="settings-head">
          <div className="settings-head-title">
            <span className="settings-head-icon" aria-hidden="true">
              <Settings2 size={18} />
            </span>
            <div>
              <h2 id="settings-title">Configurações</h2>
              <p>Ajuste o motor, os downloads e a sua sessão.</p>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={requestClose} aria-label="Fechar configurações" title="Fechar (Esc)">
            <X size={17} />
          </button>
        </header>

        <div className="settings-layout">
          <nav className="settings-nav" aria-label="Seções das configurações">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`settings-nav-btn ${active ? 'is-active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => selectTab(item.id)}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>{item.label}</span>
                  {item.id === 'engine' && depsMissing ? <span className="nav-alert-dot" title="Dependência ausente" /> : null}
                </button>
              )
            })}
          </nav>

          <div className="settings-content">
            {tab === 'engine' ? renderEngine() : null}
            {tab === 'downloads' ? renderDownloads() : null}
            {tab === 'cookies' ? renderCookies() : null}
            {tab === 'about' ? renderAbout() : null}
          </div>
        </div>

        {formError ? (
          <div className="settings-error-bar" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>
              <strong>{formError.title}.</strong> {formError.message}
              {formError.hint ? ` ${formError.hint}` : ''}
            </span>
          </div>
        ) : null}

        <footer className="settings-foot">
          <span className="settings-foot-note">As alterações ficam salvas apenas neste computador.</span>
          <div className="settings-foot-actions">
            <button type="button" className="btn btn-ghost" onClick={requestClose} disabled={saving}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-accent"
              onClick={() => void handleSave()}
              disabled={!dirty || saving}
              title={!dirty ? 'Nenhuma alteração para salvar' : 'Salvar configurações'}
            >
              {saving ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}
              {saving ? 'Salvando…' : 'Salvar alterações'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}
