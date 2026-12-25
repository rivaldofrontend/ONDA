import {
  AUDIO_FORMATS,
  STANDARD_HEIGHTS,
  VIDEO_CONTAINERS,
  type AudioFormatId,
  type AudioTrackInfo,
  type DownloadPlan,
  type FormatSelection,
  type MediaInfo,
  type PlanComponent,
  type ProviderInfo,
  type SubtitleTrack,
  type VideoContainer,
  type VideoQualityOption,
} from '../../shared/types'
import { fail } from './errors'

// ---------------------------------------------------------------------------
// Tipos brutos (subconjunto do JSON do yt-dlp que realmente utilizamos)
// ---------------------------------------------------------------------------

export interface RawYtDlpFormat {
  format_id?: string | number | null
  ext?: string | null
  protocol?: string | null
  width?: number | null
  height?: number | null
  fps?: number | null
  vcodec?: string | null
  acodec?: string | null
  dynamic_range?: string | null
  filesize?: number | null
  filesize_approx?: number | null
  tbr?: number | null
  abr?: number | null
  asr?: number | null
  audio_channels?: number | null
  language?: string | null
  format_note?: string | null
  has_drm?: boolean | null
  url?: string | null
}

export interface RawYtDlpInfo {
  formats?: RawYtDlpFormat[] | null
  title?: unknown
  fulltitle?: unknown
  description?: unknown
  uploader?: unknown
  channel?: unknown
  creator?: unknown
  duration?: unknown
  view_count?: unknown
  like_count?: unknown
  upload_date?: unknown
  release_date?: unknown
  thumbnail?: unknown
  thumbnails?: unknown
  webpage_url?: unknown
  original_url?: unknown
  extractor_key?: unknown
  extractor?: unknown
  is_live?: unknown
  live_status?: unknown
  chapters?: unknown
  subtitles?: unknown
  automatic_captions?: unknown
  _has_drm?: unknown
  _type?: unknown
  entries?: unknown
  [key: string]: unknown
}

export interface NormalizedFormat {
  id: string
  ext: string
  protocol?: string
  width?: number
  height?: number
  shortSide?: number
  bucket?: number
  fps?: number
  vcodec?: string
  acodec?: string
  dynamicRange?: string
  filesize?: number
  tbr?: number
  abr?: number
  audioChannels?: number
  language?: string
  formatNote?: string
  hasVideo: boolean
  hasAudio: boolean
}

export interface FormatCatalog {
  formats: NormalizedFormat[]
  videoFormats: NormalizedFormat[]
  videoOnlyFormats: NormalizedFormat[]
  audioOnlyFormats: NormalizedFormat[]
  combinedFormats: NormalizedFormat[]
  buckets: number[]
}

// ---------------------------------------------------------------------------
// Helpers numéricos e de código
// ---------------------------------------------------------------------------

const SAFE_FORMAT_ID = /^[A-Za-z0-9_.-]+$/
const AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wav', 'wma', 'aiff', 'alac'])

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function positiveNumber(value: unknown): number | undefined {
  const number = finiteNumber(value)
  return number !== undefined && number > 0 ? number : undefined
}

function nonNegativeNumber(value: unknown): number | undefined {
  const number = finiteNumber(value)
  return number !== undefined && number >= 0 ? number : undefined
}

function cleanString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text ? text : undefined
}

function cleanCodec(value: unknown): string | undefined {
  const text = cleanString(value)
  return text ? text.toLowerCase() : undefined
}

function isSdr(format: NormalizedFormat): boolean {
  if (!format.dynamicRange) return true
  return /sdr/i.test(format.dynamicRange)
}

function isProgressiveProtocol(protocol?: string): boolean {
  return !protocol || /^https?($|:)/.test(protocol)
}

export function audioBitrate(format: NormalizedFormat): number {
  if (format.abr !== undefined) return format.abr
  // Em formatos combinados, `tbr` inclui o vídeo e não representa o áudio.
  if (!format.hasVideo && format.tbr !== undefined) return format.tbr
  return 0
}

export function videoCodecLabel(vcodec?: string): string | undefined {
  if (!vcodec || vcodec === 'none') return undefined
  const base = vcodec.toLowerCase().split('.')[0]
  if (['avc1', 'h264', 'x264'].includes(base)) return 'H.264'
  if (['av01', 'av1'].includes(base)) return 'AV1'
  if (['vp09', 'vp9'].includes(base)) return 'VP9'
  if (['hev1', 'hvc1', 'hevc'].includes(base)) return 'HEVC'
  if (['vp8', 'vp08'].includes(base)) return 'VP8'
  if (base === 'mp4v') return 'MPEG-4'
  if (base === 'av1') return 'AV1'
  return vcodec.toUpperCase().slice(0, 12)
}

