import type { ProviderId, ProviderInfo, UrlValidation } from './types'

/**
 * Catálogo de provedores reconhecidos. A validação é puramente sintática:
 * nenhuma requisição de rede é feita aqui. O extractor real é o yt-dlp.
 */
export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  youtube: { id: 'youtube', name: 'YouTube', color: '#ff5d5d' },
  vimeo: { id: 'vimeo', name: 'Vimeo', color: '#62c8ff' },
  tiktok: { id: 'tiktok', name: 'TikTok', color: '#2af0e4' },
  instagram: { id: 'instagram', name: 'Instagram', color: '#f077b5' },
  x: { id: 'x', name: 'X (Twitter)', color: '#d7dce5' },
  facebook: { id: 'facebook', name: 'Facebook', color: '#5b93ff' },
  soundcloud: { id: 'soundcloud', name: 'SoundCloud', color: '#ff8a4c' },
  twitch: { id: 'twitch', name: 'Twitch', color: '#b18cff' },
  dailymotion: { id: 'dailymotion', name: 'Dailymotion', color: '#8b9bff' },
  reddit: { id: 'reddit', name: 'Reddit', color: '#ff6b3d' },
  direct: { id: 'direct', name: 'Link direto', color: '#7df2c0' },
  generic: { id: 'generic', name: 'Web', color: '#a8b0c0' },
}

/** Ordem usada em dicas visuais da interface. */
export const FEATURED_PROVIDER_IDS: ProviderId[] = [
  'youtube',
  'instagram',
  'tiktok',
  'x',
  'vimeo',
  'soundcloud',
  'twitch',
  'facebook',
]

const DIRECT_MEDIA_EXTENSIONS = new Set([
  'mp4',
  'm4v',
  'mov',
  'mkv',
  'webm',
  'avi',
  'flv',
  'ts',
  'm3u8',
  'mp3',
  'm4a',
  'aac',
  'ogg',
  'oga',
  'opus',
  'wav',
  'flac',
  'wma',
])

const MAX_URL_LENGTH = 4096

function fail(input: string, code: NonNullable<UrlValidation['code']>, message: string): UrlValidation {
  return { valid: false, input, code, message }
}

function ok(provider: ProviderInfo, normalizedUrl: string, input: string): UrlValidation {
  return { valid: true, input, normalizedUrl, provider }
}

function hostIs(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`)
}

function cleanInput(raw: string): { candidate?: string; errorMessage?: string } {
  let text = (raw ?? '').trim()
  if (!text) return { errorMessage: 'Cole um link para começar.' }

  // Aceita texto de compartilhamento contendo um link no meio.
  const embedded = text.match(/https?:\/\/[^\s<>"']+/i)
  if (embedded) {
    text = embedded[0]
  } else {
    const hasWhitespace = /\s/.test(text)
    if (hasWhitespace) {
      return { errorMessage: 'Não encontramos um link válido no texto colado.' }
    }
    text = text.replace(/^[<("']+|[>"')]+$/g, '')
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:[/?#].*)?$/i.test(text)) {
      text = `https://${text}`
    }
  }

  // Remove pontuação final que costuma acompanhar links em textos.
  text = text.replace(/[),.;!?]+$/g, '')
  if (text.length > MAX_URL_LENGTH) return { errorMessage: 'O link é longo demais.' }
  return { candidate: text }
}

function formatProvider(provider: ProviderInfo, normalizedUrl: string, input: string): UrlValidation {
  return ok(provider, normalizedUrl, input)
}

