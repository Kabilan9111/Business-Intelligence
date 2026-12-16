from datetime import datetime
from typing import Any
from pydantic import BaseModel, Field


class ColumnSchemaOut(BaseModel):
    column_name: str
    ordinal_position: int
    data_type: str
    detected_format: str | None = None
    missing_count: int
    unique_count: int
    min_value: str | None = None
    max_value: str | None = None
    mean_value: float | None = None
    median_value: float | None = None


class QualityProfileOut(BaseModel):
    total_rows: int
    total_columns: int
    missing_value_count: int
    duplicate_row_count: int
    invalid_value_count: int
    type_inconsistencies: list[str]
    warnings: list[str]
    observations: list[str]


class DatasetVersionOut(BaseModel):
    id: str
    version_number: str
    parent_version_id: str | None = None
    transformation_description: str
    row_count: int
    column_count: int
    job_id: str | None = None
    created_at: datetime


class ProcessingJobOut(BaseModel):
    id: str
    dataset_id: str
    job_type: str
    status: str
    progress_message: str | None = None
    error_message: str | None = None
    warnings: list[str] = []
    created_at: datetime
    completed_at: datetime | None = None


class PDFTableSummaryOut(BaseModel):
    table_id: str
    page: int
    row_count: int
    column_count: int
    columns: list[str]
    sample_rows: list[list[Any]]


class DatasetListItemOut(BaseModel):
    id: str
    dataset_name: str
    original_filename: str
    file_format: str
    total_rows: int
    total_columns: int
    file_size_bytes: int
    upload_date: datetime
    data_quality_summary: QualityProfileOut | None = None
    processing_status: str
    current_version: str | None = None
    sql_ready: bool = False


class SheetSummaryOut(BaseModel):
    sheet_name: str
    row_count: int
    column_count: int
    columns: list[str] = []


class DatasetDetailOut(DatasetListItemOut):
    workspace_id: str
    available_sheets: list[str] = []
    sheet_summaries: list[SheetSummaryOut] = []
    selected_sheet: str | None = None
    pdf_tables: list[PDFTableSummaryOut] = []
    schema_columns: list[ColumnSchemaOut] = []
    versions: list[DatasetVersionOut] = []
    processing_history: list[ProcessingJobOut] = []


class DatasetPreviewOut(BaseModel):
    dataset_id: str
    version_number: str | None = None
    page: int
    page_size: int
    total_rows: int
    total_pages: int
    columns: list[ColumnSchemaOut]
    rows: list[dict[str, Any]]


class UploadResponseOut(BaseModel):
    dataset_id: str
    job_id: str
    status: str
    deduplicated: bool = False
    warnings: list[str] = []
    dataset: DatasetDetailOut | None = None
    sample_rows: list[dict[str, Any]] = []


class RenameDatasetIn(BaseModel):
    display_name: str = Field(..., min_length=1, max_length=255)


class SelectSheetIn(BaseModel):
    sheet_name: str = Field(..., min_length=1, max_length=128)


class ConfirmPDFTableIn(BaseModel):
    table_id: str = Field(..., min_length=1, max_length=64)
