import { LoaderCircle } from 'lucide-react'

interface InspectingSkeletonProps {
  providerName?: string
}

export function InspectingSkeleton({ providerName }: InspectingSkeletonProps) {
  return (
    <div className="inspect-loading" role="status" aria-live="polite">
      <div className="inspecting-note">
        <LoaderCircle size={15} className="spin" aria-hidden="true" />
        <span>
          Analisando link{providerName ? ` do ${providerName}` : ''} e descobrindo os formatos disponíveis…
        </span>
      </div>

      <div className="card preview-card skeleton-card" aria-hidden="true">
        <div className="skeleton skeleton-thumb" />
        <div className="skeleton-info">
          <div className="skeleton-row">
            <div className="skeleton skeleton-pill" style={{ width: 92 }} />
            <div className="skeleton skeleton-pill" style={{ width: 68 }} />
          </div>
          <div className="skeleton skeleton-line" style={{ width: '86%', height: 22 }} />
          <div className="skeleton skeleton-line" style={{ width: '58%', height: 22 }} />
          <div className="skeleton-row">
            <div className="skeleton skeleton-pill" style={{ width: 108 }} />
            <div className="skeleton skeleton-pill" style={{ width: 84 }} />
            <div className="skeleton skeleton-pill" style={{ width: 96 }} />
          </div>
          <div className="skeleton skeleton-line" style={{ width: '94%' }} />
          <div className="skeleton skeleton-line" style={{ width: '72%' }} />
        </div>
      </div>

      <div className="card format-panel skeleton-panel" aria-hidden="true">
        <div className="skeleton-panel-head">
          <div>
            <div className="skeleton skeleton-line" style={{ width: 108, height: 16 }} />
            <div className="skeleton skeleton-line" style={{ width: 230, marginTop: 8 }} />
          </div>
          <div className="skeleton skeleton-pill" style={{ width: 148, height: 32 }} />
        </div>
        <div className="skeleton-tiles">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="skeleton skeleton-tile" />
          ))}
        </div>
        <div className="skeleton-panel-foot">
          <div className="skeleton skeleton-line" style={{ width: 220, height: 16 }} />
          <div className="skeleton skeleton-pill" style={{ width: 156, height: 40 }} />
        </div>
      </div>
    </div>
  )
}