function validateYouTube(url: URL, input: string): UrlValidation {
  const provider = PROVIDERS.youtube
  const host = url.hostname.toLowerCase()
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0]
    if (id && /^[A-Za-z0-9_-]{6,}$/.test(id)) {
      return ok(provider, `https://www.youtube.com/watch?v=${id}`, input)
    }
    return fail(input, 'INVALID_URL', 'Link do YouTube incompleto. Copie novamente o endereço do vídeo.')
  }

  const segments = url.pathname.split('/').filter(Boolean)
  const first = (segments[0] ?? '').toLowerCase()

  if (first === 'playlist') {
    return fail(
      input,
      'PLAYLIST_UNSUPPORTED',
      'Playlists ainda não são suportadas. Cole o link de um vídeo individual.',
    )
  }

  if (first === 'watch') {
    const v = url.searchParams.get('v')
    if (v && /^[A-Za-z0-9_-]{6,}$/.test(v)) {
      return ok(provider, `https://www.youtube.com/watch?v=${v}`, input)
    }
    if (url.searchParams.has('list')) {
      return fail(
        input,
        'PLAYLIST_UNSUPPORTED',
        'Este link aponta para uma playlist. Abra o vídeo desejado e copie o link dele.',
      )
    }
    return fail(input, 'INVALID_URL', 'Link do YouTube incompleto. O parâmetro do vídeo está faltando.')
  }

  const idRoutes = new Set(['shorts', 'embed', 'live', 'v'])
  if (idRoutes.has(first)) {
    const id = segments[1]
    if (id && /^[A-Za-z0-9_-]{6,}$/.test(id)) {
      return ok(provider, `https://www.youtube.com/watch?v=${id}`, input)
    }
    return fail(input, 'INVALID_URL', 'Link do YouTube incompleto. Copie novamente o endereço do vídeo.')
  }

  if (
    first === '' ||
    first.startsWith('@') ||
    ['channel', 'c', 'user', 'results', 'feed', 'hashtag', 'gaming', 'music', 'premium', 'account'].includes(
      first,
    )
  ) {
    return fail(
      input,
      'CHANNEL_UNSUPPORTED',
      'Canais, buscas e perfis não são suportados. Cole o link de um vídeo individual.',
    )
  }

  return fail(input, 'INVALID_URL', 'Não reconhecemos este formato de link do YouTube. Cole o link de um vídeo.')
}

function validateVimeo(url: URL, input: string): UrlValidation {
  const provider = PROVIDERS.vimeo
  const segments = url.pathname.split('/').filter(Boolean)
  const first = (segments[0] ?? '').toLowerCase()

  if (url.hostname.toLowerCase().startsWith('player.')) {
    if (first === 'video' && /^\d+$/.test(segments[1] ?? '')) {
      return ok(provider, `https://vimeo.com/${segments[1]}`, input)
    }
    return fail(input, 'INVALID_URL', 'Link do player do Vimeo inválido.')
  }

  if (segments.length >= 1 && /^\d+$/.test(segments[0])) {
    return ok(provider, `https://vimeo.com/${segments[0]}`, input)
  }

  if (['channels', 'groups', 'showcase', 'ondemand', 'album', 'categories', 'search'].includes(first)) {
    return fail(
      input,
      first === 'showcase' || first === 'album' ? 'PLAYLIST_UNSUPPORTED' : 'CHANNEL_UNSUPPORTED',
      'Canais, álbuns e vitrines do Vimeo não são suportados. Cole o link de um vídeo individual.',
    )
  }

  return fail(input, 'INVALID_URL', 'Link do Vimeo inválido. O endereço deve apontar para um vídeo.')
}

function validateTikTok(url: URL, input: string): UrlValidation {
  const provider = PROVIDERS.tiktok
  const host = url.hostname.toLowerCase()
  if (host === 'vm.tiktok.com' || host === 'vt.tiktok.com') {
    if (url.pathname.length > 1) return ok(provider, `https://${host}${url.pathname}`, input)
    return fail(input, 'INVALID_URL', 'Link curto do TikTok incompleto.')
  }
  const segments = url.pathname.split('/').filter(Boolean)
  const first = segments[0] ?? ''
  if (first.startsWith('@') && ['video', 'photo'].includes((segments[1] ?? '').toLowerCase()) && segments[2]) {
    return ok(provider, url.toString(), input)
  }
  if (['t', 'v'].includes(first.toLowerCase()) && segments[1]) {
    return ok(provider, url.toString(), input)
  }
  if (first.startsWith('@') || segments.length === 0) {
    return fail(
      input,
      'CHANNEL_UNSUPPORTED',
      'Perfis do TikTok não são suportados. Abra o vídeo desejado e copie o link dele.',
    )
  }
  return fail(input, 'INVALID_URL', 'Link do TikTok inválido.')
}

