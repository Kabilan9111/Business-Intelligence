import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  confirmPdfTable,
  deleteDataset,
  downloadDatasetFile,
  getDatasetDetail,
  getDatasetPreview,
  getUploadStatus,
  listDatasets,
  markDatasetSqlReady,
  renameDataset,
  selectExcelSheet,
  uploadDatasetFile,
  type DatasetDetail,
  type DatasetListItem,
  type DatasetPreview,
  type UploadResponse,
} from '../../services/datasetsApi';

export type DatasetModalMode = 'upload' | 'manage';

interface DatasetWorkspaceModalProps {
  isOpen: boolean;
  initialMode: DatasetModalMode;
  onClose: () => void;
  onDatasetsChanged: () => void;
  onOpenInSqlAnalysis: (datasetId: string, datasetName: string) => void;
}

const PROCESSING_STAGES = [
  'Uploading file',
  'Validating file',
  'Extracting data',
  'Analysing data structure',
  'Generating data profile',
  'Saving dataset',
] as const;

const SUPPORTED_FORMATS = ['CSV', 'XLSX', 'XLS', 'PDF', 'JSON'] as const;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileExtension(filename: string): string {
  const parts = filename.split('.');
  return parts.length > 1 ? parts.pop()!.toUpperCase() : 'FILE';
}

function renderFileTypeIcon(filename: string) {
  const ext = getFileExtension(filename);
  if (ext === 'CSV' || ext === 'XLSX' || ext === 'XLS') {
    return <FileSpreadsheet size={20} strokeWidth={1.6} />;
  }
  if (ext === 'JSON') {
    return <FileCode2 size={20} strokeWidth={1.6} />;
  }
  return <FileText size={20} strokeWidth={1.6} />;
}

