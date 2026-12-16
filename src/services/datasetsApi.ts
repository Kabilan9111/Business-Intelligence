import { getStoredAccessToken } from './authAdapter';

export interface ColumnSchema {
  column_name: string;
  ordinal_position: number;
  data_type: string;
  detected_format: string | null;
  missing_count: number;
  unique_count: number;
  min_value: string | null;
  max_value: string | null;
  mean_value: number | null;
  median_value: number | null;
}

export interface QualityProfile {
  total_rows: number;
  total_columns: number;
  missing_value_count: number;
  duplicate_row_count: number;
  invalid_value_count: number;
  type_inconsistencies: string[];
  warnings: string[];
  observations: string[];
}

export interface DatasetVersion {
  id: string;
  version_number: string;
  parent_version_id: string | null;
  transformation_description: string;
  row_count: number;
  column_count: number;
  job_id: string | null;
  created_at: string;
}

export interface ProcessingJob {
  id: string;
  dataset_id: string;
  job_type: string;
  status: 'Pending' | 'Processing' | 'Completed' | 'Failed';
  progress_message: string | null;
  error_message: string | null;
  warnings: string[];
  created_at: string;
  completed_at: string | null;
}

export interface PDFTableSummary {
  table_id: string;
  page: number;
  row_count: number;
  column_count: number;
  columns: string[];
  sample_rows: unknown[][];
}

export interface SheetSummary {
  sheet_name: string;
  row_count: number;
  column_count: number;
  columns: string[];
}

export interface DatasetListItem {
  id: string;
  dataset_name: string;
  original_filename: string;
  file_format: string;
  total_rows: number;
  total_columns: number;
  file_size_bytes: number;
  upload_date: string;
  data_quality_summary: QualityProfile | null;
  processing_status: string;
  current_version: string | null;
  sql_ready: boolean;
}

export interface DatasetDetail extends DatasetListItem {
  workspace_id: string;
  available_sheets: string[];
  sheet_summaries: SheetSummary[];
  selected_sheet: string | null;
  pdf_tables: PDFTableSummary[];
  schema_columns: ColumnSchema[];
  versions: DatasetVersion[];
  processing_history: ProcessingJob[];
}

export interface DatasetPreview {
  dataset_id: string;
  version_number: string | null;
  page: number;
  page_size: number;
  total_rows: number;
  total_pages: number;
  columns: ColumnSchema[];
  rows: Record<string, unknown>[];
}

export interface UploadResponse {
  dataset_id: string;
  job_id: string;
  status: string;
  deduplicated: boolean;
  warnings: string[];
  dataset: DatasetDetail | null;
  sample_rows: Record<string, unknown>[];
}

function requireAccessToken(): string {
  const token = getStoredAccessToken();
  if (!token) {
    window.dispatchEvent(new CustomEvent('bi:unauthorized'));
    throw new Error('Authentication required or expired. Please sign in again.');
  }
  return token;
}

function mapStatusError(status: number, detail?: string): Error {
  if (status === 401) {
    window.dispatchEvent(new CustomEvent('bi:unauthorized'));
    return new Error(detail ?? 'Authentication required or session expired. Please sign in again.');
  }
  if (status === 403) {
    return new Error(detail ?? 'Insufficient permissions to perform this action.');
  }
  if (status === 413) {
    return new Error(detail ?? 'File is too large. Maximum allowed upload size is 50 MB.');
  }
  if (status === 415) {
    return new Error(detail ?? 'Unsupported file type. Allowed formats: CSV, XLSX, XLS, PDF, JSON.');
  }
  if (status === 422) {
    return new Error(detail ?? 'Invalid request or file validation error.');
  }
  if (status >= 500) {
    return new Error(
      detail ?? 'Unexpected backend failure. Please verify the API server is running and try again.',
    );
  }
  return new Error(detail ?? `Request failed with status ${status}`);
}

async function authorizedFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = requireAccessToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}

async function handleResponse<T>(resp: Response): Promise<T> {
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { detail?: string };
    throw mapStatusError(resp.status, err.detail);
  }
  return (await resp.json()) as T;
}

