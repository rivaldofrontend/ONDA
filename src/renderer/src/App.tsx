import { useEffect, useRef, type ReactNode } from 'react'
import { LoaderCircle, RotateCcw } from 'lucide-react'
import { validateMediaUrl } from '@shared/providers'
import { ActivityPanel } from './components/ActivityPanel'
import { ConfirmDialog } from './components/ConfirmDialog'
import { EmptyState } from './components/EmptyState'
import { EngineBanner } from './components/EngineBanner'
import { FormatPanel } from './components/FormatPanel'
import { InspectingSkeleton } from './components/InspectingSkeleton'
import { InspectError } from './components/InspectError'
import { LogoMark } from './components/Logo'
import { PreviewCard } from './components/PreviewCard'
import { SettingsDialog } from './components/SettingsDialog'
import { Toasts } from './components/Toasts'
import { TopBar } from './components/TopBar'
import { useOndaApp } from './hooks/useOndaApp'

export function App() {
  const app = useOndaApp()
  const urlInputRef = useRef<HTMLInputElement>(null)
  const platform = app.info?.platform ?? 'win32'

  const { enqueue, openSettings, settingsOpen, confirm, inspectState } = app

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey)) return
      const key = event.key.toLowerCase()
      if (key === 'k') {
        if (settingsOpen || confirm) return
        event.preventDefault()
        urlInputRef.current?.focus()
        urlInputRef.current?.select()
        return
      }
      if (event.key === 'Enter') {
        if (settingsOpen || confirm || !inspectState.media) return
        event.preventDefault()
        void enqueue()
        return
      }
      if (key === ',') {
        if (confirm || app.phase !== 'ready') return
        event.preventDefault()
        openSettings('downloads')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [app.phase, confirm, enqueue, inspectState.media, openSettings, settingsOpen])

  if (app.phase === 'loading') {
    return (
      <div className={`app platform-${platform}`}>
        <div className="boot-screen">
          <LogoMark size={44} />
          <div className="boot-line">
            <LoaderCircle size={15} className="spin" aria-hidden="true" />
            <span>Preparando o Onda…</span>
          </div>
        </div>
      </div>
    )
  }

  if (app.phase === 'error' || !app.settings) {
    return (
      <div className={`app platform-${platform}`}>
        <div className="boot-screen is-error" role="alert">
          <LogoMark size={44} />
          <h1>Onda não pôde iniciar</h1>
          <p>{app.loadError ?? 'Não foi possível carregar os dados do aplicativo.'}</p>
          <button type="button" className="btn btn-accent" onClick={() => window.location.reload()}>
            <RotateCcw size={15} aria-hidden="true" />
            Recarregar interface
          </button>
        </div>
      </div>
    )
  }

  const settings = app.settings
  const ytDlpReady = Boolean(app.deps?.ytDlp.available)
  const canDownload = ytDlpReady && !app.enqueuing
  const downloadDisabledReason = !ytDlpReady
    ? app.installing
      ? 'Aguarde a instalação do yt-dlp…'
      : 'Instale o yt-dlp para baixar.'
    : undefined

  const loadingProvider =
    inspectState.status === 'loading' ? validateMediaUrl(inspectState.url).provider?.name : undefined

  let stageContent: ReactNode
  if (inspectState.status === 'loading') {
    stageContent = <InspectingSkeleton providerName={loadingProvider} />
  } else if (inspectState.status === 'error' && inspectState.error) {
    stageContent = (
      <InspectError
        error={inspectState.error}
        onRetry={app.retryInspect}
        onOpenSettings={() => app.openSettings('cookies')}
        onOpenEngine={() => app.openSettings('engine')}
      />
    )
  } else if (inspectState.status === 'success' && inspectState.media) {
    stageContent = (
      <>
        <PreviewCard media={inspectState.media} />
        <FormatPanel
          media={inspectState.media}
          selection={app.selection}
          onChange={app.updateSelection}
          summary={app.selectionSummary}
          onDownload={() => void app.enqueue()}
          enqueuing={app.enqueuing}
          canDownload={canDownload}
          downloadDisabledReason={downloadDisabledReason}
        />
      </>
    )
  } else {
    stageContent = <EmptyState />
  }

  return (
    <div className={`app platform-${platform}`}>
      <TopBar
        urlInput={app.urlInput}
        onUrlChange={app.setUrlInput}
        onSubmit={app.submitInspect}
        onPaste={() => void app.pasteFromClipboard()}
        validation={app.liveValidation}
        inspecting={inspectState.status === 'loading'}
        destination={settings.downloadDir}
        onChooseDestination={() => void app.chooseDestination()}
        onOpenDestination={() => void app.openDownloadDir()}
        onOpenSettings={() => app.openSettings('downloads')}
        inputRef={urlInputRef}
      />

      <main className="workspace">
        <EngineBanner
          deps={app.deps}
          installing={app.installing}
          progress={app.depsProgress}
          onInstall={() => void app.installYtDlp()}
          onRefresh={() => void app.refreshDependencies(true)}
          onOpenEngine={() => app.openSettings('engine')}
        />

        <div className="workspace-grid">
          <section className="stage" aria-label="Prévia e formatos">
            {stageContent}
          </section>

          <ActivityPanel
            tab={app.activityTab}
            onTabChange={app.setActivityTab}
            filter={app.activityFilter}
            onFilterChange={app.setActivityFilter}
            queue={app.queue}
            filteredQueue={app.filteredQueue}
            history={app.history}
            filteredHistory={app.filteredHistory}
            historyQuery={app.historyQuery}
            onHistoryQueryChange={app.setHistoryQuery}
            onPause={app.pauseJob}
            onResume={app.resumeJob}
            onCancel={app.cancelJob}
            onRetry={app.retryJob}
            onRemove={(id) => void app.removeJob(id)}
            onOpenJobFolder={(id) => void app.openJobFolder(id)}
            onOpenSettings={(tab) => app.openSettings(tab)}
            onClearFinished={() => void app.clearFinishedJobs()}
            onClearHistory={app.requestClearHistory}
            onRemoveHistory={(id) => void app.removeHistoryEntry(id)}
            onOpenHistoryFolder={(id) => void app.openHistoryFolder(id)}
            onReuseHistory={app.reuseHistoryEntry}
            onOpenDownloadDir={() => void app.openDownloadDir()}
          />
        </div>
      </main>

      {app.settingsOpen ? (
        <SettingsDialog
          tab={app.settingsTab}
          settings={settings}
          deps={app.deps}
          installing={app.installing}
          depsProgress={app.depsProgress}
          info={app.info}
          onTabChange={app.setSettingsTab}
          onClose={app.closeSettings}
          onSaved={() => app.pushToast({ kind: 'success', title: 'Configurações salvas' })}
          onCommit={app.commitSettings}
          onError={app.toastAppError}
          onInstall={() => void app.installYtDlp()}
          onRefreshDeps={() => app.refreshDependencies(false)}
          onOpenLogs={() => void app.openLogs()}
          onOpenDownloadDir={() => void app.openDownloadDir()}
          onCopy={(text, title) => void app.copyText(text, title)}
        />
      ) : null}

      {app.confirm ? (
        <ConfirmDialog state={app.confirm} onCancel={app.closeConfirm} onConfirm={() => void app.runConfirm()} />
      ) : null}

      <Toasts toasts={app.toasts} onDismiss={app.dismissToast} />
    </div>
  )
}
