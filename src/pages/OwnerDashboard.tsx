import { useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Download,
  Eye,
  Lightbulb,
  Lock,
  LogOut,
  Package,
  Repeat,
  TrendingUp,
  Users,
} from 'lucide-react';
import { BRAND_NAME, ROLE_CONFIGS } from '../config/roles';
import { useAuth } from '../context/AuthContext';
import type { Permission } from '../types/auth';

interface ExecutiveModule {
  title: string;
  description: string;
  permission: Permission;
  icon: typeof BarChart3;
  metric: string;
}

const OWNER_MODULES: ExecutiveModule[] = [
  {
    title: 'Executive Business Overview',
    description: 'Consolidated revenue, gross margin, and net operating performance.',
    permission: 'overview:view',
    icon: BarChart3,
    metric: 'Read-only view',
  },
  {
    title: 'Sales Analytics',
    description: 'Channel attribution, average order value, and regional revenue velocity.',
    permission: 'analytics:sales',
    icon: TrendingUp,
    metric: 'Updated hourly',
  },
  {
    title: 'Customer Intelligence',
    description: 'Segmentation, lifetime value cohorts, and high-value buyer behavior.',
    permission: 'intelligence:customer',
    icon: Users,
    metric: '12 active segments',
  },
  {
    title: 'Product Performance',
    description: 'SKU contribution margin, sell-through rates, and category momentum.',
    permission: 'products:explore',
    icon: Package,
    metric: 'Catalog tracked',
  },
  {
    title: 'Operational Analytics',
    description: 'Fulfillment SLA compliance, inventory turns, and return-rate monitoring.',
    permission: 'analytics:operational',
    icon: Activity,
    metric: '99.2% SLA',
  },
  {
    title: 'Customer Retention Insights',
    description: 'Repeat purchase curves, churn risk signals, and cohort survival.',
    permission: 'retention:view',
    icon: Repeat,
    metric: '90-day window',
  },
  {
    title: 'Business Recommendations',
    description: 'Curated strategic actions surfaced from verified analytical models.',
    permission: 'recommendations:view',
    icon: Lightbulb,
    metric: '4 new briefs',
  },
  {
    title: 'Download Permitted Reports',
    description: 'Export board-ready PDF and CSV summaries approved for executive distribution.',
    permission: 'reports:download',
    icon: Download,
    metric: 'Export ready',
  },
];

export function OwnerDashboard() {
  const { user, logout, hasPermission } = useAuth();
  const navigate = useNavigate();
  const roleConfig = ROLE_CONFIGS.owner;

  const canModifyData =
    hasPermission('datasets:upload') ||
    hasPermission('datasets:manage') ||
    hasPermission('sql:execute');

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="dashboard-viewport">
      <header className="dashboard-topbar">
        <div className="dashboard-topbar__left">
          <div className="brand-lockup">
            <div className="brand-lockup__mark" aria-hidden="true">
              <span />
            </div>
            <span className="brand-lockup__name">{BRAND_NAME}</span>
          </div>
          <span className="role-pill">{roleConfig.label} · READ-ONLY</span>
        </div>

        <div className="dashboard-topbar__right">
          <div className="user-meta">
            <span className="user-meta__name">{user?.displayName}</span>
            <span className="user-meta__handle">@{user?.username}</span>
          </div>
          <button type="button" className="btn-secondary btn-logout" onClick={handleLogout}>
            <LogOut size={15} strokeWidth={1.7} aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <main className="dashboard-main">
        <section className="dashboard-hero">
          <div>
            <p className="dashboard-eyebrow">EXECUTIVE INTELLIGENCE</p>
            <h1 className="dashboard-title">Welcome, Business Owner.</h1>
            <p className="dashboard-subtitle">
              Curated read-only intelligence across revenue, customers, products, and operations.
            </p>
          </div>
          <div className="governance-badge governance-badge--readonly">
            <Eye size={16} strokeWidth={1.6} aria-hidden="true" />
            <span>Read-Only Mode · {user?.permissions.length ?? 0} Executive Permissions</span>
          </div>
        </section>

        {!canModifyData && (
          <div className="readonly-notice" role="status">
            <Lock size={15} strokeWidth={1.6} aria-hidden="true" />
            <span>
              Governance Policy Enforced: Dataset uploads, raw data modifications, and SQL query
              execution are restricted to Data Analyst accounts.
            </span>
          </div>
        )}

        <section className="module-grid" aria-label="Business Owner capabilities">
          {OWNER_MODULES.map((mod) => {
            const Icon = mod.icon;
            const allowed = hasPermission(mod.permission);
            return (
              <article key={mod.permission} className="module-card">
                <div className="module-card__top">
                  <div className="module-card__icon">
                    <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
                  </div>
                  <span className="module-card__status">
                    {allowed ? mod.metric : 'Restricted'}
                  </span>
                </div>
                <h2 className="module-card__title">{mod.title}</h2>
                <p className="module-card__desc">{mod.description}</p>
                <div className="module-card__footer">
                  <code className="permission-code">{mod.permission}</code>
                </div>
              </article>
            );
          })}
        </section>
      </main>
    </div>
  );
}
