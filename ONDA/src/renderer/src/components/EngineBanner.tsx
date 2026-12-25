import { CloudDownload, LoaderCircle, PackageOpen, RefreshCw, Wrench } from 'lucide-react'
import type { DependenciesStatus, DependencyProgress } from '@shared/types'

interface EngineBannerProps {
  deps: DependenciesStatus | null
  installing: boolean
  progress: DependencyProgress | null
  onInstall(): void
  onRefresh(): void
  onOpenEngine(): void
}

function progressMessage(progress: DependencyProgress | null): string {
  if (!progress) return 'Iniciando instalação…'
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

function progressPercent(progress: DependencyProgress | null): number {
  if (!progress) return 6
  if (progress.percent !== undefined) return Math.max(4, Math.min(100, progress.percent))
  if (progress.phase === 'verifying' || progress.phase === 'installing' || progress.phase === 'done') return 100
  return 8
}

export function EngineBanner({ deps, installing, progress, onInstall, onRefresh, onOpenEngine }: EngineBannerProps) {
  if (!deps) return null
  const ytMissing = !deps.ytDlp.available
  const ffMissing = !deps.ffmpeg.available
  if (!ytMissing && !ffMissing) return null

  return (
    <div className="banners">
      {ytMissing ? (
        <div className="banner banner-warn" role="status">
          <span className="banner-icon" aria-hidden="true">
            {installing ? <LoaderCircle size={17} className="spin" /> : <PackageOpen size={17} />}
          </span>
          <div className="banner-text">
            <strong>{installing ? 'Instalando o yt-dlp…' : 'Falta o motor de downloads (yt-dlp)'}</strong>
            <span>
              {installing
                ? progressMessage(progress)
                : 'O Onda baixa o binário oficial do GitHub e verifica a integridade automaticamente.'}
            </span>
            {installing ? (
              <div className="banner-progress">
                <div className="progress-track">
                  <div className="progress-fill is-amber" style={{ width: `${progressPercent(progress)}%` }} />
                </div>
                {progress?.percent !== undefined ? (
                  <span className="banner-progress-pct">{Math.round(progress.percent)}%</span>
                ) : null}
              </div>
            ) : null}
          </div>
          {!installing ? (
            <div className="banner-actions">
              <button type="button" className="btn btn-accent btn-sm" onClick={onInstall}>
                <CloudDownload size={15} aria-hidden="true" />
                Instalar yt-dlp
              </button>
              <button
                type="button"
                className="icon-btn sm"
                onClick={onRefresh}
                title="Verificar novamente"
                aria-label="Verificar dependências novamente"
              >
                <RefreshCw size={14} />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {ffMissing ? (
        <div className="banner banner-info" role="status">
          <span className="banner-icon" aria-hidden="true">
            <Wrench size={17} />
          </span>
          <div className="banner-text">
            <strong>ffmpeg não encontrado</strong>
            <span>
              Necessário para mesclar vídeo + áudio, converter para MP3 e embutir legendas. Formatos prontos em um único
              arquivo continuam funcionando.
            </span>
          </div>
          <div className="banner-actions">
            <button type="button" className="btn btn-soft btn-sm" onClick={onOpenEngine}>
              Como instalar
            </button>
            <button
              type="button"
              className="icon-btn sm"
              onClick={onRefresh}
              title="Verificar novamente"
              aria-label="Verificar dependências novamente"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
