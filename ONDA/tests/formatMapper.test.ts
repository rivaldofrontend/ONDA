import { describe, expect, it } from 'vitest'
import {
  audioBitrate,
  audioCodecLabel,
  audioFormatHint,
  audioFormatLabel,
  buildDownloadPlan,
  createCatalog,
  describeBucket,
  languageDisplayName,
  mapSubtitles,
  mapYtDlpInfo,
  normalizeFormats,
  pickRawThumbnail,
  resolutionBucket,
  videoCodecLabel,
  type RawYtDlpFormat,
  type RawYtDlpInfo,
} from '../src/main/core/formatMapper'
import { AppErrorException } from '../src/main/core/errors'
import { PROVIDERS } from '../src/shared/providers'
import type { FormatSelection, SubtitleTrack } from '../src/shared/types'

const SAMPLE_FORMATS: RawYtDlpFormat[] = [
  { format_id: '140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 129.5, filesize: 1_000_000, language: 'en', audio_channels: 2 },
  { format_id: '251', ext: 'webm', vcodec: 'none', acodec: 'opus', abr: 160, filesize: 1_200_000, audio_channels: 2 },
  { format_id: '137', ext: 'mp4', vcodec: 'avc1.640028', acodec: 'none', width: 1920, height: 1080, fps: 30, filesize: 10_000_000 },
  { format_id: '248', ext: 'webm', vcodec: 'vp9', acodec: 'none', width: 1920, height: 1080, fps: 30, filesize: 8_000_000 },
  { format_id: '136', ext: 'mp4', vcodec: 'avc1.4d401f', acodec: 'none', width: 1280, height: 720, fps: 30, filesize: 5_000_000 },
  { format_id: '18', ext: 'mp4', vcodec: 'avc1.42001E', acodec: 'mp4a.40.2', width: 640, height: 360, filesize: 2_000_000 },
  { format_id: 'sb0', ext: 'mhtml', vcodec: 'none', acodec: 'none', format_note: 'storyboard' },
  { format_id: 'drm1', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', width: 1280, height: 720, has_drm: true },
]

const SAMPLE_INFO: RawYtDlpInfo = {
  title: 'Meu vídeo de teste',
  description: 'Descrição do vídeo de teste',
  channel: 'Canal de Testes',
  duration: 212.5,
  view_count: 1_000_000,
  like_count: 50_000,
  upload_date: '20050423',
  webpage_url: 'https://www.youtube.com/watch?v=teste123',
  extractor_key: 'Youtube',
  is_live: false,
  chapters: [{ title: 'Intro' }, { title: 'Fim' }],
  formats: SAMPLE_FORMATS,
  subtitles: {
    pt: [{ ext: 'vtt', url: 'https://example.com/pt.vtt' }],
    en: [{ ext: 'vtt', url: 'https://example.com/en.vtt' }],
    live_chat: [{ ext: 'json', url: 'https://example.com/chat.json' }],
  },
  automatic_captions: {
    pt: [{ ext: 'vtt', url: 'https://example.com/pt-auto.vtt' }],
    en: [{ ext: 'vtt', url: 'https://example.com/en-auto.vtt' }],
    es: [{ ext: 'vtt', url: 'https://example.com/es-auto.vtt' }],
    'en-orig': [{ ext: 'vtt', url: 'https://example.com/en-orig.vtt' }],
  },
}

const FIXED_NOW = '2026-01-02T03:04:05.000Z'

function mapSample(overrides: Partial<RawYtDlpInfo> = {}) {
  return mapYtDlpInfo(
    { ...SAMPLE_INFO, ...overrides },
    {
      inspectionId: 'insp-1',
      url: 'https://www.youtube.com/watch?v=teste123',
      provider: PROVIDERS.youtube,
      now: FIXED_NOW,
    },
  )
}

function selection(overrides: Partial<FormatSelection>): FormatSelection {
  return {
    mode: 'video',
    quality: 'best',
    container: 'mp4',
    audioFormat: 'mp3',
    subtitle: null,
    ...overrides,
  }
}

function expectAppError(fn: () => unknown, code: string): AppErrorException {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(AppErrorException)
    expect((error as AppErrorException).appError.code).toBe(code)
    return error as AppErrorException
  }
  expect.unreachable(`esperava erro ${code}`)
}

describe('helpers de formato', () => {
  it('resolutionBucket encaixa resoluções próximas das padrão', () => {
    expect(resolutionBucket(1080)).toBe(1080)
    expect(resolutionBucket(1078)).toBe(1080)
    expect(resolutionBucket(1070)).toBe(1080)
    expect(resolutionBucket(370)).toBe(360)
    expect(resolutionBucket(380)).toBe(380)
    expect(resolutionBucket(1000)).toBe(1000)
    expect(resolutionBucket(2160)).toBe(2160)
  })

  it('describeBucket devolve rótulo e apelido', () => {
    expect(describeBucket(1080)).toEqual({ label: '1080p', tagline: 'Full HD' })
    expect(describeBucket(2160)).toEqual({ label: '2160p', tagline: '4K' })
    expect(describeBucket(1000)).toEqual({ label: '1000p', tagline: 'Intermediária' })
  })

  it('videoCodecLabel traduz codecs conhecidos', () => {
    expect(videoCodecLabel('avc1.640028')).toBe('H.264')
    expect(videoCodecLabel('av01.0.08M.08')).toBe('AV1')
    expect(videoCodecLabel('vp09.00.40.08')).toBe('VP9')
    expect(videoCodecLabel('hev1.1.6.L93')).toBe('HEVC')
    expect(videoCodecLabel('vp8')).toBe('VP8')
    expect(videoCodecLabel('none')).toBeUndefined()
    expect(videoCodecLabel(undefined)).toBeUndefined()
  })

  it('audioCodecLabel e audioBitrate', () => {
    expect(audioCodecLabel({ acodec: 'mp4a.40.2', ext: 'm4a' })).toBe('AAC')
    expect(audioCodecLabel({ acodec: 'opus', ext: 'webm' })).toBe('Opus')
    expect(audioCodecLabel({ acodec: 'ec-3', ext: 'mp4' })).toBe('Dolby Digital Plus')
    expect(audioCodecLabel({ ext: 'm4a' })).toBe('AAC')
    expect(audioCodecLabel({ ext: 'desconhecido' })).toBeUndefined()
    const [f140] = normalizeFormats([SAMPLE_FORMATS[0]])
    expect(audioBitrate(f140)).toBe(129.5)
    const [f18] = normalizeFormats([SAMPLE_FORMATS[5]])
    expect(audioBitrate(f18)).toBe(0) // tbr de formato combinado não representa o áudio
  })

  it('rótulos e dicas de formatos de áudio', () => {
    expect(audioFormatLabel('mp3')).toBe('MP3')
    expect(audioFormatLabel('aac')).toBe('AAC (.m4a)')
    expect(audioFormatLabel('opus')).toBe('Opus')
    expect(audioFormatLabel('flac')).toBe('FLAC')
    expect(audioFormatLabel('wav')).toBe('WAV')
    expect(audioFormatHint('mp3')).toContain('Compatível')
    expect(audioFormatHint('flac')).toContain('Sem perdas')
  })
})

describe('normalizeFormats / createCatalog', () => {
  it('remove storyboards, DRM e ids inseguros', () => {
    const formats = normalizeFormats([
      ...SAMPLE_FORMATS,
      { format_id: '../malicioso', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', height: 720 },
      { format_id: 'video', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', protocol: 'mhtml' },
      { format_id: '', ext: 'mp4', vcodec: 'avc1' },
      null as unknown as RawYtDlpFormat,
    ])
    expect(formats.map((f) => f.id)).toEqual(['140', '251', '137', '248', '136', '18'])
  })

  it('classifica codecs e calcula buckets', () => {
    const formats = normalizeFormats(SAMPLE_FORMATS)
    const byId = new Map(formats.map((f) => [f.id, f]))
    expect(byId.get('140')).toMatchObject({ hasVideo: false, hasAudio: true, bucket: undefined, language: 'en' })
    expect(byId.get('137')).toMatchObject({ hasVideo: true, hasAudio: false, bucket: 1080, shortSide: 1080 })
    expect(byId.get('18')).toMatchObject({ hasVideo: true, hasAudio: true, bucket: 360, acodec: 'mp4a.40.2' })
    // vcodec/acodec "none" são normalizados para undefined
    expect(byId.get('140')?.vcodec).toBeUndefined()
    expect(byId.get('137')?.acodec).toBeUndefined()
  })

  it('aceita formatos genéricos sem codecs (links diretos) e vídeos verticais', () => {
    const formats = normalizeFormats([
      { format_id: 'direct', ext: 'mp4', width: 1080, height: 1920, url: 'https://example.com/a.mp4' },
      { format_id: 'audio', ext: 'mp3', url: 'https://example.com/a.mp3' },
    ])
    expect(formats[0]).toMatchObject({ hasVideo: true, hasAudio: true, bucket: 1080, shortSide: 1080 })
    expect(formats[1]).toMatchObject({ hasVideo: false, hasAudio: true })
  })

  it('trata entradas inválidas', () => {
    expect(normalizeFormats(null)).toEqual([])
    expect(normalizeFormats(undefined)).toEqual([])
    expect(normalizeFormats('x' as unknown as RawYtDlpFormat[])).toEqual([])
  })

  it('createCatalog separa os grupos e ordena buckets do maior para o menor', () => {
    const catalog = createCatalog(normalizeFormats(SAMPLE_FORMATS))
    expect(catalog.videoFormats.map((f) => f.id)).toEqual(['137', '248', '136', '18'])
    expect(catalog.videoOnlyFormats.map((f) => f.id)).toEqual(['137', '248', '136'])
    expect(catalog.audioOnlyFormats.map((f) => f.id)).toEqual(['140', '251'])
    expect(catalog.combinedFormats.map((f) => f.id)).toEqual(['18'])
    expect(catalog.buckets).toEqual([1080, 720, 360])
  })
})

describe('mapYtDlpInfo', () => {
  it('mapeia metadados completos', () => {
    const { media, catalog } = mapSample()
    expect(catalog.formats).toHaveLength(6)
    expect(media).toMatchObject({
      inspectionId: 'insp-1',
      url: 'https://www.youtube.com/watch?v=teste123',
      webpageUrl: 'https://www.youtube.com/watch?v=teste123',
      title: 'Meu vídeo de teste',
      description: 'Descrição do vídeo de teste',
      uploader: 'Canal de Testes',
      duration: 212.5,
      viewCount: 1_000_000,
      likeCount: 50_000,
      uploadDate: '2005-04-23',
      provider: PROVIDERS.youtube,
      extractor: 'Youtube',
      isLive: false,
      videoAvailable: true,
      audioAvailable: true,
      chapterCount: 2,
      inspectedAt: FIXED_NOW,
    })
    expect(media.qualities.map((q) => q.id)).toEqual(['best', '1080', '720', '360'])
    const best = media.qualities[0]!
    expect(best).toMatchObject({
      label: 'Melhor',
      tagline: 'Até 1080p',
      resolution: '1920×1080',
      fps: 30,
      estimatedSizeMp4: 11_000_000,
      estimatedSizeMkv: 9_200_000,
    })
    expect(media.qualities[1]).toMatchObject({
      label: '1080p',
      tagline: 'Full HD',
      resolution: '1920×1080',
      estimatedSizeMp4: 11_000_000,
      estimatedSizeMkv: 9_200_000,
    })
    expect(media.qualities[2]).toMatchObject({ id: '720', estimatedSizeMp4: 6_000_000 })
    expect(media.qualities[3]).toMatchObject({ id: '360', label: '360p', tagline: 'Leve', estimatedSizeMp4: 2_000_000 })
    expect(media.audioTrack).toMatchObject({ codec: 'Opus', bitrateKbps: 160, channels: 2, languages: ['en'] })
  })

  it('mapeia legendas manuais e automáticas sem duplicar idiomas', () => {
    const tracks = mapSubtitles(SAMPLE_INFO)
    expect(tracks.map((t) => t.lang)).toEqual(['pt', 'es', 'en'])
    expect(tracks[0]).toMatchObject({ lang: 'pt', auto: false })
    expect(tracks[0]!.label).toContain('manual')
    expect(tracks[1]).toMatchObject({ lang: 'es', auto: true })
    expect(tracks[1]!.label).toContain('automática')
    expect(tracks[2]).toMatchObject({ lang: 'en', auto: false })
    expect(tracks.some((t) => t.lang === 'live_chat')).toBe(false)
  })

  it('ignora listas de legendas vazias ou inválidas', () => {
    const tracks = mapSubtitles({
      subtitles: { pt: [], en: 'x', fr: [{ ext: 'vtt' }] },
      automatic_captions: { de: [{}] },
    })
    expect(tracks.map((t) => t.lang).sort()).toEqual(['de', 'fr'])
  })

  it('languageDisplayName traduz códigos e trata sufixo -orig', () => {
    expect(languageDisplayName('pt')).toBe('Português')
    expect(languageDisplayName('pt-BR')).toBe('Português (Brasil)')
    expect(languageDisplayName('en-orig')).toBe('Inglês (original)')
    expect(languageDisplayName('xx-zz')).toBeTruthy()
  })

  it('escolhe miniatura direta ou a maior da lista', () => {
    expect(pickRawThumbnail({ thumbnail: 'https://img/direct.jpg', thumbnails: [{ url: 'https://img/x.jpg', width: 10, height: 10 }] })).toBe(
      'https://img/direct.jpg',
    )
    expect(
      pickRawThumbnail({
        thumbnails: [
          { url: 'https://img/small.jpg', width: 320, height: 180 },
          { url: 'https://img/large.jpg', width: 1280, height: 720 },
          { url: 'https://img/mid.jpg', width: 640, height: 360 },
        ],
      }),
    ).toBe('https://img/large.jpg')
    expect(pickRawThumbnail({})).toBeUndefined()
  })

  it('aplica fallbacks de título, descrição e datas', () => {
    const longDescription = 'x'.repeat(600)
    const { media } = mapSample({
      title: undefined,
      fulltitle: undefined,
      description: longDescription,
      channel: undefined,
      uploader: undefined,
      creator: 'Criador',
      upload_date: '2024-05-06T00:00:00',
      webpage_url: undefined,
      original_url: 'https://original.example.com/v',
    })
    expect(media.title.length).toBeLessThanOrEqual(300)
    expect(media.uploader).toBe('Criador')
    expect(media.description?.length).toBeLessThanOrEqual(480)
    expect(media.description?.endsWith('…')).toBe(true)
    expect(media.uploadDate).toBe('2024-05-06')
    expect(media.webpageUrl).toBe('https://original.example.com/v')

    const empty = mapSample({ title: undefined, fulltitle: undefined, description: undefined })
    expect(empty.media.title).toBe('Mídia sem título')
  })

  it('detecta transmissão ao vivo e estreia agendada', () => {
    expect(mapSample({ is_live: true }).media.isLive).toBe(true)
    expect(mapSample({ live_status: 'is_live' }).media.isLive).toBe(true)
    expect(mapSample({ live_status: 'is_upcoming' }).media.isLive).toBe(true)
    expect(mapSample({ live_status: 'was_live' }).media.isLive).toBe(false)
  })

  it('usa miniatura em cache fornecida nas opções', () => {
    const { media } = mapYtDlpInfo(
      { ...SAMPLE_INFO, thumbnail: 'https://img/original.jpg' },
      {
        inspectionId: 'i',
        url: 'https://www.youtube.com/watch?v=teste123',
        provider: PROVIDERS.youtube,
        thumbnail: 'onda-thumb://cache/abc.jpg',
        now: FIXED_NOW,
      },
    )
    expect(media.thumbnail).toBe('onda-thumb://cache/abc.jpg')
  })

  it('rejeita playlists, DRM e mídia sem formatos', () => {
    expectAppError(() => mapSample({ _type: 'playlist', formats: undefined }), 'PLAYLIST_UNSUPPORTED')
    expectAppError(
      () => mapSample({ formats: [{ format_id: 'x', ext: 'mp4', has_drm: true }], _has_drm: true }),
      'DRM_PROTECTED',
    )
    expectAppError(() => mapSample({ formats: [] }), 'UNSUPPORTED_URL')
    expectAppError(() => mapSample({ formats: undefined }), 'UNSUPPORTED_URL')
  })

  it('mídia somente áudio não oferece vídeo', () => {
    const { media } = mapSample({ formats: [SAMPLE_FORMATS[0], SAMPLE_FORMATS[1]] })
    expect(media.videoAvailable).toBe(false)
    expect(media.qualities).toEqual([])
    expect(media.audioAvailable).toBe(true)
  })
})

describe('buildDownloadPlan', () => {
  const { catalog, media } = mapSample()

  it('vídeo melhor qualidade em MP4: vídeo H.264 + áudio AAC com mesclagem', () => {
    const plan = buildDownloadPlan(catalog, selection({ quality: 'best', container: 'mp4' }), media.subtitles)
    expect(plan.mode).toBe('video')
    expect(plan.selector).toBe('137+140')
    expect(plan.needsMerge).toBe(true)
    expect(plan.mergeContainer).toBe('mp4')
    expect(plan.remuxContainer).toBeUndefined()
    expect(plan.estimatedBytes).toBe(11_000_000)
    expect(plan.components).toEqual([
      { kind: 'video', formatId: '137', ext: 'mp4', filesize: 10_000_000 },
      { kind: 'audio', formatId: '140', ext: 'm4a', filesize: 1_000_000 },
    ])
    expect(plan.formatSummary).toBe('1080p · MP4 · H.264 + AAC')
    expect(plan.qualityLabel).toBe('Melhor (1080p)')
    expect(plan.audioFormat).toBeUndefined()
    expect(plan.subtitle).toBeUndefined()
  })

  it('vídeo melhor qualidade em MKV: prefere VP9 + Opus', () => {
    const plan = buildDownloadPlan(catalog, selection({ quality: 'best', container: 'mkv' }), media.subtitles)
    expect(plan.selector).toBe('248+251')
    expect(plan.needsMerge).toBe(true)
    expect(plan.mergeContainer).toBe('mkv')
    expect(plan.estimatedBytes).toBe(9_200_000)
    expect(plan.formatSummary).toBe('1080p · MKV · VP9 + Opus')
  })

  it('respeita a qualidade escolhida', () => {
    const plan = buildDownloadPlan(catalog, selection({ quality: '720', container: 'mp4' }), media.subtitles)
    expect(plan.selector).toBe('136+140')
    expect(plan.qualityLabel).toBe('720p (HD)')
    expect(plan.formatSummary).toBe('720p · MP4 · H.264 + AAC')
    expect(plan.estimatedBytes).toBe(6_000_000)
  })

  it('usa formato combinado quando não há vídeo separado, com remux quando necessário', () => {
    const mp4 = buildDownloadPlan(catalog, selection({ quality: '360', container: 'mp4' }), media.subtitles)
    expect(mp4.selector).toBe('18')
    expect(mp4.needsMerge).toBe(false)
    expect(mp4.mergeContainer).toBeUndefined()
    expect(mp4.remuxContainer).toBeUndefined()
    expect(mp4.components).toEqual([{ kind: 'combined', formatId: '18', ext: 'mp4', filesize: 2_000_000 }])
    expect(mp4.formatSummary).toBe('360p · MP4 · H.264 + AAC')
    expect(mp4.qualityLabel).toBe('360p (Leve)')

    const mkv = buildDownloadPlan(catalog, selection({ quality: '360', container: 'mkv' }), media.subtitles)
    expect(mkv.selector).toBe('18')
    expect(mkv.needsMerge).toBe(false)
    expect(mkv.remuxContainer).toBe('mkv')
    expect(mkv.formatSummary).toBe('360p · MKV · H.264 + AAC')
  })

  it('modo áudio escolhe a melhor faixa e extrai no formato pedido', () => {
    const mp3 = buildDownloadPlan(catalog, selection({ mode: 'audio', audioFormat: 'mp3' }), media.subtitles)
    expect(mp3.mode).toBe('audio')
    expect(mp3.selector).toBe('251')
    expect(mp3.needsMerge).toBe(false)
    expect(mp3.audioFormat).toBe('mp3')
    expect(mp3.components).toEqual([{ kind: 'audio', formatId: '251', ext: 'webm', filesize: 1_200_000 }])
    expect(mp3.formatSummary).toBe('A partir de Opus 160 kbps')
    expect(mp3.qualityLabel).toBe('MP3')

    const flac = buildDownloadPlan(catalog, selection({ mode: 'audio', audioFormat: 'flac' }), media.subtitles)
    expect(flac.audioFormat).toBe('flac')
    expect(flac.qualityLabel).toBe('FLAC')
    expect(flac.formatSummary).toBe('A partir de Opus 160 kbps')

    const aac = buildDownloadPlan(catalog, selection({ mode: 'audio', audioFormat: 'aac' }), media.subtitles)
    expect(aac.qualityLabel).toBe('AAC (.m4a)')
    expect(aac.formatSummary).toBe('A partir de Opus 160 kbps')
  })

  it('modo áudio usa formato combinado quando não há faixa somente áudio', () => {
    const combinedOnly = createCatalog(normalizeFormats([SAMPLE_FORMATS[5]]))
    const plan = buildDownloadPlan(combinedOnly, selection({ mode: 'audio', audioFormat: 'mp3' }))
    expect(plan.selector).toBe('18')
    expect(plan.components[0]).toMatchObject({ kind: 'combined', formatId: '18' })
    expect(plan.formatSummary).toMatch(/^A partir de AAC/)
    expect(plan.qualityLabel).toBe('MP3')
  })

  it('modo áudio falha quando não há áudio disponível', () => {
    const videoOnly = createCatalog(normalizeFormats([SAMPLE_FORMATS[2], SAMPLE_FORMATS[3]]))
    const error = expectAppError(() => buildDownloadPlan(videoOnly, selection({ mode: 'audio', audioFormat: 'mp3' })), 'INVALID_INPUT')
    expect(error.appError.title).toBe('Sem faixa de áudio')
  })

  it('valida entradas inválidas', () => {
    expectAppError(
      () => buildDownloadPlan(catalog, { ...selection({}), mode: 'outro' as 'video' }),
      'INVALID_INPUT',
    )
    expectAppError(
      () => buildDownloadPlan(catalog, selection({ mode: 'audio', audioFormat: 'ogg' as 'mp3' })),
      'INVALID_INPUT',
    )
    expectAppError(() => buildDownloadPlan(catalog, selection({ container: 'avi' as 'mp4' })), 'INVALID_INPUT')
    expectAppError(() => buildDownloadPlan(catalog, selection({ quality: 'muito-boa' })), 'INVALID_INPUT')
    const unavailable = expectAppError(() => buildDownloadPlan(catalog, selection({ quality: '999' })), 'INVALID_INPUT')
    expect(unavailable.appError.title).toBe('Qualidade indisponível')
  })

  it('valida e anexa legenda selecionada', () => {
    const plan = buildDownloadPlan(
      catalog,
      selection({ quality: '720', subtitle: { lang: 'pt', auto: false, embed: true } }),
      media.subtitles,
    )
    expect(plan.subtitle).toEqual({ lang: 'pt', auto: false, embed: true })

    const tracks: SubtitleTrack[] = [{ lang: 'en', label: 'Inglês · automática', auto: true }]
    const auto = buildDownloadPlan(catalog, selection({ subtitle: { lang: 'en', auto: false, embed: false } }), tracks)
    expect(auto.subtitle).toEqual({ lang: 'en', auto: true, embed: false })

    const missing = expectAppError(
      () => buildDownloadPlan(catalog, selection({ subtitle: { lang: 'fr', auto: false, embed: true } }), media.subtitles),
      'INVALID_INPUT',
    )
    expect(missing.appError.title).toBe('Legenda indisponível')
  })

  it('omite estimativa quando algum componente não tem tamanho conhecido', () => {
    const partial = createCatalog(
      normalizeFormats([
        { format_id: '137', ext: 'mp4', vcodec: 'avc1', acodec: 'none', width: 1920, height: 1080, filesize: 10_000_000 },
        { format_id: '140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a', abr: 128 },
      ]),
    )
    const plan = buildDownloadPlan(partial, selection({ quality: 'best', container: 'mp4' }))
    expect(plan.selector).toBe('137+140')
    expect(plan.estimatedBytes).toBeUndefined()
  })

  it('vídeo sem faixa de áudio separada nem combinada gera plano sem áudio', () => {
    const silent = createCatalog(
      normalizeFormats([{ format_id: '137', ext: 'mp4', vcodec: 'avc1', acodec: 'none', width: 1920, height: 1080 }]),
    )
    const plan = buildDownloadPlan(silent, selection({ quality: 'best', container: 'mp4' }))
    expect(plan.selector).toBe('137')
    expect(plan.needsMerge).toBe(false)
    expect(plan.formatSummary).toBe('1080p · MP4 · H.264 (sem áudio)')
    expect(plan.qualityLabel).toBe('Melhor (1080p)')
  })
})