export function audioCodecLabel(format: Pick<NormalizedFormat, 'acodec' | 'ext'>): string | undefined {
  const base = format.acodec?.toLowerCase().split('.')[0]
  if (base) {
    if (base === 'mp4a') return 'AAC'
    if (base === 'opus') return 'Opus'
    if (base === 'vorbis') return 'Vorbis'
    if (base === 'mp3' || base === 'mp3float') return 'MP3'
    if (base === 'flac') return 'FLAC'
    if (base === 'alac') return 'ALAC'
    if (base === 'ec-3') return 'Dolby Digital Plus'
    if (base === 'ac-3') return 'Dolby Digital'
    if (base.startsWith('pcm')) return 'PCM'
    if (base === 'aac') return 'AAC'
    return format.acodec?.toUpperCase().slice(0, 14)
  }
  switch (format.ext) {
    case 'm4a':
      return 'AAC'
    case 'mp3':
      return 'MP3'
    case 'flac':
      return 'FLAC'
    case 'wav':
      return 'PCM'
    case 'opus':
    case 'ogg':
    case 'oga':
      return 'Opus'
    default:
      return undefined
  }
}

const AUDIO_FORMAT_LABELS: Record<AudioFormatId, string> = {
  mp3: 'MP3',
  aac: 'AAC (.m4a)',
  opus: 'Opus',
  flac: 'FLAC',
  wav: 'WAV',
}

export function audioFormatLabel(format: AudioFormatId): string {
  return AUDIO_FORMAT_LABELS[format] ?? format.toUpperCase()
}

export function audioFormatHint(format: AudioFormatId): string {
  switch (format) {
    case 'mp3':
      return 'Compatível com tudo'
    case 'aac':
      return 'Eficiente e leve'
    case 'opus':
      return 'Melhor compressão'
    case 'flac':
      return 'Sem perdas'
    case 'wav':
      return 'Sem compressão'
  }
}

// ---------------------------------------------------------------------------
// Normalização e catálogo
// ---------------------------------------------------------------------------

/**
 * Agrupa a resolução pelo lado curto (funciona para vídeos verticais/Shorts).
 * Valores muito próximos de resoluções padrão são encaixados nelas.
 */
export function resolutionBucket(shortSide: number): number {
  const rounded = Math.round(shortSide)
  for (const standard of STANDARD_HEIGHTS) {
    if (Math.abs(rounded - standard) <= Math.max(8, standard * 0.05)) return standard
  }
  return rounded
}

export interface BucketDescriptor {
  label: string
  tagline: string
}

export function describeBucket(bucket: number): BucketDescriptor {
  const taglines: Record<number, string> = {
    4320: '8K',
    2160: '4K',
    1440: '2K',
    1080: 'Full HD',
    720: 'HD',
    480: 'SD',
    360: 'Leve',
    240: 'Econômico',
    144: 'Mínimo',
  }
  const standard = (STANDARD_HEIGHTS as readonly number[]).includes(bucket)
  return {
    label: standard ? `${bucket}p` : `${bucket}p`,
    tagline: taglines[bucket] ?? 'Intermediária',
  }
}

