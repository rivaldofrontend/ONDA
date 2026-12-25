import { Calendar, Clock, Eye, Languages, ListVideo, MonitorPlay, Subtitles, User, Volume2 } from 'lucide-react'
import type { MediaInfo } from '@shared/types'
import { hexToRgba } from '../lib/color'
import { formatClock, formatCount, formatDay } from '../lib/format'
import { Thumbnail } from './Thumbnail'

interface PreviewCardProps {
  media: MediaInfo
}

function audioSummary(media: MediaInfo): string | null {
  const track = media.audioTrack
  if (!track) return null
  const parts: string[] = []
  if (track.codec) parts.push(track.codec)
  if (track.bitrateKbps) parts.push(`${track.bitrateKbps} kbps`)
  if (track.channels) {
    if (track.channels >= 6) parts.push(`${track.channels} canais`)
    else if (track.channels === 2) parts.push('estéreo')
    else if (track.channels === 1) parts.push('mono')
  }
  return parts.length > 0 ? parts.join(' · ') : null
}

export function PreviewCard({ media }: PreviewCardProps) {
  const uploadDate = formatDay(media.uploadDate)
  const views = media.viewCount !== undefined ? formatCount(media.viewCount) : null
  const audioLabel = audioSummary(media)
  const maxQuality = media.qualities[0]
  const mode = media.videoAvailable ? 'video' : 'audio'

  return (
    <article className="card preview-card" aria-label="Prévia da mídia">
      <div className="preview-thumb-wrap">
        <Thumbnail
          src={media.thumbnail}
          alt={`Miniatura de ${media.title}`}
          tint={media.provider.color}
          mode={mode}
          iconSize={36}
        />
        <div className="preview-thumb-overlay">
          <span
            className="glass-badge"
            style={{ color: media.provider.color, background: hexToRgba('#0a0d12', 0.72), borderColor: hexToRgba(media.provider.color, 0.32) }}
          >
            <span className="dot" style={{ background: media.provider.color }} />
            {media.provider.name}
          </span>
          {media.duration ? <span className="glass-badge is-duration">{formatClock(media.duration)}</span> : null}
        </div>
      </div>

      <div className="preview-info">
        <div className="preview-eyebrow">
          <span className="ready-tag">
            <span className="ready-dot" />
            Pronto para baixar
          </span>
          {media.uploader ? (
            <span className="preview-by" title={media.uploader}>
              <User size={13} aria-hidden="true" />
              {media.uploader}
            </span>
          ) : null}
          {uploadDate ? (
            <span className="preview-by">
              <Calendar size={13} aria-hidden="true" />
              {uploadDate}
            </span>
          ) : null}
        </div>

        <h2 className="preview-title" title={media.title}>
          {media.title}
        </h2>

        <div className="preview-meta">
          {views ? (
            <span>
              <Eye size={14} aria-hidden="true" />
              {views} visualizações
            </span>
          ) : null}
          {media.duration ? (
            <span>
              <Clock size={14} aria-hidden="true" />
              {formatClock(media.duration)}
            </span>
          ) : null}
          {media.chapterCount ? (
            <span>
              <ListVideo size={14} aria-hidden="true" />
              {media.chapterCount} capítulos
            </span>
          ) : null}
          {media.subtitles.length > 0 ? (
            <span>
              <Subtitles size={14} aria-hidden="true" />
              {media.subtitles.length} {media.subtitles.length === 1 ? 'legenda' : 'legendas'}
            </span>
          ) : null}
        </div>

        <div className="preview-chips">
          {mode === 'video' && maxQuality ? (
            <span className="chip">
              <MonitorPlay size={13} aria-hidden="true" />
              Até {maxQuality.tagline.replace(/^Até\s+/i, '')}
            </span>
          ) : null}
          {audioLabel ? (
            <span className="chip">
              <Volume2 size={13} aria-hidden="true" />
              Áudio {audioLabel}
            </span>
          ) : null}
          {media.audioTrack && media.audioTrack.languages.length > 1 ? (
            <span className="chip">
              <Languages size={13} aria-hidden="true" />
              {media.audioTrack.languages.length} idiomas de áudio
            </span>
          ) : null}
        </div>

        {media.description ? <p className="preview-description">{media.description}</p> : null}
      </div>
    </article>
  )
}
