import type { AppError, ErrorCode } from '../../shared/types'

export class AppErrorException extends Error {
  readonly appError: AppError

  constructor(appError: AppError) {
    super(appError.message)
    this.name = 'AppErrorException'
    this.appError = appError
  }
}

interface AppErrorOptions {
  hint?: string
  detail?: string
  retryable?: boolean
}

const DEFAULT_RETRYABLE: Partial<Record<ErrorCode, boolean>> = {
  NETWORK_ERROR: true,
  TIMEOUT: true,
  RATE_LIMITED: true,
  EXTRACTION_FAILED: true,
  POSTPROCESSING_FAILED: true,
  OUTPUT_NOT_FOUND: true,
  INTERNAL_ERROR: true,
  CANCELLED: true,
}

export function appError(code: ErrorCode, title: string, message: string, options: AppErrorOptions = {}): AppError {
  return {
    code,
    title,
    message,
    hint: options.hint,
    detail: options.detail,
    retryable: options.retryable ?? DEFAULT_RETRYABLE[code] ?? false,
  }
}

export function fail(code: ErrorCode, title: string, message: string, options: AppErrorOptions = {}): never {
  throw new AppErrorException(appError(code, title, message, options))
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppErrorException) return error.appError
  const message = error instanceof Error ? error.message : String(error)
  return appError('INTERNAL_ERROR', 'Erro inesperado', 'Algo deu errado no Onda. Tente novamente.', {
    hint: 'Se o problema continuar, abra a pasta de logs em Configurações → Diagnóstico.',
    detail: message.slice(0, 600),
  })
}

export function sanitizeDiagnostic(raw: string, maxChars = 1800): string | undefined {
  if (!raw) return undefined
  // eslint-disable-next-line no-control-regex
  const cleaned = raw.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').replace(/\r/g, '\n')
  const allLines = cleaned
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  const unique: string[] = []
  for (const line of allLines) {
    if (unique[unique.length - 1] !== line) unique.push(line)
  }

  const errorLines = unique.filter((line) => /error|exception|traceback|failed|unable/i.test(line))
  const selected = (errorLines.length > 0 ? errorLines : unique).slice(-8)
  let text = selected.join('\n')
  if (text.length > maxChars) text = `${text.slice(0, maxChars - 1)}…`
  return text || undefined
}

interface ErrorRule {
  code: ErrorCode
  pattern: RegExp
  title: string
  message: string
  hint: string
  retryable: boolean
}