export function normalizeFormats(rawFormats: RawYtDlpFormat[] | null | undefined): NormalizedFormat[] {
  if (!Array.isArray(rawFormats)) return []
  const normalized: NormalizedFormat[] = []

  for (const raw of rawFormats) {
    if (!raw || typeof raw !== 'object') continue
    if (raw.has_drm === true) continue

    const rawId = raw.format_id
    const id = rawId === null || rawId === undefined ? '' : String(rawId).trim()
    if (!id || !SAFE_FORMAT_ID.test(id)) continue

    const ext = (cleanString(raw.ext) ?? '').toLowerCase()
    const protocol = cleanString(raw.protocol)?.toLowerCase()
    const formatNote = cleanString(raw.format_note)?.toLowerCase()
    if (ext === 'mhtml' || protocol === 'mhtml' || (formatNote && formatNote.includes('storyboard'))) continue

    const vcodec = cleanCodec(raw.vcodec)
    const acodec = cleanCodec(raw.acodec)
    const vNone = vcodec === 'none'
    const aNone = acodec === 'none'

    let hasVideo: boolean
    let hasAudio: boolean
    if (vNone) {
      hasVideo = false
      hasAudio = !aNone
    } else if (vcodec) {
      hasVideo = true
      hasAudio = !aNone
    } else if (acodec && !aNone) {
      hasVideo = false
      hasAudio = true
    } else {
      // Formatos genéricos (links diretos) costumam vir sem codecs declarados.
      if (AUDIO_EXTENSIONS.has(ext)) {
        hasVideo = false
        hasAudio = true
      } else {
        hasVideo = true
        hasAudio = true
      }
    }
    if (!hasVideo && !hasAudio) continue

    const width = positiveNumber(raw.width)
    const height = positiveNumber(raw.height)
    let shortSide: number | undefined
    if (hasVideo) {
      if (width !== undefined && height !== undefined) shortSide = Math.min(width, height)
      else shortSide = height ?? width
    }

    const filesize = positiveNumber(raw.filesize) ?? positiveNumber(raw.filesize_approx)
    const tbr = nonNegativeNumber(raw.tbr)
    const abr = nonNegativeNumber(raw.abr)
    const fps = positiveNumber(raw.fps)
    const audioChannels = positiveNumber(raw.audio_channels)
    const language = cleanString(raw.language)?.toLowerCase()

    normalized.push({
      id,
      ext: ext || 'bin',
      protocol,
      width,
      height,
      shortSide,
      bucket: shortSide !== undefined ? resolutionBucket(shortSide) : undefined,
      fps,
      vcodec: vNone ? undefined : vcodec,
      acodec: aNone ? undefined : acodec,
      dynamicRange: cleanString(raw.dynamic_range),
      filesize,
      tbr,
      abr,
      audioChannels,
      language: language && language !== 'und' ? language : undefined,
      formatNote,
      hasVideo,
      hasAudio,
    })
  }

  return normalized
}

export function createCatalog(formats: NormalizedFormat[]): FormatCatalog {
  const videoFormats = formats.filter((format) => format.hasVideo)
  const videoOnlyFormats = videoFormats.filter((format) => !format.hasAudio)
  const audioOnlyFormats = formats.filter((format) => !format.hasVideo && format.hasAudio)
  const combinedFormats = videoFormats.filter((format) => format.hasAudio)
  const bucketSet = new Set<number>()
  for (const format of videoFormats) {
    if (format.bucket !== undefined) bucketSet.add(format.bucket)
  }
  const buckets = [...bucketSet].sort((a, b) => b - a)
  return { formats, videoFormats, videoOnlyFormats, audioOnlyFormats, combinedFormats, buckets }
}

// ---------------------------------------------------------------------------
// Pontuação e seleção de formatos
// ---------------------------------------------------------------------------

function videoCodecRank(vcodec: string | undefined, container: VideoContainer): number {
  const base = (vcodec ?? '').toLowerCase().split('.')[0]
  if (!base) return 0
  if (container === 'mp4') {
    if (['avc1', 'h264'].includes(base)) return 4
    if (['av01', 'av1'].includes(base)) return 3
    if (['vp09', 'vp9'].includes(base)) return 2
    if (['hev1', 'hvc1', 'hevc'].includes(base)) return 1
    return 0
  }
  if (['av01', 'av1', 'hev1', 'hvc1', 'hevc'].includes(base)) return 4
  if (['vp09', 'vp9'].includes(base)) return 3
  if (['avc1', 'h264'].includes(base)) return 2
  return 1
}

function videoScore(format: NormalizedFormat, container: VideoContainer): number {
  const resolution = format.shortSide ?? 0
  const fps = format.fps ? Math.min(format.fps, 144) : 0
  const sdrBonus = isSdr(format) ? 800 : 0
  const codecBonus = videoCodecRank(format.vcodec, container) * 60
  const knownSizeBonus = format.filesize !== undefined ? 150 : 0
  const progressiveBonus = isProgressiveProtocol(format.protocol) ? 100 : 0
  const bitrateTieBreak = Math.min((format.tbr ?? 0) / 100, 40)
  return resolution * 1_000_000 + fps * 1000 + sdrBonus + codecBonus + knownSizeBonus + progressiveBonus + bitrateTieBreak
}

function audioScore(format: NormalizedFormat, preferM4a: boolean): number {
  const drcPenalty = /drc/i.test(format.formatNote ?? '') || /drc/i.test(format.id) ? -100_000 : 0
  const bitrate = audioBitrate(format)
  const channels = format.audioChannels ?? 0
  const channelsBonus = channels >= 6 ? 300 : 0
  const isM4a = format.ext === 'm4a' || (format.acodec ?? '').startsWith('mp4a')
  const m4aBonus = preferM4a && isM4a ? 1200 : 0
  const knownSizeBonus = format.filesize !== undefined ? 50 : 0
  const progressiveBonus = isProgressiveProtocol(format.protocol) ? 40 : 0
  return drcPenalty + bitrate * 10 + channelsBonus + m4aBonus + knownSizeBonus + progressiveBonus
}

