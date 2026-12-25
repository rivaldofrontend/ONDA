import { Clipboard, Download, Link2, SlidersHorizontal, Sparkles } from 'lucide-react'
import { FEATURED_PROVIDER_IDS, PROVIDERS } from '@shared/providers'

const STEPS = [
  {
    icon: Link2,
    title: 'Cole o link',
    text: 'YouTube, Instagram, TikTok, X, Vimeo, SoundCloud e outras fontes de mídia individual.',
  },
  {
    icon: SlidersHorizontal,
    title: 'Escolha o formato',
    text: 'Vídeo em MP4 ou MKV, ou só o áudio em MP3, AAC, Opus, FLAC ou WAV.',
  },
  {
    icon: Download,
    title: 'Baixe e pronto',
    text: 'Acompanhe velocidade e progresso na fila e abra a pasta com um clique.',
  },
]

export function EmptyState() {
  return (
    <section className="empty-state" aria-label="Como começar">
      <div className="empty-hero">
        <div className="wave-tile" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
          <span />
        </div>
        <span className="eyebrow-pill">
          <Sparkles size={13} aria-hidden="true" />
          yt-dlp + ffmpeg · local e privado
        </span>
        <h1>
          Baixe vídeos e músicas
          <br />
          em <span className="grad-text">segundos</span>.
        </h1>
        <p className="empty-lead">
          Cole um link na barra acima, escolha o formato e pronto. O arquivo vai direto para o seu computador — sem
          cadastro, sem nuvem e sem complicação.
        </p>
        <div className="empty-hint">
          <span className="hint-key">
            <Clipboard size={13} aria-hidden="true" />
            Ctrl V
          </span>
          <span>para colar um link</span>
          <span className="hint-sep" aria-hidden="true" />
          <span className="hint-key">Enter</span>
          <span>para analisar</span>
        </div>
      </div>

      <div className="provider-strip" aria-label="Provedores reconhecidos">
        {FEATURED_PROVIDER_IDS.map((id) => {
          const provider = PROVIDERS[id]
          return (
            <span key={id} className="provider-pill">
              <span className="provider-pill-dot" style={{ background: provider.color }} />
              {provider.name}
            </span>
          )
        })}
        <span className="provider-pill is-more">e links diretos</span>
      </div>

      <div className="steps-grid">
        {STEPS.map((step, index) => {
          const Icon = step.icon
          return (
            <article key={step.title} className="step-card">
              <div className="step-top">
                <span className="step-icon">
                  <Icon size={17} aria-hidden="true" />
                </span>
                <span className="step-number">0{index + 1}</span>
              </div>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </article>
          )
        })}
      </div>
    </section>
  )
}