function validateInstagram(url: URL, input: string): UrlValidation {
  const provider = PROVIDERS.instagram
  const segments = url.pathname.split('/').filter(Boolean)
  const first = (segments[0] ?? '').toLowerCase()
  const kind = ['p', 'reel', 'tv', 'reels'].includes(first) && first !== 'reels' ? first : null
  if (kind && segments[1] && /^[A-Za-z0-9_-]+$/.test(segments[1])) {
    return ok(provider, `https://www.instagram.com/${kind}/${segments[1]}/`, input)
  }
  if (['stories'].includes(first) && segments[1] && segments[2]) {
    return ok(provider, url.toString(), input)
  }
  if (first === 'reels' || first === 'explore' || segments.length <= 1) {
    return fail(
      input,
      'CHANNEL_UNSUPPORTED',
      'Perfis e feeds do Instagram não são suportados. Cole o link de uma publicação, reel ou vídeo.',
    )
  }
  return fail(input, 'INVALID_URL', 'Link do Instagram inválido. Use o link de uma publicação ou reel.')
}

function validateX(url: URL, input: string): UrlValidation {
  const provider = PROVIDERS.x
  const segments = url.pathname.split('/').filter(Boolean)
  const statusIndex = segments.findIndex((part) => part.toLowerCase() === 'status')
  if (statusIndex >= 0 && segments[statusIndex + 1] && /^\d+$/.test(segments[statusIndex + 1])) {
    return ok(provider, url.toString(), input)
  }
  return fail(
    input,
    'CHANNEL_UNSUPPORTED',
    'Perfis do X não são suportados. Cole o link de uma publicação com vídeo.',
  )
}

function validateFacebook(url: URL, input: string): UrlValidation {
  const provider = PROVIDERS.facebook
  const host = url.hostname.toLowerCase()
  const path = url.pathname.toLowerCase()
  if (host === 'fb.watch' && url.pathname.length > 1) {
    return ok(provider, url.toString(), input)
  }
  if (
    /\/(watch|reel|videos?|share|story\.php|photo\.php|permalink\.php)/.test(path) ||
    url.searchParams.has('v') ||
    url.searchParams.has('story_fbid')
  ) {
    return ok(provider, url.toString(), input)
  }
  return fail(
    input,
    'CHANNEL_UNSUPPORTED',
    'Páginas e perfis do Facebook não são suportados. Cole o link de um vídeo, reel ou publicação.',
  )
}

function validateSoundCloud(url: URL, input: string): UrlValidation {
  const provider = PROVIDERS.soundcloud
  const host = url.hostname.toLowerCase()
  if (host === 'on.soundcloud.com') {
    return url.pathname.length > 1
      ? ok(provider, url.toString(), input)
      : fail(input, 'INVALID_URL', 'Link curto do SoundCloud incompleto.')
  }
  const segments = url.pathname.split('/').filter(Boolean)
  const lower = segments.map((part) => part.toLowerCase())
  if (lower.includes('sets') || lower[0] === 'you' && lower[1] === 'sets') {
    return fail(
      input,
      'PLAYLIST_UNSUPPORTED',
      'Playlists (sets) do SoundCloud ainda não são suportadas. Cole o link de uma faixa individual.',
    )
  }
  if (['discover', 'search', 'stream', 'upload', 'pages', 'groups', 'charts'].includes(lower[0] ?? '')) {
    return fail(
      input,
      'CHANNEL_UNSUPPORTED',
      'Cole o link de uma faixa individual do SoundCloud.',
    )
  }
  if (segments.length >= 2) {
    return ok(provider, url.toString(), input)
  }
  return fail(
    input,
    'CHANNEL_UNSUPPORTED',
    'Perfis do SoundCloud não são suportados. Cole o link de uma faixa individual.',
  )
}

function validateTwitch(url: URL, input: string): UrlValidation {
  const provider = PROVIDERS.twitch
  const host = url.hostname.toLowerCase()
  const segments = url.pathname.split('/').filter(Boolean)
  const lower = segments.map((part) => part.toLowerCase())

  if (host === 'clips.twitch.tv' && segments[0]) {
    return ok(provider, url.toString(), input)
  }
  if (lower[0] === 'videos' && segments[1] && /^\d+$/.test(segments[1])) {
    return ok(provider, url.toString(), input)
  }
  if (lower[1] === 'clip' && lower[2]) {
    return ok(provider, url.toString(), input)
  }
  return fail(
    input,
    'CHANNEL_UNSUPPORTED',
    'Canais ao vivo e perfis da Twitch não são suportados. Cole o link de um VOD (/videos/…) ou de um clipe.',
  )
}