function chooseBestVideo(candidates: NormalizedFormat[], container: VideoContainer): NormalizedFormat | undefined {
  let best: NormalizedFormat | undefined
  let bestScore = -Infinity
  for (const candidate of candidates) {
    const score = videoScore(candidate, container)
    if (score > bestScore) {
      best = candidate
      bestScore = score
    }
  }
  return best
}

function chooseBestAudio(
  candidates: NormalizedFormat[],
  preferM4a: boolean,
  tieBreakByVideo = false,
): NormalizedFormat | undefined {
  let best: NormalizedFormat | undefined
  let bestScore = -Infinity
  let bestTie = -Infinity
  for (const candidate of candidates) {
    const score = audioScore(candidate, preferM4a)
    const tie = tieBreakByVideo ? videoScore(candidate, 'mkv') : 0
    if (score > bestScore || (score === bestScore && tie > bestTie)) {
      best = candidate
      bestScore = score
      bestTie = tie
    }
  }
  return best
}

// ---------------------------------------------------------------------------
// Construção de planos de download
// ---------------------------------------------------------------------------

interface ResolvedVideoParts {
  selector: string
  needsMerge: boolean
  remuxContainer?: VideoContainer
  components: PlanComponent[]
  estimatedBytes?: number
  videoFormat?: NormalizedFormat
  audioFormat?: NormalizedFormat
  combinedFormat?: NormalizedFormat
}

interface ResolvedAudioParts {
  selector: string
  components: PlanComponent[]
  estimatedBytes?: number
  source: NormalizedFormat
}

function estimateFromComponents(components: PlanComponent[]): number | undefined {
  let total = 0
  for (const component of components) {
    if (component.filesize === undefined) return undefined
    total += component.filesize
  }
  return total > 0 ? total : undefined
}

function resolveVideoParts(
  catalog: FormatCatalog,
  quality: string,
  container: VideoContainer,
): ResolvedVideoParts | null {
  const bucket = quality === 'best' ? null : Number(quality)
  if (bucket !== null && !Number.isFinite(bucket)) return null

  const videoOnlyPool =
    bucket === null
      ? catalog.videoOnlyFormats
      : catalog.videoOnlyFormats.filter((format) => format.bucket === bucket)
  const combinedPool =
    bucket === null
      ? catalog.combinedFormats
      : catalog.combinedFormats.filter((format) => format.bucket === bucket)

  if (videoOnlyPool.length === 0 && combinedPool.length === 0) return null

  const bestVideoOnly = chooseBestVideo(videoOnlyPool, container)
  const bestCombined = chooseBestVideo(combinedPool, container)
  const bestAudio = chooseBestAudio(catalog.audioOnlyFormats, container === 'mp4')

  let videoFormat: NormalizedFormat | undefined
  let audioFormat: NormalizedFormat | undefined
  let combinedFormat: NormalizedFormat | undefined

  if (bestVideoOnly && bestAudio) {
    videoFormat = bestVideoOnly
    audioFormat = bestAudio
  } else if (bestVideoOnly && !bestAudio) {
    if (bestCombined) combinedFormat = bestCombined
    else videoFormat = bestVideoOnly
  } else if (bestCombined) {
    combinedFormat = bestCombined
  }

  if (!videoFormat && !combinedFormat) return null

  const components: PlanComponent[] = []
  let selector: string
  let needsMerge = false

  if (videoFormat && audioFormat) {
    selector = `${videoFormat.id}+${audioFormat.id}`
    needsMerge = true
    components.push({ kind: 'video', formatId: videoFormat.id, ext: videoFormat.ext, filesize: videoFormat.filesize })
    components.push({ kind: 'audio', formatId: audioFormat.id, ext: audioFormat.ext, filesize: audioFormat.filesize })
  } else if (videoFormat) {
    selector = videoFormat.id
    components.push({ kind: 'video', formatId: videoFormat.id, ext: videoFormat.ext, filesize: videoFormat.filesize })
  } else {
    selector = combinedFormat!.id
    components.push({
      kind: 'combined',
      formatId: combinedFormat!.id,
      ext: combinedFormat!.ext,
      filesize: combinedFormat!.filesize,
    })
  }

  const remuxContainer =
    !needsMerge && combinedFormat && combinedFormat.ext !== container ? container : undefined

  return {
    selector,
    needsMerge,
    remuxContainer,
    components,
    estimatedBytes: estimateFromComponents(components),
    videoFormat,
    audioFormat,
    combinedFormat,
  }
}