const RULES: ErrorRule[] = [
  {
    code: 'COOKIES_INVALID',
    pattern:
      /does not look like a netscape format cookies file|failed to (?:load|parse|read) cookies|invalid netscape|unable to parse.*cookie|cookie file.*(?:invalid|corrupt)/i,
    title: 'Arquivo de cookies inválido',
    message: 'O yt-dlp não conseguiu ler o arquivo de cookies configurado.',
    hint: 'Gere um novo cookies.txt no formato Netscape e selecione-o em Configurações → Cookies.',
    retryable: false,
  },
  {
    code: 'DRM_PROTECTED',
    pattern:
      /drm protected|protected by drm|digital rights management|has_drm|this (?:video|content|media) (?:is|uses) drm|drm[- ]encrypted/i,
    title: 'Conteúdo protegido por DRM',
    message: 'Esta mídia usa proteção anticópia (DRM) e não pode ser baixada.',
    hint: 'O Onda não contorna DRM. Escolha outro conteúdo ou uma fonte sem proteção.',
    retryable: false,
  },
  {
    code: 'FFMPEG_MISSING',
    pattern:
      /ffmpeg (?:is )?not (?:found|installed)|ffprobe.*not found|you have requested merging.*ffmpeg|ffmpeg not found|could not find ffmpeg|cannot find ffmpeg|ffmpeg.*no such file/i,
    title: 'ffmpeg não encontrado',
    message: 'O ffmpeg é necessário para mesclar vídeo + áudio e converter formatos.',
    hint: 'Instale o ffmpeg (veja Configurações → Motor) e tente novamente.',
    retryable: false,
  },
  {
    code: 'GEO_RESTRICTED',
    pattern:
      /not (?:available|made available) in your country|not available (?:from|in) your (?:location|region|country)|video unavailable in your country|geo[- ]?restrict|blocked (?:it|this video) in your country|content is not available in this (?:country|region)|unavailable in your (?:country|region)|has not made this video available/i,
    title: 'Indisponível na sua região',
    message: 'O provedor bloqueou este conteúdo para a sua localização.',
    hint: 'Essa é uma restrição geográfica do próprio site. O Onda não contorna bloqueios regionais.',
    retryable: false,
  },
  {
    code: 'AGE_RESTRICTED',
    pattern:
      /age[- ]?restricted|confirm your age|inappropriate for some users|age[- ]?gated|age verification|sign in to confirm your age|this video may be inappropriate/i,
    title: 'Conteúdo com restrição de idade',
    message: 'O site exige confirmação de idade ou login para liberar este conteúdo.',
    hint: 'Se você tem uma sessão válida e direito de acessar, forneça seus próprios cookies em Configurações → Cookies.',
    retryable: false,
  },
  {
    code: 'PRIVATE_VIDEO',
    pattern: /private video|this video is private|is a private (?:video|account)|removed by the uploader|account.*(?:terminated|suspended)/i,
    title: 'Conteúdo privado',
    message: 'Este conteúdo é privado ou foi removido do acesso público.',
    hint: 'Você precisa ter acesso autorizado. Se for seu, use cookies da sua conta em Configurações → Cookies.',
    retryable: false,
  },
  {
    code: 'LOGIN_REQUIRED',
    pattern:
      /sign in to confirm|sign in to view|sign in to continue|login required|please log in|you need to sign in|join this channel|members[- ]only|available to this channel'?s members|requires? (?:authentication|login)|use --cookies|use --cookies-from-browser|cookies.*(?:authentication|login|required)|this content (?:is|may be) (?:age|login)|account (?:is )?required|not logged in|session (?:has )?expired|unauthorized/i,
    title: 'Acesso pede autenticação',
    message: 'O site pediu login ou verificação para este conteúdo.',
    hint: 'Atualize o yt-dlp ou use seus próprios cookies de sessão em Configurações → Cookies. O Onda não tenta burlar autenticação.',
    retryable: false,
  },
  {
    code: 'ACCESS_BLOCKED',
    pattern:
      /http error 403|403: forbidden|403 forbidden|blocked from accessing|your ip(?: address)?.*blocked|request blocked|unusual traffic|automated queries|confirm you are not a robot|captcha|access to this (?:page|content|resource) (?:has been )?denied|forbidden/i,
    title: 'Acesso bloqueado pelo site',
    message: 'O provedor recusou a solicitação (HTTP 403) e pode ter identificado o acesso como automatizado.',
    hint: 'Tente novamente mais tarde, atualize o yt-dlp ou use cookies da sua própria sessão em Configurações → Cookies. O Onda não tenta burlar bloqueios.',
    retryable: true,
  },
  {
    code: 'RATE_LIMITED',
    pattern: /http error 429|too many requests|rate[- ]?limit|429 too many/i,
    title: 'Muitas solicitações ao site',
    message: 'O provedor limitou temporariamente o número de acessos.',
    hint: 'Aguarde alguns minutos antes de tentar novamente.',
    retryable: true,
  },
  {
    code: 'DISK_FULL',
    pattern: /no space left|disk full|not enough (?:free )?space|enospc|insufficient disk/i,
    title: 'Espaço em disco insuficiente',
    message: 'Não há espaço livre suficiente na pasta de destino.',
    hint: 'Libere espaço ou escolha outra pasta de destino.',
    retryable: false,
  },
  {
    code: 'PERMISSION_DENIED',
    pattern:
      /permission denied|access is denied|eacces|eperm|read-only file system|winerror 5\b|winerror 32\b|being used by another process|os error 5\b|cannot open file.*denied/i,
    title: 'Sem permissão para gravar',
    message: 'O Onda não conseguiu gravar na pasta de destino.',
    hint: 'Verifique as permissões da pasta ou escolha outro destino. Feche arquivos que estejam em uso.',
    retryable: false,
  },
  {
    code: 'NETWORK_ERROR',
    pattern:
      /unable to download webpage|failed to resolve|getaddrinfo|name or service not known|connection (?:reset|refused|timed out|aborted)|network is unreachable|temporary failure in name resolution|read timed out|remote end closed|ssl:|certificate verify failed|econnreset|econnrefused|etimedout|enotfound|tunnel connection failed|proxy error|unable to connect to proxy|http error 5\d\d|connectionerror/i,
    title: 'Falha de conexão',
    message: 'Não foi possível conectar ao site para concluir a operação.',
    hint: 'Verifique sua internet, proxy ou firewall e tente novamente.',
    retryable: true,
  },
  {
    code: 'UNAVAILABLE',
    pattern:
      /video unavailable|this video is unavailable|this video is not available|has been removed|no longer available|content isn'?t available|content is not available|not available (?:anymore|at this time)|does not exist|this (?:video|track|post|media) (?:has been|was) (?:deleted|removed)|http error 404|404: not found|this post is unavailable|sorry, this (?:page|video)/i,
    title: 'Conteúdo indisponível',
    message: 'O vídeo ou áudio não está mais disponível ou foi removido pelo provedor.',
    hint: 'Confira o link no navegador. Conteúdos removidos ou expirados não podem ser baixados.',
    retryable: false,
  },
  {
    code: 'UNSUPPORTED_URL',
    pattern:
      /unsupported url|is not a valid url|no video formats found|no suitable extractor|no extractor found|no formats found|requested format is not available|incomplete youtube id/i,
    title: 'Link não suportado',
    message: 'O extrator não reconheceu este link ou não encontrou formatos de mídia.',
    hint: 'Confira se o link abre no navegador e se o yt-dlp está atualizado.',
    retryable: false,
  },
  {
    code: 'TIMEOUT',
    pattern: /timed out|timeout|tempo esgotado/i,
    title: 'Tempo esgotado',
    message: 'O site demorou mais do que o esperado para responder.',
    hint: 'Tente novamente em instantes. Em redes lentas, prefira qualidades menores.',
    retryable: true,
  },
  {
    code: 'POSTPROCESSING_FAILED',
    pattern:
      /postprocessing|post-processor|error opening output files?|ffmpeg (?:exited|returned|failed)|merging of multiple formats|conversion failed|could not convert|videoconvertor|extractaudio|ffprobe (?:exited|failed)|invalid data found when processing input|muxer does not support/i,
    title: 'Falha ao processar o arquivo',
    message: 'O download terminou, mas o ffmpeg não conseguiu mesclar ou converter o arquivo.',
    hint: 'Verifique se há espaço em disco e se o ffmpeg está atualizado em Configurações → Motor.',
    retryable: true,
  },
  {
    code: 'EXTRACTION_FAILED',
    pattern:
      /unable to extract|failed to extract|unable to download (?:video data|json metadata)|unexpected response|failed to parse json|unable to parse|extractor error|no video could be found|failed to find any playable formats/i,
    title: 'Não foi possível extrair a mídia',
    message: 'O site respondeu, mas o extrator não conseguiu interpretar o conteúdo.',
    hint: 'Atualize o yt-dlp em Configurações → Motor. Se o problema persistir, o site pode ter mudado a estrutura.',
    retryable: true,
  },
]

/**
 * Converte a saída bruta de erros do yt-dlp/ffmpeg em um AppError claro e acionável.
 * Nunca tenta contornar restrições: apenas diagnostica e orienta o usuário.
 */
export function classifyToolError(rawOutput: string, fallback?: string): AppError {
  const raw = rawOutput || fallback || ''
  const detail = sanitizeDiagnostic(raw)
  for (const rule of RULES) {
    if (rule.pattern.test(raw)) {
      return appError(rule.code, rule.title, rule.message, {
        hint: rule.hint,
        retryable: rule.retryable,
        detail,
      })
    }
  }
  return appError(
    'EXTRACTION_FAILED',
    'Não foi possível concluir a operação',
    'A ferramenta de extração retornou um erro não reconhecido.',
    {
      hint: 'Atualize o yt-dlp em Configurações → Motor e tente novamente. O diagnóstico técnico está disponível abaixo.',
      retryable: true,
      detail,
    },
  )
}