function validateDailymotion(url: URL, input: string): UrlValidation {
  const provider = PROVIDERS.dailymotion
  if (url.hostname.toLowerCase().endsWith('dai.ly') && url.pathname.length > 1) {
    return ok(provider, url.toString(), input)
  }
  const segments = url.pathname.split('/').filter(Boolean)
  if ((segments[0] ?? '').toLowerCase() === 'video' && segments[1]) {
    return ok(provider, `https://www.dailymotion.com/video/${segments[1]}`, input)
  }
  if ((segments[0] ?? '').toLowerCase() === 'playlist') {
    return fail(input, 'PLAYLIST_UNSUPPORTED', 'Playlists do Dailymotion não são suportadas. Cole o link de um vídeo.')
  }
  return fail(
    input,
    'CHANNEL_UNSUPPORTED',
    'Canais do Dailymotion não são suportados. Cole o link de um vídeo individual.',
  )
}

function validateReddit(url: URL, input: string): UrlValidation {
  const provider = PROVIDERS.reddit
  const host = url.hostname.toLowerCase()
  if (host === 'v.redd.it' && url.pathname.length > 1) {
    return ok(provider, url.toString(), input)
  }
  if (/\/r\/[^/]+\/comments\//i.test(url.pathname) || /\/comments\/[a-z0-9]+/i.test(url.pathname)) {
    return ok(provider, url.toString(), input)
  }
  return fail(
    input,
    'CHANNEL_UNSUPPORTED',
    'Perfis e comunidades do Reddit não são suportados. Cole o link de uma publicação com vídeo.',
  )
}

/**
 * Valida um link, detecta o provedor e devolve uma URL normalizada quando faz sentido.
 * É tolerante a textos de compartilhamento que contenham um link.
 */
export function validateMediaUrl(rawInput: string): UrlValidation {
  const input = rawInput ?? ''
  const { candidate, errorMessage } = cleanInput(input)
  if (!candidate) return fail(input, 'INVALID_URL', errorMessage ?? 'Link inválido.')

  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return fail(input, 'INVALID_URL', 'Este não parece ser um link válido.')
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return fail(input, 'UNSUPPORTED_PROTOCOL', 'Somente links http e https são suportados.')
  }
  if (!url.hostname || !url.hostname.includes('.')) {
    return fail(input, 'INVALID_URL', 'O link não contém um endereço de site válido.')
  }
  if (url.username || url.password) {
    return fail(input, 'INVALID_URL', 'Links com usuário e senha embutidos não são suportados.')
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  const lowerHost = url.hostname.toLowerCase()

  if (hostIs(lowerHost, 'youtube.com') || hostIs(lowerHost, 'youtu.be') || hostIs(lowerHost, 'youtube-nocookie.com')) {
    return validateYouTube(url, input)
  }
  if (hostIs(host, 'vimeo.com')) return validateVimeo(url, input)
  if (hostIs(host, 'tiktok.com')) return validateTikTok(url, input)
  if (hostIs(host, 'instagram.com') || hostIs(host, 'instagr.am')) return validateInstagram(url, input)
  if (hostIs(host, 'x.com') || hostIs(host, 'twitter.com')) return validateX(url, input)
  if (hostIs(host, 'facebook.com') || hostIs(host, 'fb.watch') || hostIs(host, 'fb.com')) {
    return validateFacebook(url, input)
  }
  if (hostIs(host, 'soundcloud.com')) return validateSoundCloud(url, input)
  if (hostIs(host, 'twitch.tv')) return validateTwitch(url, input)
  if (hostIs(host, 'dailymotion.com') || hostIs(host, 'dai.ly')) return validateDailymotion(url, input)
  if (hostIs(host, 'reddit.com') || hostIs(host, 'redd.it')) return validateReddit(url, input)

  const extension = url.pathname.split('/').pop()?.split('.').pop()?.toLowerCase() ?? ''
  if (DIRECT_MEDIA_EXTENSIONS.has(extension)) {
    return formatProvider(PROVIDERS.direct, url.toString(), input)
  }

  return formatProvider(PROVIDERS.generic, url.toString(), input)
}

export function getProvider(id: ProviderId): ProviderInfo {
  return PROVIDERS[id]
}