function resolveAudioParts(catalog: FormatCatalog, _format: AudioFormatId): ResolvedAudioParts | null {
  if (catalog.audioOnlyFormats.length > 0) {
    const source = chooseBestAudio(catalog.audioOnlyFormats, false)
    if (source) {
      const components: PlanComponent[] = [
        { kind: 'audio', formatId: source.id, ext: source.ext, filesize: source.filesize },
      ]
      return { selector: source.id, components, estimatedBytes: estimateFromComponents(components), source }
    }
  }
  if (catalog.combinedFormats.length > 0) {
    const source = chooseBestAudio(catalog.combinedFormats, false, true)
    if (source) {
      const components: PlanComponent[] = [
        { kind: 'combined', formatId: source.id, ext: source.ext, filesize: source.filesize },
      ]
      return { selector: source.id, components, estimatedBytes: estimateFromComponents(components), source }
    }
  }
  return null
}

function formatResolution(format?: NormalizedFormat): string | undefined {
  if (!format?.width || !format.height) return undefined
  return `${format.width}×${format.height}`
}

function primaryVideoOf(parts: ResolvedVideoParts | null): NormalizedFormat | undefined {
  return parts?.videoFormat ?? parts?.combinedFormat
}

function buildVideoSummary(parts: ResolvedVideoParts, container: VideoContainer): string {
  const primary = primaryVideoOf(parts)
  const audio = parts.audioFormat ?? (parts.combinedFormat?.hasAudio ? parts.combinedFormat : undefined)
  const resolutionPart = primary?.bucket !== undefined ? describeBucket(primary.bucket).label : 'Original'
  const videoLabel = videoCodecLabel(primary?.vcodec) ?? 'Vídeo'
  const audioLabel = audio ? (audioCodecLabel(audio) ?? 'Áudio') : undefined
  const codecPart = audioLabel ? `${videoLabel} + ${audioLabel}` : `${videoLabel} (sem áudio)`
  return `${resolutionPart} · ${container.toUpperCase()} · ${codecPart}`
}

function buildAudioSummary(source: NormalizedFormat): string {
  const codec = audioCodecLabel(source)
  const kbps = Math.round(audioBitrate(source))
  const sourceParts = [codec, kbps > 0 ? `${kbps} kbps` : undefined].filter(Boolean)
  const sourceLabel = sourceParts.length > 0 ? sourceParts.join(' ') : 'áudio original'
  // O formato de destino já aparece em `qualityLabel`; aqui fica só a origem da conversão.
  return `A partir de ${sourceLabel}`
}

export function buildDownloadPlan(
  catalog: FormatCatalog,
  selection: FormatSelection,
  subtitleTracks: SubtitleTrack[] = [],
): DownloadPlan {
  if (selection.mode !== 'video' && selection.mode !== 'audio') {
    fail('INVALID_INPUT', 'Seleção inválida', 'O modo de download selecionado é inválido.')
  }

  if (selection.mode === 'audio') {
    if (!AUDIO_FORMATS.includes(selection.audioFormat)) {
      fail('INVALID_INPUT', 'Formato de áudio inválido', 'Escolha um formato de áudio disponível (MP3, AAC, Opus, FLAC ou WAV).')
    }
    const parts = resolveAudioParts(catalog, selection.audioFormat)
    if (!parts) {
      fail('INVALID_INPUT', 'Sem faixa de áudio', 'Esta mídia não possui uma faixa de áudio disponível para extração.', {
        hint: 'Escolha o modo Vídeo para baixar a imagem disponível.',
      })
    }
    return {
      mode: 'audio',
      selector: parts.selector,
      needsMerge: false,
      audioFormat: selection.audioFormat,
      components: parts.components,
      estimatedBytes: parts.estimatedBytes,
      formatSummary: buildAudioSummary(parts.source),
      qualityLabel: audioFormatLabel(selection.audioFormat),
    }
  }

  if (!VIDEO_CONTAINERS.includes(selection.container)) {
    fail('INVALID_INPUT', 'Contêiner inválido', 'Escolha MP4 ou MKV para o arquivo de vídeo.')
  }
  if (selection.quality !== 'best' && !/^\d{3,4}$/.test(selection.quality)) {
    fail('INVALID_INPUT', 'Qualidade inválida', 'A qualidade de vídeo selecionada é inválida.')
  }

  const parts = resolveVideoParts(catalog, selection.quality, selection.container)
  if (!parts) {
    fail('INVALID_INPUT', 'Qualidade indisponível', 'A qualidade selecionada não está disponível para esta mídia.', {
      hint: 'Atualize a prévia e escolha outra qualidade.',
    })
  }

  const primary = primaryVideoOf(parts)!
  let qualityLabel: string
  if (selection.quality === 'best') {
    qualityLabel = `Melhor (${primary.bucket !== undefined ? describeBucket(primary.bucket).label : 'original'})`
  } else {
    const descriptor = describeBucket(primary.bucket ?? Number(selection.quality))
    qualityLabel = `${descriptor.label} (${descriptor.tagline})`
  }

  let subtitle: DownloadPlan['subtitle']
  if (selection.subtitle) {
    const track = subtitleTracks.find((item) => item.lang === selection.subtitle!.lang)
    if (!track) {
      fail('INVALID_INPUT', 'Legenda indisponível', 'A legenda selecionada não está mais disponível para esta mídia.', {
        hint: 'Atualize a prévia e escolha outra legenda.',
      })
    }
    subtitle = { lang: track.lang, auto: track.auto, embed: Boolean(selection.subtitle.embed) }
  }

  return {
    mode: 'video',
    selector: parts.selector,
    needsMerge: parts.needsMerge,
    mergeContainer: parts.needsMerge ? selection.container : undefined,
    remuxContainer: parts.remuxContainer,
    components: parts.components,
    estimatedBytes: parts.estimatedBytes,
    formatSummary: buildVideoSummary(parts, selection.container),
    qualityLabel,
    subtitle,
  }
}