export function DatasetWorkspaceModal({
  isOpen,
  initialMode,
  onClose,
  onDatasetsChanged,
  onOpenInSqlAnalysis,
}: DatasetWorkspaceModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<DatasetModalMode>(initialMode);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [datasetName, setDatasetName] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [activeStageIndex, setActiveStageIndex] = useState<number>(-1);
  const [completedStages, setCompletedStages] = useState<boolean[]>(() =>
    PROCESSING_STAGES.map(() => false),
  );
  const [uploadResult, setUploadResult] = useState<UploadResponse | null>(null);

  // Manage state
  const [datasets, setDatasets] = useState<DatasetListItem[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [selectedDetail, setSelectedDetail] = useState<DatasetDetail | null>(null);
  const [preview, setPreview] = useState<DatasetPreview | null>(null);
  const [detailTab, setDetailTab] = useState<'preview' | 'schema' | 'quality' | 'versions'>('preview');
  const [searchQuery, setSearchQuery] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const [isRenaming, setIsRenaming] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadDatasets = useCallback(async () => {
    setIsLoadingList(true);
    setError('');
    try {
      const items = await listDatasets();
      setDatasets(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load datasets.');
    } finally {
      setIsLoadingList(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setMode(initialMode);
    setError('');
    setNotice('');
    setSelectedDetail(null);
    setPreview(null);
    setConfirmDeleteId(null);
    if (initialMode === 'manage') {
      void loadDatasets();
    }
  }, [isOpen, initialMode, loadDatasets]);

  useEffect(() => {
    if (!isOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isUploading) onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isOpen, isUploading, onClose]);

  if (!isOpen) return null;

  const handleFileChosen = (file: File | null) => {
    if (!file || isUploading) return;
    setSelectedFile(file);
    setError('');
    setNotice('');
    setUploadResult(null);
    setActiveStageIndex(-1);
    setCompletedStages(PROCESSING_STAGES.map(() => false));
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    handleFileChosen(dropped);
  };

  const syncStageFromBackendMessage = (message: string | null) => {
    if (!message) return;
    const idx = PROCESSING_STAGES.findIndex((s) => s.toLowerCase() === message.trim().toLowerCase());
    if (idx >= 0) {
      setActiveStageIndex(idx);
      setCompletedStages(PROCESSING_STAGES.map((_, i) => i < idx));
    }
  };

  const openDatasetDetail = async (datasetId: string) => {
    setError('');
    setNotice('');
    setConfirmDeleteId(null);
    try {
      const detail = await getDatasetDetail(datasetId);
      setSelectedDetail(detail);
      setRenameValue(detail.dataset_name);
      setDetailTab('preview');
      const prev = await getDatasetPreview(datasetId, 1, 15, '');
      setPreview(prev);
      setSearchQuery('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dataset details.');
    }
  };

  const runUpload = async () => {
    if (!selectedFile) {
      setError('Please select a CSV, Excel, PDF, or JSON file to upload.');
      return;
    }
    if (isUploading) return;

    setError('');
    setNotice('');
    setIsUploading(true);
    setUploadPercent(0);
    setUploadResult(null);
    setActiveStageIndex(0);
    setCompletedStages(PROCESSING_STAGES.map(() => false));

    try {
      let res = await uploadDatasetFile(selectedFile, datasetName, undefined, (pct) => {
        setUploadPercent(pct);
      });

      // Uploading file completed once request returned; backend handles remaining stages
      setCompletedStages([true, false, false, false, false, false]);
      setActiveStageIndex(1);

      if (res.status === 'Pending' || res.status === 'Processing') {
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 500));
          const job = await getUploadStatus(res.job_id);
          syncStageFromBackendMessage(job.progress_message);
          if (job.status === 'Completed') {
            const detail = await getDatasetDetail(res.dataset_id);
            const prev = await getDatasetPreview(res.dataset_id, 1, 15);
            res = {
              ...res,
              status: 'Completed',
              warnings: job.warnings,
              dataset: detail,
              sample_rows: prev.rows,
            };
            break;
          }
          if (job.status === 'Failed') {
            throw new Error(job.error_message ?? 'Dataset processing failed.');
          }
        }
      }

      if (res.status === 'Completed') {
        setCompletedStages(PROCESSING_STAGES.map(() => true));
        setActiveStageIndex(PROCESSING_STAGES.length);
      }

      setUploadResult(res);
      setNotice(
        res.deduplicated
          ? 'Identical dataset already existed in this workspace; loaded existing record.'
          : 'Dataset uploaded, validated, and profiled successfully.',
      );
      onDatasetsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleUploadSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await runUpload();
  };

  const handlePreviewPage = async (page: number, search = searchQuery) => {
    if (!selectedDetail) return;
    try {
      const prev = await getDatasetPreview(selectedDetail.id, page, 15, search);
      setPreview(prev);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load preview page.');
    }
  };

  const handleRename = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedDetail || !renameValue.trim()) return;
    setError('');
    try {
      const updated = await renameDataset(selectedDetail.id, renameValue.trim());
      setSelectedDetail(updated);
      setIsRenaming(false);
      setNotice('Dataset renamed.');
      void loadDatasets();
      onDatasetsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rename failed.');
    }
  };

  const handleDelete = async (datasetId: string) => {
    setError('');
    try {
      await deleteDataset(datasetId);
      setConfirmDeleteId(null);
      setSelectedDetail(null);
      setNotice('Dataset safely archived (soft deleted).');
      void loadDatasets();
      onDatasetsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleSelectSheet = async (sheetName: string) => {
    if (!selectedDetail) return;
    setError('');
    try {
      const updated = await selectExcelSheet(selectedDetail.id, sheetName);
      setSelectedDetail(updated);
      const prev = await getDatasetPreview(updated.id, 1, 15);
      setPreview(prev);
      setNotice(`Loaded worksheet '${sheetName}'.`);
      onDatasetsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sheet switch failed.');
    }
  };

  const handleConfirmPdfTable = async (tableId: string) => {
    if (!selectedDetail) return;
    setError('');
    try {
      const updated = await confirmPdfTable(selectedDetail.id, tableId);
      setSelectedDetail(updated);
      const prev = await getDatasetPreview(updated.id, 1, 15);
      setPreview(prev);
      setNotice(`Imported PDF table ${tableId} as structured dataset.`);
      onDatasetsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF table import failed.');
    }
  };

  const handleOpenSql = async () => {
    if (!selectedDetail) return;
    setError('');
    try {
      await markDatasetSqlReady(selectedDetail.id);
      onOpenInSqlAnalysis(selectedDetail.id, selectedDetail.dataset_name);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dataset is not ready for SQL analysis.');
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Dataset Workspace"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isUploading) onClose();
      }}
    >
      <div className="bi-modal-card">
        <header className="bi-modal-header">
          <div className="bi-modal-title-group">
            <div className="bi-gold-icon-badge" aria-hidden="true">
              {mode === 'upload' ? (
                <Upload size={19} strokeWidth={1.7} />
              ) : (
                <Database size={19} strokeWidth={1.7} />
              )}
            </div>
            <div>
              <h3 className="bi-modal-title">
                {mode === 'upload' ? 'Upload Datasets' : 'Manage Datasets'}
              </h3>
              <p className="bi-modal-subtitle">
                {mode === 'upload'
                  ? 'Ingest, validate, and profile structured or tabular files for analysis.'
                  : 'Inspect schemas, quality profiles, version lineage, and dataset previews.'}
              </p>
            </div>
          </div>

          <div className="bi-modal-nav">
            <button
              type="button"
              className={`bi-tab-btn ${mode === 'upload' ? 'is-active' : ''}`}
              disabled={isUploading}
              onClick={() => {
                setMode('upload');
                setError('');
              }}
            >
              Upload
            </button>
            <button
              type="button"
              className={`bi-tab-btn ${mode === 'manage' ? 'is-active' : ''}`}
              disabled={isUploading}
              onClick={() => {
                setMode('manage');
                setSelectedDetail(null);
                void loadDatasets();
              }}
            >
              Manage
            </button>
            <button
              type="button"
              className="modal-card__close"
              onClick={onClose}
              disabled={isUploading}
              aria-label="Close"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {error && (
          <div className="auth-error-banner" role="alert" style={{ marginTop: 0, justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
              <AlertCircle size={16} className="auth-error-banner__icon" />
              <span>{error}</span>
            </div>
            {mode === 'upload' && selectedFile && !isUploading && (
              <button
                type="button"
                className="btn-secondary"
                style={{ height: '30px', fontSize: '0.76rem', flexShrink: 0 }}
                onClick={() => void runUpload()}
              >
                <RefreshCw size={13} /> Retry
              </button>
            )}
          </div>
        )}

        {notice && (
          <div className="readonly-notice" style={{ marginTop: 0 }}>
            <CheckCircle2 size={15} style={{ color: '#e5c468' }} />
            <span>{notice}</span>
          </div>
        )}

        <div className="bi-modal-body">
          {mode === 'upload' && (
            <>
              <form onSubmit={handleUploadSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div className="form-field">
                  <div className="form-label-row">
                    <label htmlFor="dataset-display-name" className="form-label">
                      Dataset Name <span style={{ color: 'var(--text-muted)' }}>(optional)</span>
                    </label>
                    <div className="bi-format-pills" aria-label="Supported file formats">
                      {SUPPORTED_FORMATS.map((fmt) => (
                        <span key={fmt} className="bi-format-pill">
                          {fmt}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="input-wrapper">
                    <input
                      id="dataset-display-name"
                      type="text"
                      className="form-input"
                      placeholder="e.g. Q4 Commerce Orders"
                      value={datasetName}
                      onChange={(e) => setDatasetName(e.target.value)}
                      disabled={isUploading}
                    />
                  </div>
                </div>

                {/* Hidden native input */}
                <input
                  ref={fileInputRef}
                  id="dataset-file-input"
                  type="file"
                  accept=".csv,.xlsx,.xls,.pdf,.json"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    handleFileChosen(e.target.files?.[0] ?? null);
                    e.target.value = '';
                  }}
                  disabled={isUploading}
                />

                {/* Custom drag-and-drop zone */}
                {!selectedFile ? (
                  <div
                    className={`bi-dropzone ${isDragging ? 'is-dragging' : ''}`}
                    role="button"
                    tabIndex={0}
                    aria-label="Drop a dataset file here or browse files"
                    onClick={() => fileInputRef.current?.click()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        fileInputRef.current?.click();
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={handleDrop}
                  >
                    <div className="bi-dropzone__icon" aria-hidden="true">
                      <Upload size={22} strokeWidth={1.6} />
                    </div>
                    <p className="bi-dropzone__title">
                      Drag &amp; drop your dataset here
                    </p>
                    <p className="bi-dropzone__hint">
                      Supports CSV, Excel (.xlsx, .xls), PDF, and JSON up to 50 MB
                    </p>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ marginTop: '4px' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        fileInputRef.current?.click();
                      }}
                    >
                      <FolderOpen size={15} />
                      <span>Browse Files</span>
                    </button>
                  </div>
                ) : (
                  <div className="bi-selected-file">
                    <div className="bi-selected-file__info">
                      <div className="bi-gold-icon-badge" style={{ width: '38px', height: '38px' }}>
                        {renderFileTypeIcon(selectedFile.name)}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div className="bi-selected-file__name">{selectedFile.name}</div>
                        <div className="bi-selected-file__meta">
                          <span className="bi-format-pill">{getFileExtension(selectedFile.name)}</span>
                          <span>{formatBytes(selectedFile.size)}</span>
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ height: '34px', fontSize: '0.78rem' }}
                        disabled={isUploading}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ height: '34px', fontSize: '0.78rem' }}
                        disabled={isUploading}
                        onClick={() => {
                          setSelectedFile(null);
                          setUploadResult(null);
                          setError('');
                          setActiveStageIndex(-1);
                          setCompletedStages(PROCESSING_STAGES.map(() => false));
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={onClose}
                    disabled={isUploading}
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    className="bi-gold-btn"
                    disabled={isUploading || !selectedFile}
                  >
                    {isUploading ? (
                      <>
                        <Loader2 size={16} className="spin" />
                        <span>Processing...</span>
                      </>
                    ) : (
                      <>
                        <Upload size={16} />
                        <span>Upload &amp; Profile</span>
                      </>
                    )}
                  </button>
                </div>
              </form>

              {/* 6-Stage Processing Indicator */}
              {(isUploading || activeStageIndex >= 0) && !uploadResult && (
                <div className="bi-stages-panel" aria-live="polite">
                  {PROCESSING_STAGES.map((label, idx) => {
                    const isDone = completedStages[idx];
                    const isCurrent = isUploading && activeStageIndex === idx && !isDone;
                    return (
                      <div
                        key={label}
                        className={`bi-stage-row ${isDone ? 'is-done' : ''} ${isCurrent ? 'is-active' : ''}`}
                      >
                        <div className="bi-stage-left">
                          {isDone ? (
                            <CheckCircle2 size={15} style={{ color: '#e5c468' }} />
                          ) : isCurrent ? (
                            <Loader2 size={15} className="spin" style={{ color: '#e5c468' }} />
                          ) : (
                            <span
                              style={{
                                width: '15px',
                                height: '15px',
                                borderRadius: '50%',
                                border: '1px solid var(--border-medium)',
                                display: 'inline-block',
                              }}
                            />
                          )}
                          <span>{label}</span>
                        </div>
                        <span style={{ fontSize: '0.74rem' }}>
                          {isDone
                            ? 'Completed'
                            : isCurrent
                              ? idx === 0 && uploadPercent > 0
                                ? `Uploading ${uploadPercent}%`
                                : 'In progress'
                              : 'Pending'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Success State */}
              {uploadResult?.dataset && (
                <div className="bi-stages-panel" style={{ borderColor: 'rgba(212, 175, 55, 0.28)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                    <div>
                      <strong style={{ fontSize: '1rem' }}>{uploadResult.dataset.dataset_name}</strong>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        {uploadResult.dataset.original_filename} · {formatBytes(uploadResult.dataset.file_size_bytes)}
                      </div>
                    </div>
                    <span className="bi-format-pill">
                      {uploadResult.dataset.file_format.toUpperCase()} · {uploadResult.dataset.processing_status}
                    </span>
                  </div>

                  <div className="bi-summary-grid">
                    <div className="bi-summary-stat">
                      <div className="bi-summary-stat__label">Total Rows</div>
                      <div className="bi-summary-stat__value">{uploadResult.dataset.total_rows}</div>
                    </div>
                    <div className="bi-summary-stat">
                      <div className="bi-summary-stat__label">Total Columns</div>
                      <div className="bi-summary-stat__value">{uploadResult.dataset.total_columns}</div>
                    </div>
                    <div className="bi-summary-stat">
                      <div className="bi-summary-stat__label">Missing Values</div>
                      <div className="bi-summary-stat__value">
                        {uploadResult.dataset.data_quality_summary?.missing_value_count ?? 0}
                      </div>
                    </div>
                    <div className="bi-summary-stat">
                      <div className="bi-summary-stat__label">Duplicate Records</div>
                      <div className="bi-summary-stat__value">
                        {uploadResult.dataset.data_quality_summary?.duplicate_row_count ?? 0}
                      </div>
                    </div>
                  </div>

                  {uploadResult.warnings.length > 0 && (
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      {uploadResult.warnings.map((w, idx) => (
                        <div key={idx}>• {w}</div>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                    <button
                      type="button"
                      className="bi-gold-btn"
                      style={{ height: '38px', fontSize: '0.82rem' }}
                      onClick={() => {
                        setMode('manage');
                        void loadDatasets();
                        void openDatasetDetail(uploadResult.dataset_id);
                      }}
                    >
                      Open in Manage Datasets
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {mode === 'manage' && !selectedDetail && (
            <div>
              {isLoadingList ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--text-secondary)', padding: '28px 0' }}>
                  <Loader2 size={16} className="spin" />
                  <span>Loading workspace datasets...</span>
                </div>
              ) : datasets.length === 0 ? (
                <div className="bi-empty-state">
                  <div className="bi-gold-icon-badge" aria-hidden="true">
                    <Database size={19} strokeWidth={1.6} />
                  </div>
                  <strong style={{ fontSize: '0.96rem' }}>No datasets in this workspace</strong>
                  <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)', maxWidth: '42ch' }}>
                    Upload a CSV, Excel, PDF, or JSON file to automatically profile its schema and
                    data quality.
                  </p>
                  <button
                    type="button"
                    className="bi-gold-btn"
                    style={{ height: '38px', fontSize: '0.82rem', marginTop: '6px' }}
                    onClick={() => setMode('upload')}
                  >
                    <Upload size={15} /> Upload First Dataset
                  </button>
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                    <thead>
                      <tr style={{ color: 'var(--text-muted)', borderBottom: '1px solid var(--border-subtle)' }}>
                        <th style={{ textAlign: 'left', padding: '10px 8px' }}>Dataset Name</th>
                        <th style={{ textAlign: 'left', padding: '10px 8px' }}>Original Filename</th>
                        <th style={{ textAlign: 'left', padding: '10px 8px' }}>Format</th>
                        <th style={{ textAlign: 'left', padding: '10px 8px' }}>Rows</th>
                        <th style={{ textAlign: 'left', padding: '10px 8px' }}>Cols</th>
                        <th style={{ textAlign: 'left', padding: '10px 8px' }}>Size</th>
                        <th style={{ textAlign: 'left', padding: '10px 8px' }}>Upload Date</th>
                        <th style={{ textAlign: 'left', padding: '10px 8px' }}>Data Quality</th>
                        <th style={{ textAlign: 'left', padding: '10px 8px' }}>Status</th>
                        <th style={{ textAlign: 'left', padding: '10px 8px' }}>Version</th>
                        <th style={{ textAlign: 'right', padding: '10px 8px' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {datasets.map((ds) => (
                        <tr key={ds.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                          <td style={{ padding: '10px 8px' }}>
                            <button
                              type="button"
                              onClick={() => void openDatasetDetail(ds.id)}
                              style={{ background: 'none', border: 0, color: 'var(--text-primary)', fontWeight: 500, cursor: 'pointer', padding: 0, textAlign: 'left' }}
                            >
                              {ds.dataset_name}
                            </button>
                          </td>
                          <td style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>{ds.original_filename}</td>
                          <td style={{ padding: '10px 8px' }}>
                            <span className="bi-format-pill">{ds.file_format.toUpperCase()}</span>
                          </td>
                          <td style={{ padding: '10px 8px' }}>{ds.total_rows}</td>
                          <td style={{ padding: '10px 8px' }}>{ds.total_columns}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>{formatBytes(ds.file_size_bytes)}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>
                            {new Date(ds.upload_date).toLocaleDateString()}
                          </td>
                          <td style={{ padding: '10px 8px', color: 'var(--text-secondary)' }}>
                            {ds.data_quality_summary
                              ? `${ds.data_quality_summary.missing_value_count} missing · ${ds.data_quality_summary.duplicate_row_count} dup`
                              : 'Pending review'}
                          </td>
                          <td style={{ padding: '10px 8px' }}>{ds.processing_status}</td>
                          <td style={{ padding: '10px 8px' }}>{ds.current_version ?? '—'}</td>
                          <td style={{ padding: '10px 8px', textAlign: 'right' }}>
                            <div style={{ display: 'inline-flex', gap: '6px' }}>
                              <button
                                type="button"
                                className="btn-secondary"
                                style={{ height: '30px', padding: '0 10px', fontSize: '0.76rem' }}
                                onClick={() => void openDatasetDetail(ds.id)}
                              >
                                Open
                              </button>
                              <button
                                type="button"
                                className="btn-secondary"
                                style={{ height: '30px', padding: '0 8px' }}
                                title="Download original"
                                onClick={() => void downloadDatasetFile(ds.id, ds.original_filename)}
                              >
                                <Download size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {mode === 'manage' && selectedDetail && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div>
                  <button
                    type="button"
                    className="forgot-link"
                    onClick={() => setSelectedDetail(null)}
                  >
                    ← Back to all datasets
                  </button>
                  {isRenaming ? (
                    <form onSubmit={handleRename} style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                      <input
                        type="text"
                        className="form-input"
                        style={{ height: '34px', width: '240px', border: '1px solid var(--border-medium)' }}
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                      />
                      <button type="submit" className="bi-gold-btn" style={{ height: '34px', fontSize: '0.78rem' }}>
                        Save
                      </button>
                      <button type="button" className="btn-secondary" style={{ height: '34px', fontSize: '0.78rem' }} onClick={() => setIsRenaming(false)}>
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <h4 style={{ margin: '6px 0 2px', fontSize: '1.1rem' }}>
                      {selectedDetail.dataset_name}{' '}
                      <span className="bi-format-pill">{selectedDetail.current_version ?? 'unstructured'}</span>
                    </h4>
                  )}
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    Original: {selectedDetail.original_filename} · {selectedDetail.total_rows} rows × {selectedDetail.total_columns} cols
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button type="button" className="btn-secondary" style={{ height: '34px', fontSize: '0.78rem' }} onClick={() => setIsRenaming(true)}>
                    <Pencil size={13} /> Rename
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ height: '34px', fontSize: '0.78rem' }}
                    onClick={() => void downloadDatasetFile(selectedDetail.id, selectedDetail.original_filename)}
                  >
                    <Download size={13} /> Original
                  </button>
                  {selectedDetail.sql_ready && (
                    <button type="button" className="btn-secondary" style={{ height: '34px', fontSize: '0.78rem' }} onClick={() => void handleOpenSql()}>
                      <Terminal size={13} /> Open in SQL Analysis
                    </button>
                  )}
                  {confirmDeleteId === selectedDetail.id ? (
                    <button
                      type="button"
                      className="bi-gold-btn"
                      style={{ height: '34px', fontSize: '0.78rem' }}
                      onClick={() => void handleDelete(selectedDetail.id)}
                    >
                      Confirm Delete
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ height: '34px', fontSize: '0.78rem' }}
                      onClick={() => setConfirmDeleteId(selectedDetail.id)}
                    >
                      <Trash2 size={13} /> Delete
                    </button>
                  )}
                </div>
              </div>

              {selectedDetail.available_sheets.length > 1 && (
                <div className="readonly-notice" style={{ marginTop: 0, justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <span>Excel Worksheets ({selectedDetail.available_sheets.length}):</span>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {selectedDetail.available_sheets.map((sheet) => {
                      const summary = selectedDetail.sheet_summaries?.find((s) => s.sheet_name === sheet);
                      return (
                        <button
                          key={sheet}
                          type="button"
                          className={`bi-tab-btn ${sheet === selectedDetail.selected_sheet ? 'is-active' : ''}`}
                          style={{ height: '28px', fontSize: '0.75rem', padding: '0 10px' }}
                          onClick={() => void handleSelectSheet(sheet)}
                        >
                          {sheet}
                          {summary ? ` (${summary.row_count}×${summary.column_count})` : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {selectedDetail.file_format === 'pdf' && selectedDetail.pdf_tables.length > 0 && !selectedDetail.current_version && (
                <div className="module-card" style={{ gap: '10px' }}>
                  <strong>Review Extracted PDF Tables</strong>
                  {selectedDetail.pdf_tables.map((t) => (
                    <div key={t.table_id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderTop: '1px solid var(--border-subtle)' }}>
                      <span style={{ fontSize: '0.82rem' }}>
                        Page {t.page} · {t.table_id} ({t.row_count} rows × {t.column_count} cols)
                      </span>
                      <button
                        type="button"
                        className="bi-gold-btn"
                        style={{ height: '30px', fontSize: '0.76rem' }}
                        onClick={() => void handleConfirmPdfTable(t.table_id)}
                      >
                        Import as Dataset
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '8px' }}>
                {(['preview', 'schema', 'quality', 'versions'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    className={`bi-tab-btn ${detailTab === tab ? 'is-active' : ''}`}
                    style={{ height: '32px', fontSize: '0.78rem', textTransform: 'capitalize' }}
                    onClick={() => setDetailTab(tab)}
                  >
                    {tab}
                  </button>
                ))}
              </div>

              {detailTab === 'preview' && preview && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <div className="input-wrapper" style={{ flex: 1 }}>
                      <Search size={14} className="input-wrapper__icon" />
                      <input
                        type="text"
                        className="form-input form-input--with-icon"
                        style={{ height: '36px', fontSize: '0.82rem' }}
                        placeholder="Filter records..."
                        value={searchQuery}
                        onChange={(e) => {
                          setSearchQuery(e.target.value);
                          void handlePreviewPage(1, e.target.value);
                        }}
                      />
                    </div>
                    <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                      Page {preview.page} of {Math.max(preview.total_pages, 1)} ({preview.total_rows} rows)
                    </span>
                  </div>

                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                      <thead>
                        <tr>
                          {preview.columns.map((c) => (
                            <th key={c.column_name} style={{ textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-secondary)' }}>
                              {c.column_name} <span className="permission-code">({c.data_type})</span>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((row, idx) => (
                          <tr key={idx}>
                            {preview.columns.map((c) => (
                              <td key={c.column_name} style={{ padding: '6px 8px', borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                                {row[c.column_name] === null || row[c.column_name] === undefined ? '—' : String(row[c.column_name])}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {preview.total_pages > 1 && (
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ height: '30px', fontSize: '0.76rem' }}
                        disabled={preview.page <= 1}
                        onClick={() => void handlePreviewPage(preview.page - 1)}
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ height: '30px', fontSize: '0.76rem' }}
                        disabled={preview.page >= preview.total_pages}
                        onClick={() => void handlePreviewPage(preview.page + 1)}
                      >
                        Next
                      </button>
                    </div>
                  )}
                </div>
              )}

              {detailTab === 'schema' && (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                    <thead>
                      <tr style={{ color: 'var(--text-muted)', borderBottom: '1px solid var(--border-subtle)' }}>
                        <th style={{ textAlign: 'left', padding: '6px 8px' }}>Column</th>
                        <th style={{ textAlign: 'left', padding: '6px 8px' }}>Type</th>
                        <th style={{ textAlign: 'left', padding: '6px 8px' }}>Format</th>
                        <th style={{ textAlign: 'left', padding: '6px 8px' }}>Missing</th>
                        <th style={{ textAlign: 'left', padding: '6px 8px' }}>Unique</th>
                        <th style={{ textAlign: 'left', padding: '6px 8px' }}>Min / Max</th>
                        <th style={{ textAlign: 'left', padding: '6px 8px' }}>Mean / Median</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedDetail.schema_columns.map((c) => (
                        <tr key={c.column_name} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                          <td style={{ padding: '6px 8px', fontWeight: 500 }}>{c.column_name}</td>
                          <td style={{ padding: '6px 8px' }}>{c.data_type}</td>
                          <td style={{ padding: '6px 8px', color: 'var(--text-secondary)' }}>{c.detected_format ?? '—'}</td>
                          <td style={{ padding: '6px 8px' }}>{c.missing_count}</td>
                          <td style={{ padding: '6px 8px' }}>{c.unique_count}</td>
                          <td style={{ padding: '6px 8px', color: 'var(--text-secondary)' }}>
                            {c.min_value ?? '—'} / {c.max_value ?? '—'}
                          </td>
                          <td style={{ padding: '6px 8px', color: 'var(--text-secondary)' }}>
                            {c.mean_value ?? '—'} / {c.median_value ?? '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {detailTab === 'quality' && selectedDetail.data_quality_summary && (
                <div className="module-card" style={{ gap: '8px' }}>
                  <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', fontSize: '0.84rem' }}>
                    <span>Missing Values: <strong>{selectedDetail.data_quality_summary.missing_value_count}</strong></span>
                    <span>Duplicate Rows: <strong>{selectedDetail.data_quality_summary.duplicate_row_count}</strong></span>
                    <span>Invalid Values: <strong>{selectedDetail.data_quality_summary.invalid_value_count}</strong></span>
                  </div>
                  {selectedDetail.data_quality_summary.type_inconsistencies.map((t, i) => (
                    <div key={i} style={{ fontSize: '0.8rem', color: 'var(--error-text)' }}>• {t}</div>
                  ))}
                  {selectedDetail.data_quality_summary.warnings.map((w, i) => (
                    <div key={i} style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>• {w}</div>
                  ))}
                  {selectedDetail.data_quality_summary.observations.map((o, i) => (
                    <div key={i} style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>• {o}</div>
                  ))}
                </div>
              )}

              {detailTab === 'versions' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {selectedDetail.versions.map((v) => (
                    <div key={v.id} className="module-card" style={{ padding: '12px 14px', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <strong>{v.version_number}</strong> — {v.transformation_description}
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {v.row_count} rows × {v.column_count} cols · {new Date(v.created_at).toLocaleString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ height: '30px', fontSize: '0.76rem' }}
                        onClick={() =>
                          void downloadDatasetFile(
                            selectedDetail.id,
                            `${selectedDetail.dataset_name}_${v.version_number}.csv`,
                            v.version_number,
                          )
                        }
                      >
                        <Download size={13} /> {v.version_number}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
