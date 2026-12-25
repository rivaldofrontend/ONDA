import { useEffect, useState, type CSSProperties } from 'react'
import { Film, Music } from 'lucide-react'
import { hexToRgba } from '../lib/color'

interface ThumbnailProps {
  src?: string
  alt: string
  tint?: string
  mode?: 'video' | 'audio'
  className?: string
  iconSize?: number
}

/**
 * Miniatura com fallback visual: usa a imagem (cache local ou URL remota) e,
 * se ela falhar, mostra um gradiente com a cor do provedor e ícone do tipo de mídia.
 */
export function Thumbnail({ src, alt, tint = '#7bf0c2', mode = 'video', className = '', iconSize = 20 }: ThumbnailProps) {
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
  }, [src])

  const showImage = Boolean(src) && !failed
  const style = {
    '--thumb-tint': hexToRgba(tint, 0.32),
    '--thumb-tint-soft': hexToRgba(tint, 0.08),
  } as CSSProperties

  return (
    <div className={`thumb ${className}`} style={style}>
      {showImage ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          draggable={false}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="thumb-fallback" role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true}>
          <span className="thumb-fallback-ring" />
          {mode === 'audio' ? <Music size={iconSize} /> : <Film size={iconSize} />}
        </div>
      )}
    </div>
  )
}
