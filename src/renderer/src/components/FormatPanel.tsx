import {
  AudioLines,
  Check,
  Download,
  FileAudio,
  FileVideo,
  Film,
  HardDrive,
  LoaderCircle,
  Music,
  Subtitles,
} from 'lucide-react'
import type { MediaInfo } from '@shared/types'
import {
  AUDIO_FORMAT_EXT,
  AUDIO_FORMAT_HINTS,
  AUDIO_FORMAT_LABELS,
  AUDIO_FORMAT_ORDER,
  formatSizeLabel,
  type SelectionState,
  type SelectionSummary,
} from '../lib/selection'

interface FormatPanelProps {
  media: MediaInfo
  selection: SelectionState
  onChange(patch: Partial<SelectionState>): void
  summary: SelectionSummary | null
  onDownload(): void
  enqueuing: boolean
  canDownload: boolean
  downloadDisabledReason?: string
}

const LOSSLESS_FORMATS = new Set(['flac', 'wav'])

function audioSourceText(media: MediaInfo): { source: string; extra: string } {
  const track = media.audioTrack
  if (!track) return { source: 'melhor faixa disponível', extra: '' }
  const parts: string[] = []
  if (track.codec) parts.push(track.codec)
  if (track.bitrateKbps) parts.push(`${track.bitrateKbps} kbps`)
  if (track.channels) {
    if (track.channels >= 6) parts.push(`${track.channels} canais`)
    else if (track.channels === 2) parts.push('estéreo')
    else if (track.channels === 1) parts.push('mono')
  }
  const extra = track.languages.length > 1 ? ` · ${track.languages.length} idiomas de áudio disponíveis` : ''
  return { source: parts.length > 0 ? parts.join(' · ') : 'melhor faixa disponível', extra }
}

