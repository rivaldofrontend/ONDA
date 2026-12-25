import type { RefObject } from 'react'
import { ChevronDown, Clipboard, Folder, FolderOpen, Link2, LoaderCircle, ScanSearch, Settings2 } from 'lucide-react'
import type { UrlValidation } from '@shared/types'
import { hexToRgba } from '../lib/color'
import { directoryDisplay } from '../lib/format'
import { LogoMark } from './Logo'

interface TopBarProps {
  urlInput: string
  onUrlChange(value: string): void
  onSubmit(): void
  onPaste(): void
  validation: UrlValidation | null
  inspecting: boolean
  destination: string
  onChooseDestination(): void
  onOpenDestination(): void
  onOpenSettings(): void
  inputRef: RefObject<HTMLInputElement | null>
}

export function TopBar({
  urlInput,
  onUrlChange,
  onSubmit,
  onPaste,
  validation,
  inspecting,
  destination,
  onChooseDestination,
  onOpenDestination,
  onOpenSettings,
  inputRef,
}: TopBarProps) {
  const provider = validation?.valid ? validation.provider : undefined
  const destLabel = destination ? directoryDisplay(destination) : 'Destino'

  return (
    <header className="topbar">
      <div className="topbar-brand" aria-label="Onda">
        <LogoMark size={26} />
        <span className="brand-name">Onda</span>
      </div>

      <form
        className="url-form"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <div className={`url-shell ${inspecting ? 'is-loading' : ''}`}>
          <Link2 size={16} className="url-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            className="url-input"
            type="text"
            value={urlInput}
            onChange={(event) => onUrlChange(event.target.value)}
            placeholder="Cole o link do vídeo, da música ou do reel…"
            aria-label="Link da mídia"
            spellCheck={false}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            inputMode="url"
          />
          {provider ? (
            <span
              className="url-provider"
              style={{ color: provider.color, background: hexToRgba(provider.color, 0.13), borderColor: hexToRgba(provider.color, 0.25) }}
              title={`Provedor reconhecido: ${provider.name}`}
            >
              <span className="url-provider-dot" style={{ background: provider.color }} />
              {provider.name}
            </span>
          ) : null}
          <button
            type="button"
            className="icon-btn sm url-paste"
            onClick={onPaste}
            title="Colar da área de transferência"
            aria-label="Colar link da área de transferência"
          >
            <Clipboard size={15} />
          </button>
          <button type="submit" className="url-submit" disabled={inspecting} title="Analisar link (Enter)">
            {inspecting ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <ScanSearch size={15} aria-hidden="true" />}
            <span>{inspecting ? 'Analisando' : 'Analisar'}</span>
          </button>
        </div>
      </form>

      <div className="topbar-actions">
        <div className="dest-group">
          <button
            type="button"
            className="dest-btn"
            onClick={onChooseDestination}
            title={destination ? `Alterar pasta de destino\n${destination}` : 'Escolher pasta de destino'}
          >
            <Folder size={15} aria-hidden="true" />
            <span className="dest-name">{destLabel}</span>
            <ChevronDown size={13} className="dest-chev" aria-hidden="true" />
          </button>
          <span className="dest-divider" aria-hidden="true" />
          <button
            type="button"
            className="icon-btn sm dest-open"
            onClick={onOpenDestination}
            title="Abrir pasta de destino"
            aria-label="Abrir pasta de destino"
          >
            <FolderOpen size={15} />
          </button>
        </div>
        <button
          type="button"
          className="icon-btn topbar-settings"
          onClick={onOpenSettings}
          title="Configurações"
          aria-label="Abrir configurações"
        >
          <Settings2 size={17} />
        </button>
      </div>
    </header>
  )
}
