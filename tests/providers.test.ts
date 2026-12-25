import { describe, expect, it } from 'vitest'
import { FEATURED_PROVIDER_IDS, PROVIDERS, getProvider, validateMediaUrl } from '../src/shared/providers'

describe('validateMediaUrl — entradas gerais', () => {
  it('rejeita entrada vazia', () => {
    const result = validateMediaUrl('   ')
    expect(result.valid).toBe(false)
    expect(result.code).toBe('INVALID_URL')
    expect(result.message).toBe('Cole um link para começar.')
  })

  it('rejeita texto sem link', () => {
    const result = validateMediaUrl('apenas um texto qualquer sem endereço')
    expect(result.valid).toBe(false)
    expect(result.code).toBe('INVALID_URL')
    expect(result.message).toContain('Não encontramos um link válido')
  })

  it('rejeita protocolos que não sejam http/https', () => {
    const result = validateMediaUrl('ftp://example.com/video.mp4')
    expect(result.valid).toBe(false)
    expect(result.code).toBe('UNSUPPORTED_PROTOCOL')
  })

  it('rejeita credenciais embutidas na URL', () => {
    const result = validateMediaUrl('https://user:pass@example.com/video.mp4')
    expect(result.valid).toBe(false)
    expect(result.code).toBe('INVALID_URL')
  })

  it('rejeita links longos demais', () => {
    const result = validateMediaUrl(`https://example.com/${'a'.repeat(4200)}`)
    expect(result.valid).toBe(false)
    expect(result.code).toBe('INVALID_URL')
    expect(result.message).toBe('O link é longo demais.')
  })

  it('aceita texto de compartilhamento com link e pontuação no final', () => {
    const result = validateMediaUrl('Olha esse vídeo: https://youtu.be/dQw4w9WgXcQ!')
    expect(result.valid).toBe(true)
    expect(result.normalizedUrl).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(result.provider?.id).toBe('youtube')
  })

  it('aceita link sem protocolo', () => {
    const result = validateMediaUrl('youtu.be/dQw4w9WgXcQ')
    expect(result.valid).toBe(true)
    expect(result.normalizedUrl).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  })

  it('reconhece link direto de mídia (case-insensitive)', () => {
    const result = validateMediaUrl('https://cdn.example.com/media/clip.MP4?token=abc')
    expect(result.valid).toBe(true)
    expect(result.provider?.id).toBe('direct')
  })

  it('classifica sites desconhecidos como genérico', () => {
    const result = validateMediaUrl('https://example.com/artigo')
    expect(result.valid).toBe(true)
    expect(result.provider?.id).toBe('generic')
  })
})

