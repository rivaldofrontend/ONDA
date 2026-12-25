import { describe, expect, it } from 'vitest'
import { DEFAULT_FILENAME_TEMPLATE, buildDownloadArgs, buildInspectArgs } from '../src/main/core/ytDlpArgs'
import { FILE_PREFIX, PROGRESS_PREFIX } from '../src/main/core/progressParser'
import type { AdapterDownloadTask, AdapterRuntime } from '../src/main/core/ytDlpArgs'
import type { DownloadPlan } from '../src/shared/types'

const runtime: AdapterRuntime = {
  ytDlpPath: 'C:\\bin\\yt-dlp.exe',
  ffmpegPath: 'C:\\bin\\ffmpeg.exe',
  cookiesFile: 'C:\\dados\\cookies.txt',
}

function makeTask(plan: DownloadPlan, overrides: Partial<AdapterDownloadTask> = {}): AdapterDownloadTask {
  return {
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    destination: 'C:\\Users\\ana\\Downloads\\Onda',
    filenameTemplate: DEFAULT_FILENAME_TEMPLATE,
    title: 'Vídeo de teste',
    plan,
    ...overrides,
  }
}

const videoMergePlan: DownloadPlan = {
  mode: 'video',
  selector: '137+140',
  needsMerge: true,
  mergeContainer: 'mp4',
  components: [],
  formatSummary: '1080p · MP4 · H.264 + AAC',
  qualityLabel: 'Melhor (1080p)',
}

const audioPlan: DownloadPlan = {
  mode: 'audio',
  selector: '251',
  needsMerge: false,
  audioFormat: 'mp3',
  components: [],
  formatSummary: 'MP3 · a partir de Opus 160 kbps',
  qualityLabel: 'MP3',
}

function valueAfter(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] : undefined
}

describe('buildInspectArgs', () => {
  it('inclui flags seguras e termina com a URL', () => {
    const args = buildInspectArgs('https://www.youtube.com/watch?v=abc', { cookiesFile: null })
    expect(args).toContain('--dump-single-json')
    expect(args).toContain('--skip-download')
    expect(args).toContain('--no-playlist')
    expect(args).toContain('--ignore-config')
    expect(args).not.toContain('--cookies')
    expect(args[args.length - 1]).toBe('https://www.youtube.com/watch?v=abc')
  })

  it('adiciona --cookies antes da URL quando configurado', () => {
    const args = buildInspectArgs('https://vimeo.com/123', { cookiesFile: 'C:\\cookies.txt' })
    expect(valueAfter(args, '--cookies')).toBe('C:\\cookies.txt')
    expect(args[args.length - 1]).toBe('https://vimeo.com/123')
    expect(args.indexOf('--cookies')).toBeLessThan(args.length - 1)
  })
})

describe('buildDownloadArgs', () => {
  it('inclui flags de progresso estruturado, retomada e caminho final', () => {
    const args = buildDownloadArgs(makeTask(videoMergePlan), runtime)
    expect(valueAfter(args, '--progress-template')).toBe(`download:${PROGRESS_PREFIX}%(progress)j`)
    expect(valueAfter(args, '--print')).toBe(`after_move:${FILE_PREFIX}%(filepath)s`)
    expect(args).toContain('--progress')
    expect(args).toContain('--continue')
    expect(args).toContain('--newline')
    expect(args).toContain('--no-playlist')
    expect(args).toContain('--ignore-config')
    expect(args).toContain('--windows-filenames')
    expect(args).toContain('--no-colors')
    expect(args).toContain('--no-simulate')
    expect(valueAfter(args, '--socket-timeout')).toBe('20')
    expect(valueAfter(args, '--retries')).toBe('10')
    expect(valueAfter(args, '--fragment-retries')).toBe('10')
  })

  it('monta plano de vídeo com mesclagem MP4, destino, template, ffmpeg, cookies e URL', () => {
    const args = buildDownloadArgs(makeTask(videoMergePlan), runtime)
    expect(valueAfter(args, '--merge-output-format')).toBe('mp4')
    expect(valueAfter(args, '-P')).toBe('C:\\Users\\ana\\Downloads\\Onda')
    expect(valueAfter(args, '-o')).toBe('%(title).100B [%(id)s].%(ext)s')
    expect(valueAfter(args, '-f')).toBe('137+140')
    expect(valueAfter(args, '--ffmpeg-location')).toBe('C:\\bin\\ffmpeg.exe')
    expect(valueAfter(args, '--cookies')).toBe('C:\\dados\\cookies.txt')
    expect(args).not.toContain('--extract-audio')
    expect(args).not.toContain('--remux-video')
    expect(args[args.length - 1]).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  })

  it('adiciona --remux-video quando o contêiner precisa ser ajustado', () => {
    const remuxPlan: DownloadPlan = { ...videoMergePlan, needsMerge: false, mergeContainer: undefined, remuxContainer: 'mkv', selector: '18' }
    const args = buildDownloadArgs(makeTask(remuxPlan), runtime)
    expect(valueAfter(args, '--remux-video')).toBe('mkv')
    expect(args).not.toContain('--merge-output-format')
  })

  it('adiciona flags de legenda (manual, automática e incorporada)', () => {
    const manual = buildDownloadArgs(
      makeTask({ ...videoMergePlan, subtitle: { lang: 'pt', auto: false, embed: true } }),
      runtime,
    )
    expect(manual).toContain('--write-subs')
    expect(manual).not.toContain('--write-auto-subs')
    expect(valueAfter(manual, '--sub-langs')).toBe('pt')
    expect(manual).toContain('--embed-subs')

    const auto = buildDownloadArgs(
      makeTask({ ...videoMergePlan, subtitle: { lang: 'en', auto: true, embed: false } }),
      runtime,
    )
    expect(auto).toContain('--write-auto-subs')
    expect(auto).not.toContain('--embed-subs')
  })

  it('monta plano de áudio com extração e conversão', () => {
    const args = buildDownloadArgs(makeTask(audioPlan), runtime)
    expect(args).toContain('--extract-audio')
    expect(valueAfter(args, '--audio-format')).toBe('mp3')
    expect(valueAfter(args, '--audio-quality')).toBe('0')
    expect(valueAfter(args, '-f')).toBe('251')
    expect(args).not.toContain('--merge-output-format')
    expect(args).not.toContain('--write-subs')
  })

  it('omite ffmpeg/cookies quando ausentes e usa template padrão se vazio', () => {
    const args = buildDownloadArgs(makeTask(audioPlan, { filenameTemplate: '' }), { ytDlpPath: 'yt-dlp' })
    expect(args).not.toContain('--ffmpeg-location')
    expect(args).not.toContain('--cookies')
    expect(valueAfter(args, '-o')).toBe(DEFAULT_FILENAME_TEMPLATE)
  })

  it('não usa shell: URL e argumentos são itens separados do array', () => {
    const url = 'https://example.com/video.mp4?x=1&y=2'
    const args = buildDownloadArgs(makeTask(videoMergePlan, { url }), runtime)
    expect(args.filter((arg) => arg === url)).toHaveLength(1)
    expect(args).not.toContain(`"${url}"`)
  })
})
