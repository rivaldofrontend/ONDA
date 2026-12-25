import {
  AUDIO_FORMATS,
  type AppSettings,
  type AudioFormatId,
  type FormatSelection,
  type MediaInfo,
  type VideoQualityOption,
} from '@shared/types'

export interface SelectionState {
  mode: 'video' | 'audio'
  quality: string
  container: 'mp4' | 'mkv'
  audioFormat: AudioFormatId
  /** '' = sem legenda; 'm:lang' = manual; 'a:lang' = automática. */
  subtitleKey: string
  embedSubtitle: boolean
}

export interface SelectionSummary {
  qualityLabel: string
  formatSummary: string
  estimatedBytes?: number
  sizeLabel?: string
}

export const AUDIO_FORMAT_LABELS: Record<AudioFormatId, string> = {
  mp3: 'MP3',
  aac: 'AAC',
  opus: 'Opus',
  flac: 'FLAC',
  wav: 'WAV',
}

export const AUDIO_FORMAT_EXT: Record<AudioFormatId, string> = {
  mp3: '.mp3',
  aac: '.m4a',
  opus: '.opus',
  flac: '.flac',
  wav: '.wav',
}

export const AUDIO_FORMAT_HINTS: Record<AudioFormatId, string> = {
  mp3: 'Compatível com tudo',
  aac: 'Eficiente e leve',
  opus: 'Melhor compressão',
  flac: 'Sem perdas',
  wav: 'Sem compressão',
}

export const AUDIO_FORMAT_ORDER: readonly AudioFormatId[] = AUDIO_FORMATS

export function findQuality(media: MediaInfo, qualityId: string): VideoQualityOption | undefined {
  return media.qualities.find((option) => option.id === qualityId)
}

export function defaultSelection(media: MediaInfo, settings: AppSettings): SelectionState {
  const modes: Array<'video' | 'audio'> = []
  if (media.videoAvailable) modes.push('video')
  if (media.audioAvailable) modes.push('audio')
  const mode = modes[0] ?? 'video'

  const preferredQuality =
    settings.defaultQuality !== 'best' && media.qualities.some((option) => option.id === settings.defaultQuality)
      ? settings.defaultQuality
      : 'best'

  return {
    mode,
    quality: preferredQuality,
    container: settings.defaultContainer,
    audioFormat: settings.defaultAudioFormat,
    subtitleKey: '',
    embedSubtitle: true,
  }
}

export function fallbackSelection(): SelectionState {
  return {
    mode: 'video',
    quality: 'best',
    container: 'mp4',
    audioFormat: 'mp3',
    subtitleKey: '',
    embedSubtitle: true,
  }
}

export interface ParsedSubtitleKey {
  lang: string
  auto: boolean
}

export function parseSubtitleKey(key: string): ParsedSubtitleKey | null {
  if (!key || key.length < 3 || key[1] !== ':') return null
  const auto = key[0] === 'a'
  const lang = key.slice(2)
  return lang ? { lang, auto } : null
}

export function subtitleKeyFor(lang: string, auto: boolean): string {
  return `${auto ? 'a' : 'm'}:${lang}`
}

export function toFormatSelection(selection: SelectionState): FormatSelection {
  const parsedSubtitle = selection.mode === 'video' ? parseSubtitleKey(selection.subtitleKey) : null
  return {
    mode: selection.mode,
    quality: selection.quality,
    container: selection.container,
    audioFormat: selection.audioFormat,
    subtitle: parsedSubtitle ? { lang: parsedSubtitle.lang, auto: parsedSubtitle.auto, embed: selection.embedSubtitle } : null,
  }
}

const SIZE_FORMATTER = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })

export function formatSizeLabel(bytes: number | undefined): string | undefined {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return undefined
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return index === 0 ? `${Math.round(value)} B` : `${SIZE_FORMATTER.format(value)} ${units[index]}`
}

export function summarizeSelection(media: MediaInfo, selection: SelectionState): SelectionSummary {
  if (selection.mode === 'audio') {
    const formatLabel = AUDIO_FORMAT_LABELS[selection.audioFormat]
    const sourceParts: string[] = []
    if (media.audioTrack?.codec) sourceParts.push(media.audioTrack.codec)
    if (media.audioTrack?.bitrateKbps) sourceParts.push(`${media.audioTrack.bitrateKbps} kbps`)
    const source = sourceParts.length > 0 ? sourceParts.join(' ') : 'melhor faixa disponível'
    return {
      qualityLabel: `${formatLabel}${selection.audioFormat === 'aac' ? ' (.m4a)' : ''}`,
      formatSummary: `A partir de ${source} · convertido com ffmpeg`,
    }
  }

  const option = findQuality(media, selection.quality)
  const container = selection.container.toUpperCase()
  const qualityLabel =
    selection.quality === 'best'
      ? `Melhor qualidade${option ? ` (${option.tagline.replace(/^Até\s+/i, '')})` : ''}`
      : option
        ? `${option.label} · ${option.tagline}`
        : `${selection.quality}p`
  const details: string[] = [container]
  if (option?.resolution) details.push(option.resolution)
  if (option?.fps && option.fps > 30) details.push(`${Math.round(option.fps)} fps`)
  const subtitle = parseSubtitleKey(selection.subtitleKey)
  if (subtitle) details.push(selection.embedSubtitle ? 'legenda embutida' : 'legenda separada')
  const estimatedBytes = selection.container === 'mp4' ? option?.estimatedSizeMp4 : option?.estimatedSizeMkv
  return {
    qualityLabel,
    formatSummary: details.join(' · '),
    estimatedBytes,
    sizeLabel: formatSizeLabel(estimatedBytes),
  }
}
