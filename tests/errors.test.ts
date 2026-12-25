import { describe, expect, it } from 'vitest'
import {
  AppErrorException,
  appError,
  classifyToolError,
  fail,
  sanitizeDiagnostic,
  toAppError,
} from '../src/main/core/errors'

describe('appError / fail', () => {
  it('define retryable padrão conforme o código', () => {
    expect(appError('NETWORK_ERROR', 't', 'm').retryable).toBe(true)
    expect(appError('TIMEOUT', 't', 'm').retryable).toBe(true)
    expect(appError('DRM_PROTECTED', 't', 'm').retryable).toBe(false)
    expect(appError('YTDLP_MISSING', 't', 'm').retryable).toBe(false)
  })

  it('permite sobrescrever retryable e anexar dica/detalhe', () => {
    const err = appError('DRM_PROTECTED', 't', 'm', { retryable: true, hint: 'dica', detail: 'det' })
    expect(err).toEqual({ code: 'DRM_PROTECTED', title: 't', message: 'm', hint: 'dica', detail: 'det', retryable: true })
  })

  it('fail lança AppErrorException com o AppError', () => {
    try {
      fail('INVALID_INPUT', 'Título', 'Mensagem', { hint: 'Dica' })
      expect.unreachable('deveria ter lançado')
    } catch (error) {
      expect(error).toBeInstanceOf(AppErrorException)
      const appErr = (error as AppErrorException).appError
      expect(appErr.code).toBe('INVALID_INPUT')
      expect(appErr.title).toBe('Título')
      expect(appErr.hint).toBe('Dica')
    }
  })
})

describe('toAppError', () => {
  it('preserva AppErrorException', () => {
    const original = appError('FFMPEG_MISSING', 'ffmpeg', 'faltando')
    expect(toAppError(new AppErrorException(original))).toBe(original)
  })

  it('converte erros comuns em INTERNAL_ERROR sem vazar stack', () => {
    const converted = toAppError(new Error('boom'))
    expect(converted.code).toBe('INTERNAL_ERROR')
    expect(converted.detail).toBe('boom')
    expect(converted.retryable).toBe(true)
  })

  it('converte valores não-Error', () => {
    expect(toAppError('falha textual').detail).toBe('falha textual')
  })
})

describe('sanitizeDiagnostic', () => {
  it('remove códigos ANSI, normaliza CR e remove linhas duplicadas consecutivas', () => {
    const raw = '\u001b[0;31mERROR:\u001b[0m falha\n\nERROR: falha\n'
    expect(sanitizeDiagnostic(raw)).toBe('ERROR: falha')
  })

  it('prioriza linhas de erro quando existem', () => {
    const raw = ['linha informativa 1', 'linha informativa 2', 'ERROR: algo deu errado', 'mais informação'].join('\n')
    expect(sanitizeDiagnostic(raw)).toBe('ERROR: algo deu errado')
  })

  it('retorna undefined para texto vazio e respeita o limite de caracteres', () => {
    expect(sanitizeDiagnostic('')).toBeUndefined()
    expect(sanitizeDiagnostic('   \n  ')).toBeUndefined()
    const long = 'ERROR: ' + 'x'.repeat(500)
    const result = sanitizeDiagnostic(long, 100)
    expect(result).toBeDefined()
    expect(result!.length).toBeLessThanOrEqual(100)
    expect(result!.endsWith('…')).toBe(true)
  })
})

describe('classifyToolError', () => {
  const cases: Array<[string, string, boolean]> = [
    ['ERROR: This video is DRM protected', 'DRM_PROTECTED', false],
    ['ERROR: You have requested merging of multiple formats but ffmpeg is not installed', 'FFMPEG_MISSING', false],
    ['ERROR: The uploader has not made this video available in your country', 'GEO_RESTRICTED', false],
    ['ERROR: Sign in to confirm your age. This video may be inappropriate for some users.', 'AGE_RESTRICTED', false],
    ["ERROR: [youtube] abc: Private video. Sign in if you've been granted access to this video", 'PRIVATE_VIDEO', false],
    ['ERROR: unable to download video data: HTTP Error 403: Forbidden', 'ACCESS_BLOCKED', true],
    ['ERROR: HTTP Error 429: Too Many Requests', 'RATE_LIMITED', true],
    ['ERROR: No space left on device', 'DISK_FULL', false],
    ['ERROR: unable to open for writing: [Errno 13] Permission denied', 'PERMISSION_DENIED', false],
    ['ERROR: Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>', 'NETWORK_ERROR', true],
    ['ERROR: [youtube] dQw4w9WgXcQ: Video unavailable', 'UNAVAILABLE', false],
    ['ERROR: Unsupported URL: https://example.com/foo', 'UNSUPPORTED_URL', false],
    ['ERROR: Read timed out', 'NETWORK_ERROR', true],
    ['ERROR: Postprocessing: Conversion failed!', 'POSTPROCESSING_FAILED', true],
    ['ERROR: Unable to extract player response', 'EXTRACTION_FAILED', true],
    ['ERROR: arquivo de cookies inválido: does not look like a Netscape format cookies file', 'COOKIES_INVALID', false],
    ['ERROR: Sign in to confirm you are not a bot', 'LOGIN_REQUIRED', false],
    ['ERROR: Requested format is not available. Use --list-formats', 'UNSUPPORTED_URL', false],
  ]

  it.each(cases)('classifica %j como %s', (raw, code, retryable) => {
    const error = classifyToolError(raw)
    expect(error.code).toBe(code)
    expect(error.retryable).toBe(retryable)
    expect(error.title.length).toBeGreaterThan(0)
    expect(error.message.length).toBeGreaterThan(0)
    expect(error.hint).toBeTruthy()
    expect(error.detail).toContain(raw.split(':')[0])
  })

  it('usa fallback quando a saída vem vazia', () => {
    const error = classifyToolError('', 'ERROR: HTTP Error 429: Too Many Requests')
    expect(error.code).toBe('RATE_LIMITED')
  })

  it('retorna EXTRACTION_FAILED genérico para erros desconhecidos', () => {
    const error = classifyToolError('ERROR: algo completamente novo aconteceu')
    expect(error.code).toBe('EXTRACTION_FAILED')
    expect(error.title).toBe('Não foi possível concluir a operação')
    expect(error.detail).toContain('algo completamente novo')
  })

  it('mensagens e dicas estão em português e não incentivam burlar restrições', () => {
    const drm = classifyToolError('ERROR: This video is DRM protected')
    expect(drm.hint).toContain('não contorna DRM')
    const geo = classifyToolError('ERROR: The uploader has not made this video available in your country')
    expect(geo.hint).toContain('restrição geográfica')
  })
})