export function FormatPanel({
  media,
  selection,
  onChange,
  summary,
  onDownload,
  enqueuing,
  canDownload,
  downloadDisabledReason,
}: FormatPanelProps) {
  const mode = selection.mode
  const manualSubtitles = media.subtitles.filter((track) => !track.auto)
  const autoSubtitles = media.subtitles.filter((track) => track.auto)
  const { source, extra } = audioSourceText(media)
  const isLossless = LOSSLESS_FORMATS.has(selection.audioFormat)
  const downloadLabel = mode === 'video' ? 'Baixar vídeo' : 'Baixar áudio'

  return (
    <section className="card format-panel" aria-label="Escolha o formato">
      <div className="panel-head">
        <div className="panel-title">
          <h3>Formato</h3>
          <p>Escolha a qualidade e o tipo de arquivo.</p>
        </div>
        <div className="segmented" role="tablist" aria-label="Tipo de download">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'video'}
            disabled={!media.videoAvailable}
            className={`segmented-btn ${mode === 'video' ? 'is-active' : ''}`}
            onClick={() => onChange({ mode: 'video' })}
            title={media.videoAvailable ? 'Baixar vídeo' : 'Nenhum formato de vídeo disponível'}
          >
            <Film size={14} aria-hidden="true" />
            Vídeo
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'audio'}
            disabled={!media.audioAvailable}
            className={`segmented-btn ${mode === 'audio' ? 'is-active' : ''}`}
            onClick={() => onChange({ mode: 'audio' })}
            title={media.audioAvailable ? 'Extrair apenas o áudio' : 'Nenhuma faixa de áudio disponível'}
          >
            <Music size={14} aria-hidden="true" />
            Áudio
          </button>
        </div>
      </div>

      {mode === 'video' ? (
        <div className="format-section">
          <div className="section-label-row">
            <span className="section-label">Qualidade do vídeo</span>
            <span className="section-note">Tamanho estimado em {selection.container.toUpperCase()}</span>
          </div>

          {media.qualities.length > 0 ? (
            <div className="quality-grid" role="radiogroup" aria-label="Qualidade do vídeo">
              {media.qualities.map((option) => {
                const selected = selection.quality === option.id
                const bytes = selection.container === 'mp4' ? option.estimatedSizeMp4 : option.estimatedSizeMkv
                const sizeText = formatSizeLabel(bytes)
                const metaParts = [option.resolution, option.fps && option.fps > 30 ? `${Math.round(option.fps)} fps` : null].filter(
                  Boolean,
                )
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`quality-card ${selected ? 'is-selected' : ''}`}
                    onClick={() => onChange({ quality: option.id })}
                    title={option.tooltip}
                  >
                    <span className="quality-check" aria-hidden="true">
                      {selected ? <Check size={11} strokeWidth={3.2} /> : null}
                    </span>
                    <span className="quality-top">
                      <strong>{option.label}</strong>
                      <em>{option.tagline}</em>
                    </span>
                    <span className="quality-res">{metaParts.length > 0 ? metaParts.join(' · ') : 'Resolução original'}</span>
                    <span className="quality-size" title={sizeText ? 'Tamanho aproximado do arquivo final' : 'O site não informou o tamanho'}>
                      <HardDrive size={12} aria-hidden="true" />
                      {sizeText ? `~${sizeText}` : '—'}
                    </span>
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="field-empty">Nenhuma qualidade de vídeo foi encontrada para esta mídia.</p>
          )}

          <div className="options-grid">
            <div className="field">
              <span className="field-label">
                <FileVideo size={14} aria-hidden="true" />
                Contêiner
              </span>
              <div className="choice-row" role="radiogroup" aria-label="Contêiner do vídeo">
                {(['mp4', 'mkv'] as const).map((container) => {
                  const selected = selection.container === container
                  return (
                    <button
                      key={container}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`choice-card ${selected ? 'is-selected' : ''}`}
                      onClick={() => onChange({ container })}
                    >
                      <span className="choice-text">
                        <strong>{container.toUpperCase()}</strong>
                        <small>{container === 'mp4' ? 'Máxima compatibilidade' : 'Codecs avançados'}</small>
                      </span>
                      <span className="choice-radio" aria-hidden="true">
                        {selected ? <Check size={11} strokeWidth={3.2} /> : null}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="onda-subtitle-select">
                <Subtitles size={14} aria-hidden="true" />
                Legendas
              </label>
              {media.subtitles.length > 0 ? (
                <>
                  <select
                    id="onda-subtitle-select"
                    className="select"
                    value={selection.subtitleKey}
                    onChange={(event) => onChange({ subtitleKey: event.target.value })}
                  >
                    <option value="">Sem legendas</option>
                    {manualSubtitles.length > 0 ? (
                      <optgroup label="Manuais">
                        {manualSubtitles.map((track) => (
                          <option key={`m:${track.lang}`} value={`m:${track.lang}`}>
                            {track.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {autoSubtitles.length > 0 ? (
                      <optgroup label="Automáticas">
                        {autoSubtitles.map((track) => (
                          <option key={`a:${track.lang}`} value={`a:${track.lang}`}>
                            {track.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                  {selection.subtitleKey ? (
                    <div className="switch-row">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={selection.embedSubtitle}
                        aria-label="Embutir legenda no vídeo"
                        className={`switch ${selection.embedSubtitle ? 'is-on' : ''}`}
                        onClick={() => onChange({ embedSubtitle: !selection.embedSubtitle })}
                      >
                        <span className="switch-thumb" />
                      </button>
                      <span>
                        Embutir no vídeo
                        <em>{selection.embedSubtitle ? 'arquivo único' : 'legenda separada (.srt / .vtt)'}</em>
                      </span>
                    </div>
                  ) : (
                    <p className="field-hint">Opcional. Escolha uma legenda para baixar junto com o vídeo.</p>
                  )}
                </>
              ) : (
                <p className="field-empty">Esta mídia não oferece legendas.</p>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="format-section">
          <div className="section-label-row">
            <span className="section-label">Formato do áudio</span>
            <span className="section-note">Somente a faixa de áudio, convertida com ffmpeg</span>
          </div>

          {media.audioAvailable ? (
            <>
              <div className="audio-format-grid" role="radiogroup" aria-label="Formato do áudio">
                {AUDIO_FORMAT_ORDER.map((format) => {
                  const selected = selection.audioFormat === format
                  return (
                    <button
                      key={format}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`audio-format-card ${selected ? 'is-selected' : ''}`}
                      onClick={() => onChange({ audioFormat: format })}
                    >
                      <span className="audio-format-top">
                        <strong>{AUDIO_FORMAT_LABELS[format]}</strong>
                        {format === 'aac' ? <span className="fmt-ext">.m4a</span> : null}
                        <span className="choice-radio" aria-hidden="true">
                          {selected ? <Check size={10} strokeWidth={3.4} /> : null}
                        </span>
                      </span>
                      <span className="audio-format-hint">{AUDIO_FORMAT_HINTS[format]}</span>
                    </button>
                  )
                })}
              </div>

              <div className="info-strip">
                <span className="info-strip-icon" aria-hidden="true">
                  <AudioLines size={17} />
                </span>
                <div className="info-strip-text">
                  <strong>Fonte: {source}</strong>
                  <span>
                    {isLossless ? 'Convertido com ffmpeg sem perdas' : 'Convertido com ffmpeg em alta qualidade (VBR 0)'}
                    {extra} · Arquivo final: {AUDIO_FORMAT_EXT[selection.audioFormat]}
                  </span>
                </div>
              </div>
            </>
          ) : (
            <p className="field-empty">Esta mídia não possui uma faixa de áudio disponível para extração.</p>
          )}
        </div>
      )}

      <div className="format-footer">
        <div className="format-summary">
          <span className="summary-icon" aria-hidden="true">
            {mode === 'video' ? <Film size={17} /> : <FileAudio size={17} />}
          </span>
          <div className="summary-text">
            <strong>{summary?.qualityLabel ?? (mode === 'video' ? 'Vídeo' : 'Áudio')}</strong>
            <span>
              {summary?.formatSummary ?? ''}
              {summary?.sizeLabel ? ` · ~${summary.sizeLabel}` : ''}
            </span>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-accent btn-lg download-btn"
          onClick={onDownload}
          disabled={!canDownload || enqueuing}
          title={downloadDisabledReason ?? 'Adicionar à fila de downloads (Ctrl + Enter)'}
        >
          {enqueuing ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : <Download size={18} aria-hidden="true" />}
          <span>{enqueuing ? 'Adicionando…' : downloadLabel}</span>
          {!enqueuing && canDownload ? <kbd className="btn-kbd">Ctrl ↵</kbd> : null}
        </button>
      </div>
    </section>
  )
}