describe('validateMediaUrl — YouTube', () => {
  it('normaliza o link do vídeo removendo parâmetros extras', () => {
    const result = validateMediaUrl('https://www.youtube.com/watch?v=jNQXAC9IVRw&list=PL123&t=10s')
    expect(result.valid).toBe(true)
    expect(result.provider).toEqual(PROVIDERS.youtube)
    expect(result.normalizedUrl).toBe('https://www.youtube.com/watch?v=jNQXAC9IVRw')
  })

  it('normaliza youtu.be', () => {
    const result = validateMediaUrl('https://youtu.be/dQw4w9WgXcQ?si=abc')
    expect(result.valid).toBe(true)
    expect(result.normalizedUrl).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  })

  it('normaliza Shorts, embed e live', () => {
    for (const raw of [
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
      'https://www.youtube.com/live/dQw4w9WgXcQ',
      'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    ]) {
      const result = validateMediaUrl(raw)
      expect(result.valid, raw).toBe(true)
      expect(result.normalizedUrl, raw).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    }
  })

  it('rejeita playlists', () => {
    const playlist = validateMediaUrl('https://www.youtube.com/playlist?list=PL123')
    expect(playlist.valid).toBe(false)
    expect(playlist.code).toBe('PLAYLIST_UNSUPPORTED')

    const watchList = validateMediaUrl('https://www.youtube.com/watch?list=PL123')
    expect(watchList.valid).toBe(false)
    expect(watchList.code).toBe('PLAYLIST_UNSUPPORTED')
  })

  it('rejeita canais, perfis e buscas', () => {
    for (const raw of [
      'https://www.youtube.com/@algumcanal',
      'https://www.youtube.com/channel/UC123',
      'https://www.youtube.com/results?search_query=teste',
      'https://www.youtube.com/',
    ]) {
      const result = validateMediaUrl(raw)
      expect(result.valid, raw).toBe(false)
      expect(result.code, raw).toBe('CHANNEL_UNSUPPORTED')
    }
  })

  it('rejeita links incompletos', () => {
    expect(validateMediaUrl('https://www.youtube.com/watch?v=abc').code).toBe('INVALID_URL')
    expect(validateMediaUrl('https://youtu.be/').code).toBe('INVALID_URL')
    expect(validateMediaUrl('https://www.youtube.com/shorts/').code).toBe('INVALID_URL')
  })

  it('rejeita formato desconhecido do YouTube', () => {
    const result = validateMediaUrl('https://www.youtube.com/alguma-coisa')
    expect(result.valid).toBe(false)
    expect(result.code).toBe('INVALID_URL')
  })
})

describe('validateMediaUrl — demais provedores', () => {
  it('Vimeo', () => {
    expect(validateMediaUrl('https://vimeo.com/76979871').provider?.id).toBe('vimeo')
    const player = validateMediaUrl('https://player.vimeo.com/video/76979871')
    expect(player.valid).toBe(true)
    expect(player.normalizedUrl).toBe('https://vimeo.com/76979871')
    expect(validateMediaUrl('https://vimeo.com/channels/staffpicks').code).toBe('CHANNEL_UNSUPPORTED')
    expect(validateMediaUrl('https://vimeo.com/showcase/123').code).toBe('PLAYLIST_UNSUPPORTED')
    expect(validateMediaUrl('https://vimeo.com/sobre').code).toBe('INVALID_URL')
  })

  it('TikTok', () => {
    expect(validateMediaUrl('https://www.tiktok.com/@user/video/1234567890').provider?.id).toBe('tiktok')
    expect(validateMediaUrl('https://www.tiktok.com/@user/photo/1234567890').provider?.id).toBe('tiktok')
    expect(validateMediaUrl('https://vm.tiktok.com/ZMabc123/').provider?.id).toBe('tiktok')
    expect(validateMediaUrl('https://www.tiktok.com/@user').code).toBe('CHANNEL_UNSUPPORTED')
    expect(validateMediaUrl('https://www.tiktok.com/t/ZTabc/').provider?.id).toBe('tiktok')
  })

  it('Instagram', () => {
    const reel = validateMediaUrl('https://www.instagram.com/reel/CxYz123/?igsh=abc')
    expect(reel.valid).toBe(true)
    expect(reel.provider?.id).toBe('instagram')
    expect(reel.normalizedUrl).toBe('https://www.instagram.com/reel/CxYz123/')
    expect(validateMediaUrl('https://www.instagram.com/p/ABC123/').provider?.id).toBe('instagram')
    expect(validateMediaUrl('https://www.instagram.com/stories/user/123456/').provider?.id).toBe('instagram')
    expect(validateMediaUrl('https://www.instagram.com/username/').code).toBe('CHANNEL_UNSUPPORTED')
    expect(validateMediaUrl('https://www.instagram.com/reels/').code).toBe('CHANNEL_UNSUPPORTED')
  })

  it('X (Twitter)', () => {
    expect(validateMediaUrl('https://x.com/user/status/1234567890').provider?.id).toBe('x')
    expect(validateMediaUrl('https://twitter.com/user/status/1234567890').provider?.id).toBe('x')
    expect(validateMediaUrl('https://x.com/user').code).toBe('CHANNEL_UNSUPPORTED')
  })

  it('Facebook', () => {
    expect(validateMediaUrl('https://www.facebook.com/watch?v=123456').provider?.id).toBe('facebook')
    expect(validateMediaUrl('https://fb.watch/abc123/').provider?.id).toBe('facebook')
    expect(validateMediaUrl('https://www.facebook.com/user/videos/123').provider?.id).toBe('facebook')
    expect(validateMediaUrl('https://www.facebook.com/profile.php?id=1').code).toBe('CHANNEL_UNSUPPORTED')
  })

  it('SoundCloud', () => {
    expect(validateMediaUrl('https://soundcloud.com/artist/track').provider?.id).toBe('soundcloud')
    expect(validateMediaUrl('https://on.soundcloud.com/abc123').provider?.id).toBe('soundcloud')
    expect(validateMediaUrl('https://soundcloud.com/artist/sets/playlist').code).toBe('PLAYLIST_UNSUPPORTED')
    expect(validateMediaUrl('https://soundcloud.com/artist').code).toBe('CHANNEL_UNSUPPORTED')
    expect(validateMediaUrl('https://soundcloud.com/discover').code).toBe('CHANNEL_UNSUPPORTED')
  })

  it('Twitch', () => {
    expect(validateMediaUrl('https://www.twitch.tv/videos/123456').provider?.id).toBe('twitch')
    expect(validateMediaUrl('https://clips.twitch.tv/FunnyClip').provider?.id).toBe('twitch')
    expect(validateMediaUrl('https://www.twitch.tv/user/clip/Abc').provider?.id).toBe('twitch')
    expect(validateMediaUrl('https://www.twitch.tv/somechannel').code).toBe('CHANNEL_UNSUPPORTED')
    expect(validateMediaUrl('https://www.twitch.tv/videos/abc').code).toBe('CHANNEL_UNSUPPORTED')
  })

  it('Dailymotion', () => {
    expect(validateMediaUrl('https://www.dailymotion.com/video/x8abcde').provider?.id).toBe('dailymotion')
    expect(validateMediaUrl('https://dai.ly/x8abcde').provider?.id).toBe('dailymotion')
    expect(validateMediaUrl('https://www.dailymotion.com/playlist/x8abcde').code).toBe('PLAYLIST_UNSUPPORTED')
    expect(validateMediaUrl('https://www.dailymotion.com/canal').code).toBe('CHANNEL_UNSUPPORTED')
  })

  it('Reddit', () => {
    expect(validateMediaUrl('https://www.reddit.com/r/videos/comments/abc123/titulo/').provider?.id).toBe('reddit')
    expect(validateMediaUrl('https://v.redd.it/abc123').provider?.id).toBe('reddit')
    expect(validateMediaUrl('https://www.reddit.com/r/videos/').code).toBe('CHANNEL_UNSUPPORTED')
  })
})

describe('catálogo de provedores', () => {
  it('getProvider devolve o provedor pelo id', () => {
    expect(getProvider('youtube').name).toBe('YouTube')
    expect(getProvider('generic').name).toBe('Web')
  })

  it('todos os provedores em destaque existem no catálogo', () => {
    for (const id of FEATURED_PROVIDER_IDS) {
      expect(PROVIDERS[id]).toBeDefined()
      expect(PROVIDERS[id].color).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })
})