// ---------------------------------------------------------------------------
// Legendas
// ---------------------------------------------------------------------------

const languageDisplayNames = (() => {
  try {
    return new Intl.DisplayNames(['pt-BR'], { type: 'language' })
  } catch {
    return null
  }
})()

export function languageDisplayName(code: string): string {
  const normalized = code.replace(/_/g, '-')
  const isOriginal = /-orig$/i.test(normalized)
  const base = isOriginal ? normalized.replace(/-orig$/i, '') : normalized
  let name: string | undefined
  try {
    name = languageDisplayNames?.of(base)
  } catch {
    name = undefined
  }
  if (!name || name.toLowerCase() === base.toLowerCase()) {
    const short = base.split('-')[0]
    try {
      const shortName = languageDisplayNames?.of(short)
      if (shortName && shortName.toLowerCase() !== short.toLowerCase()) name = shortName
    } catch {
      // mantém o código
    }
  }
  const label = name && name.toLowerCase() !== base.toLowerCase() ? name : base
  const capitalized = label.charAt(0).toUpperCase() + label.slice(1)
  return isOriginal ? `${capitalized} (original)` : capitalized
}

function hasUsableCaptions(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) return false
  return value.some((item) => item && typeof item === 'object')
}

export function mapSubtitles(rawInfo: RawYtDlpInfo): SubtitleTrack[] {
  const manualMap = (rawInfo.subtitles && typeof rawInfo.subtitles === 'object' ? rawInfo.subtitles : {}) as Record<
    string,
    unknown
  >
  const autoMap = (
    rawInfo.automatic_captions && typeof rawInfo.automatic_captions === 'object' ? rawInfo.automatic_captions : {}
  ) as Record<string, unknown>

  const manualLangs = new Set<string>()
  const tracks: SubtitleTrack[] = []

  for (const [lang, list] of Object.entries(manualMap)) {
    if (!lang || lang === 'live_chat' || !hasUsableCaptions(list)) continue
    manualLangs.add(lang)
    tracks.push({ lang, label: `${languageDisplayName(lang)} · manual`, auto: false })
  }

  for (const [lang, list] of Object.entries(autoMap)) {
    if (!lang || lang === 'live_chat' || !hasUsableCaptions(list)) continue
    if (manualLangs.has(lang)) continue
    const originalBase = lang.replace(/-orig$/i, '')
    if (/-orig$/i.test(lang) && manualLangs.has(originalBase)) continue
    tracks.push({ lang, label: `${languageDisplayName(lang)} · automática`, auto: true })
  }

  const priority = (track: SubtitleTrack): number => {
    const base = track.lang.toLowerCase().split(/[-_]/)[0]
    if (base === 'pt') return 0
    if (base === 'es') return 1
    if (base === 'en') return 2
    return 3
  }

  tracks.sort((a, b) => {
    const byPriority = priority(a) - priority(b)
    if (byPriority !== 0) return byPriority
    if (a.auto !== b.auto) return a.auto ? 1 : -1
    return a.label.localeCompare(b.label, 'pt-BR')
  })

  // Garante rótulos únicos quando o Intl agrupa códigos diferentes com o mesmo nome.
  const seen = new Map<string, number>()
  return tracks.map((track) => {
    const count = seen.get(track.label) ?? 0
    seen.set(track.label, count + 1)
    return count === 0 ? track : { ...track, label: `${track.label} (${track.lang})` }
  })
}