export function uploadDatasetFile(
  file: File,
  datasetName?: string,
  sheetName?: string,
  onProgress?: (percent: number) => void,
): Promise<UploadResponse> {
  const token = requireAccessToken();
  const formData = new FormData();
  formData.append('file', file);
  if (datasetName?.trim()) formData.append('dataset_name', datasetName.trim());
  if (sheetName?.trim()) formData.append('sheet_name', sheetName.trim());

  return new Promise<UploadResponse>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/datasets/upload');
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    // Do NOT set Content-Type manually; the browser sets multipart/form-data with boundary.

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(xhr.responseText);
      } catch {
        parsed = null;
      }

      if (xhr.status >= 200 && xhr.status < 300 && parsed) {
        resolve(parsed as UploadResponse);
        return;
      }

      const detail =
        parsed && typeof parsed === 'object' && 'detail' in parsed
          ? String((parsed as { detail?: unknown }).detail)
          : undefined;
      reject(mapStatusError(xhr.status, detail));
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading file. Please ensure the backend server is running.'));
    };

    xhr.send(formData);
  });
}

export async function getUploadStatus(jobId: string): Promise<ProcessingJob> {
  const resp = await authorizedFetch(`/api/datasets/upload/${encodeURIComponent(jobId)}/status`);
  return handleResponse<ProcessingJob>(resp);
}

export async function listDatasets(): Promise<DatasetListItem[]> {
  const resp = await authorizedFetch('/api/datasets');
  return handleResponse<DatasetListItem[]>(resp);
}

export async function getDatasetDetail(datasetId: string): Promise<DatasetDetail> {
  const resp = await authorizedFetch(`/api/datasets/${encodeURIComponent(datasetId)}`);
  return handleResponse<DatasetDetail>(resp);
}

export async function getDatasetPreview(
  datasetId: string,
  page = 1,
  pageSize = 15,
  search = '',
): Promise<DatasetPreview> {
  const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  if (search.trim()) params.set('search', search.trim());
  const resp = await authorizedFetch(
    `/api/datasets/${encodeURIComponent(datasetId)}/preview?${params.toString()}`,
  );
  return handleResponse<DatasetPreview>(resp);
}

export async function renameDataset(datasetId: string, displayName: string): Promise<DatasetDetail> {
  const resp = await authorizedFetch(`/api/datasets/${encodeURIComponent(datasetId)}/rename`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ display_name: displayName }),
  });
  return handleResponse<DatasetDetail>(resp);
}

export async function deleteDataset(datasetId: string): Promise<{ deleted: boolean }> {
  const resp = await authorizedFetch(`/api/datasets/${encodeURIComponent(datasetId)}`, {
    method: 'DELETE',
  });
  return handleResponse<{ deleted: boolean }>(resp);
}

export async function selectExcelSheet(datasetId: string, sheetName: string): Promise<DatasetDetail> {
  const resp = await authorizedFetch(`/api/datasets/${encodeURIComponent(datasetId)}/select-sheet`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sheet_name: sheetName }),
  });
  return handleResponse<DatasetDetail>(resp);
}

export async function confirmPdfTable(datasetId: string, tableId: string): Promise<DatasetDetail> {
  const resp = await authorizedFetch(`/api/datasets/${encodeURIComponent(datasetId)}/confirm-pdf-table`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ table_id: tableId }),
  });
  return handleResponse<DatasetDetail>(resp);
}

export async function markDatasetSqlReady(datasetId: string): Promise<{ dataset_id: string; sql_ready: boolean }> {
  const resp = await authorizedFetch(`/api/datasets/${encodeURIComponent(datasetId)}/sql-ready`, {
    method: 'POST',
  });
  return handleResponse<{ dataset_id: string; sql_ready: boolean }>(resp);
}

export async function downloadDatasetFile(datasetId: string, filename: string, version?: string): Promise<void> {
  const qs = version ? `?version=${encodeURIComponent(version)}` : '';
  const resp = await authorizedFetch(`/api/datasets/${encodeURIComponent(datasetId)}/download${qs}`);
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { detail?: string };
    throw mapStatusError(resp.status, err.detail);
  }
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
