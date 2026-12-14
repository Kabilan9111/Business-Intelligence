import { BRAND_NAME } from '../../config/roles';

export function RightVisualPanel() {
  return (
    <aside className="visual-panel" aria-label="Business Intelligence overview">
      <div className="visual-panel__ambient" aria-hidden="true" />

      {/* Subtle architectural 3D sphere & geometric rings */}
      <div className="visual-panel__orb-stage" aria-hidden="true">
        <div className="visual-panel__ring visual-panel__ring--outer" />
        <div className="visual-panel__ring visual-panel__ring--inner" />
        <div className="visual-panel__sphere">
          <div className="visual-panel__sphere-highlight" />
          <div className="visual-panel__sphere-rim" />
        </div>
      </div>

      <div className="visual-panel__content">
        <div className="visual-panel__brand-badge">
          <span className="visual-panel__brand-dot" aria-hidden="true" />
          <span>{BRAND_NAME}</span>
        </div>

        <h2 className="visual-panel__headline">Turn Data Into Decisions.</h2>

        <p className="visual-panel__description">
          Discover the intelligence behind your commerce business. Understand performance, uncover
          opportunities and make smarter decisions.
        </p>

        <div className="visual-panel__meta">
          <div className="visual-panel__meta-item">
            <span className="visual-panel__meta-label">ARCHITECTURE</span>
            <span className="visual-panel__meta-value">Role-Isolated RBAC</span>
          </div>
          <div className="visual-panel__meta-divider" aria-hidden="true" />
          <div className="visual-panel__meta-item">
            <span className="visual-panel__meta-label">ACCESS TIERS</span>
            <span className="visual-panel__meta-value">Analyst &amp; Executive</span>
          </div>
        </div>
      </div>
    </aside>
  );
}