// ---------------------------------------------------------------------------
// Metadados
// ---------------------------------------------------------------------------

export function pickRawThumbnail(rawInfo: RawYtDlpInfo): string | undefined {
  const direct = cleanString(rawInfo.thumbnail)
  if (direct) return direct
  if (!Array.isArray(rawInfo.thumbnails)) return undefined
  let best: { url: string; area: number } | undefined
  for (const item of rawInfo.thumbnails) {
    if (!item || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>
    const url = cleanString(entry.url)
    if (!url) continue
    const width = positiveNumber(entry.width) ?? 0
    const height = positiveNumber(entry.height) ?? 0
    const area = width * height
    if (!best || area > best.area) best = { url, area }
  }
  return best?.url
}

function parseUploadDate(value: unknown): string | undefined {
  const text = cleanString(value)
  if (!text) return undefined
  if (/^\d{8}$/.test(text)) return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10)
  return undefined
}

function buildAudioTrackInfo(catalog: FormatCatalog): AudioTrackInfo | undefined {
  const audioSources = [...catalog.audioOnlyFormats, ...catalog.combinedFormats].filter((format) => format.hasAudio)
  if (audioSources.length === 0) return undefined

  const preferred =
    chooseBestAudio(catalog.audioOnlyFormats, false) ??
    (catalog.combinedFormats.length > 0 ? chooseBestAudio(catalog.combinedFormats, false, true) : undefined)

  const languageSet = new Set<string>()
  let maxChannels: number | undefined
  for (const format of audioSources) {
    if (format.language) languageSet.add(format.language)
    if (format.audioChannels !== undefined) {
      maxChannels = maxChannels === undefined ? format.audioChannels : Math.max(maxChannels, format.audioChannels)
    }
  }

  const kbps = preferred ? Math.round(audioBitrate(preferred)) : 0
  return {
    codec: preferred ? audioCodecLabel(preferred) : undefined,
    bitrateKbps: kbps > 0 ? kbps : undefined,
    channels: maxChannels,
    languages: [...languageSet].sort(),
  }
}

function buildQualityOptions(catalog: FormatCatalog): VideoQualityOption[] {
  if (catalog.videoFormats.length === 0) return []

  const options: VideoQualityOption[] = []

  const bestMp4 = resolveVideoParts(catalog, 'best', 'mp4')
  const bestMkv = resolveVideoParts(catalog, 'best', 'mkv')
  const bestPrimary = primaryVideoOf(bestMp4) ?? primaryVideoOf(bestMkv)
  const maxBucket = bestPrimary?.bucket ?? catalog.buckets[0]
  const bestResolution = formatResolution(bestPrimary)
  const bestFps = bestPrimary?.fps
  const bestTooltipParts = [
    'Melhor qualidade disponível',
    bestResolution,
    bestFps && bestFps > 30 ? `${Math.round(bestFps)} fps` : undefined,
    videoCodecLabel(bestPrimary?.vcodec),
  ].filter(Boolean)

  options.push({
    id: 'best',
    label: 'Melhor',
    tagline: maxBucket !== undefined ? `Até ${describeBucket(maxBucket).label}` : 'Máxima disponível',
    bucket: null,
    resolution: bestResolution,
    fps: bestFps,
    estimatedSizeMp4: bestMp4?.estimatedBytes,
    estimatedSizeMkv: bestMkv?.estimatedBytes,
    tooltip: bestTooltipParts.join(' · '),
  })

  for (const bucket of catalog.buckets) {
    const mp4 = resolveVideoParts(catalog, String(bucket), 'mp4')
    const mkv = resolveVideoParts(catalog, String(bucket), 'mkv')
    const primary = primaryVideoOf(mp4) ?? primaryVideoOf(mkv)
    if (!primary) continue
    const descriptor = describeBucket(bucket)
    const resolution = formatResolution(primary)
    const fps = primary.fps
    const tooltipParts = [
      resolution ?? `${descriptor.label}`,
      fps && fps > 30 ? `${Math.round(fps)} fps` : undefined,
      videoCodecLabel(primary.vcodec),
    ].filter(Boolean)
    options.push({
      id: String(bucket),
      label: descriptor.label,
      tagline: descriptor.tagline,
      bucket,
      resolution,
      fps,
      estimatedSizeMp4: mp4?.estimatedBytes,
      estimatedSizeMkv: mkv?.estimatedBytes,
      tooltip: tooltipParts.join(' · '),
    })
  }

  return options
}

