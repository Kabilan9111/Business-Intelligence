import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Database,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Shield,
  Sparkles,
  Terminal,
  Upload,
  Wand2,
} from 'lucide-react';
import { DatasetWorkspaceModal, type DatasetModalMode } from '../components/datasets/DatasetWorkspaceModal';
import { BRAND_NAME, ROLE_CONFIGS } from '../config/roles';
import { useAuth } from '../context/AuthContext';
import { listDatasets } from '../services/datasetsApi';
import type { Permission } from '../types/auth';

interface WorkspaceModule {
  title: string;
  description: string;
  permission: Permission;
  icon: typeof Upload;
  status: string;
}

const ANALYST_MODULES: WorkspaceModule[] = [
  {
    title: 'Upload Datasets',
    description: 'Ingest CSV, Parquet, and warehouse extracts into the staging lakehouse.',
    permission: 'datasets:upload',
    icon: Upload,
    status: 'Ready for ingestion',
  },
  {
    title: 'Manage Datasets',
    description: 'Inspect schemas, partition tables, and govern active data sources.',
    permission: 'datasets:manage',
    icon: Database,
    status: '14 active sources',
  },
  {
    title: 'Data Cleaning Workflows',
    description: 'Deduplicate records, normalize currencies, and validate null constraints.',
    permission: 'workflows:clean',
    icon: Wand2,
    status: '3 pipelines healthy',
  },
  {
    title: 'SQL Business Analysis',
    description: 'Author and execute analytical SQL queries against curated commerce marts.',
    permission: 'sql:execute',
    icon: Terminal,
    status: 'Query engine online',
  },
  {
    title: 'Analytical Reports',
    description: 'Build, schedule, and publish executive-ready analytical reports.',
    permission: 'reports:manage',
    icon: FileSpreadsheet,
    status: '8 published reports',
  },
  {
    title: 'Dashboard Configuration',
    description: 'Configure KPI definitions, cohort filters, and visualization layouts.',
    permission: 'dashboards:configure',
    icon: LayoutDashboard,
    status: '4 views configured',
  },
  {
    title: 'Generate Business Insights',
    description: 'Synthesize anomaly detection and margin drivers into actionable briefs.',
    permission: 'insights:generate',
    icon: Sparkles,
    status: 'Model ready',
  },
];

export function AnalystDashboard() {
  const { user, logout, hasPermission } = useAuth();
  const navigate = useNavigate();
  const roleConfig = ROLE_CONFIGS.analyst;

  const [datasetCount, setDatasetCount] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<DatasetModalMode>('upload');
  const [sqlTargetDataset, setSqlTargetDataset] = useState<{ id: string; name: string } | null>(null);

  const refreshDatasetCount = useCallback(async () => {
    try {
      const items = await listDatasets();
      setDatasetCount(items.length);
    } catch {
      // Keep default status text when backend is offline
    }
  }, []);

  useEffect(() => {
    void refreshDatasetCount();
  }, [refreshDatasetCount]);

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const openModule = (permission: Permission) => {
    if (permission === 'datasets:upload') {
      setModalMode('upload');
      setModalOpen(true);
    } else if (permission === 'datasets:manage') {
      setModalMode('manage');
      setModalOpen(true);
    }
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
          <span className="role-pill">{roleConfig.label}</span>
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
            <p className="dashboard-eyebrow">ANALYTICAL WORKSPACE</p>
            <h1 className="dashboard-title">Welcome, Data Analyst.</h1>
            <p className="dashboard-subtitle">
              Full read-write analytical access enabled. Manage ingestion, cleaning pipelines, SQL
              exploration, and executive report publishing.
            </p>
          </div>
          <div className="governance-badge">
            <Shield size={16} strokeWidth={1.6} aria-hidden="true" />
            <span>RBAC: {user?.permissions.length ?? 0} Analyst Permissions Active</span>
          </div>
        </section>

        <section className="module-grid" aria-label="Data Analyst capabilities">
          {ANALYST_MODULES.map((mod) => {
            const Icon = mod.icon;
            const allowed = hasPermission(mod.permission);
            const isDatasetModule =
              mod.permission === 'datasets:upload' || mod.permission === 'datasets:manage';

            let statusText = mod.status;
            if (mod.permission === 'datasets:manage' && datasetCount !== null) {
              statusText = `${datasetCount} active source${datasetCount === 1 ? '' : 's'}`;
            } else if (mod.permission === 'sql:execute' && sqlTargetDataset) {
              statusText = `Selected: ${sqlTargetDataset.name}`;
            }

            return (
              <article
                key={mod.permission}
                className="module-card"
                onClick={allowed && isDatasetModule ? () => openModule(mod.permission) : undefined}
                onKeyDown={
                  allowed && isDatasetModule
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openModule(mod.permission);
                        }
                      }
                    : undefined
                }
                role={allowed && isDatasetModule ? 'button' : undefined}
                tabIndex={allowed && isDatasetModule ? 0 : undefined}
                style={allowed && isDatasetModule ? { cursor: 'pointer' } : undefined}
              >
                <div className="module-card__top">
                  <div className="module-card__icon">
                    <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
                  </div>
                  <span className="module-card__status">
                    {allowed ? statusText : 'Restricted'}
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

      <DatasetWorkspaceModal
        isOpen={modalOpen}
        initialMode={modalMode}
        onClose={() => setModalOpen(false)}
        onDatasetsChanged={() => void refreshDatasetCount()}
        onOpenInSqlAnalysis={(id, name) => setSqlTargetDataset({ id, name })}
      />
    </div>
  );
}