export interface BuildMediaInfoOptions {
  inspectionId: string
  url: string
  provider: ProviderInfo
  thumbnail?: string
  now?: string
}

export interface MappedMedia {
  media: MediaInfo
  catalog: FormatCatalog
}

/**
 * Converte o JSON bruto do yt-dlp em metadados normalizados + catálogo de formatos
 * usado internamente pelo serviço para montar planos de download.
 */
export function mapYtDlpInfo(rawInfo: RawYtDlpInfo, options: BuildMediaInfoOptions): MappedMedia {
  if (rawInfo._type === 'playlist' || (Array.isArray(rawInfo.entries) && !Array.isArray(rawInfo.formats))) {
    fail('PLAYLIST_UNSUPPORTED', 'Playlists não são suportadas', 'Este link contém uma lista de mídias.', {
      hint: 'Cole o link de um vídeo ou faixa individual.',
    })
  }

  const rawFormats = Array.isArray(rawInfo.formats) ? rawInfo.formats : []
  const drmFormats = rawFormats.filter((format) => format && format.has_drm === true).length
  const formats = normalizeFormats(rawFormats)
  const catalog = createCatalog(formats)

  if (catalog.formats.length === 0) {
    if (rawInfo._has_drm === true || drmFormats > 0) {
      fail('DRM_PROTECTED', 'Conteúdo protegido por DRM', 'Esta mídia usa proteção anticópia (DRM) e não pode ser baixada.', {
        hint: 'O Onda não contorna DRM. Escolha outro conteúdo ou uma fonte sem proteção.',
      })
    }
    fail('UNSUPPORTED_URL', 'Nenhum formato disponível', 'O extrator não encontrou formatos de vídeo ou áudio baixáveis neste link.', {
      hint: 'Confira se o link abre no navegador e se o yt-dlp está atualizado em Configurações → Motor.',
    })
  }

  const title =
    cleanString(rawInfo.title) ?? cleanString(rawInfo.fulltitle) ?? cleanString(rawInfo.description)?.slice(0, 80) ?? 'Mídia sem título'
  const uploader = cleanString(rawInfo.channel) ?? cleanString(rawInfo.uploader) ?? cleanString(rawInfo.creator)
  const descriptionRaw = cleanString(rawInfo.description)
  const description = descriptionRaw && descriptionRaw.length > 480 ? `${descriptionRaw.slice(0, 477).trimEnd()}…` : descriptionRaw
  const duration = positiveNumber(rawInfo.duration)
  const viewCount = nonNegativeNumber(rawInfo.view_count)
  const likeCount = nonNegativeNumber(rawInfo.like_count)
  const uploadDate = parseUploadDate(rawInfo.upload_date) ?? parseUploadDate(rawInfo.release_date)
  const liveStatus = cleanString(rawInfo.live_status)
  const isLive = rawInfo.is_live === true || liveStatus === 'is_live' || liveStatus === 'is_upcoming'
  const thumbnail = options.thumbnail ?? pickRawThumbnail(rawInfo)
  const webpageUrl = cleanString(rawInfo.webpage_url) ?? cleanString(rawInfo.original_url) ?? options.url
  const subtitleTracks = mapSubtitles(rawInfo)
  const qualities = buildQualityOptions(catalog)
  const audioTrack = buildAudioTrackInfo(catalog)
  const chapterCount = Array.isArray(rawInfo.chapters) && rawInfo.chapters.length > 0 ? rawInfo.chapters.length : undefined

  const videoAvailable = catalog.videoFormats.length > 0 && qualities.length > 0
  const audioAvailable = catalog.audioOnlyFormats.length > 0 || catalog.combinedFormats.length > 0

  const media: MediaInfo = {
    inspectionId: options.inspectionId,
    url: options.url,
    webpageUrl,
    title: title.slice(0, 300),
    description,
    uploader,
    duration,
    viewCount,
    likeCount,
    uploadDate,
    thumbnail,
    provider: options.provider,
    extractor: cleanString(rawInfo.extractor_key) ?? cleanString(rawInfo.extractor),
    isLive,
    videoAvailable,
    audioAvailable,
    qualities,
    audioTrack,
    subtitles: subtitleTracks,
    chapterCount,
    inspectedAt: options.now ?? new Date().toISOString(),
  }

  return { media, catalog }
}
