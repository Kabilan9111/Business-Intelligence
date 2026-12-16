import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
import pandas as pd
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session
from ..core.logging_config import logger
from ..db.database import SessionLocal
from ..db.models import (
    DataQualityProfile,
    Dataset,
    DatasetColumn,
    DatasetVersion,
    ProcessingJob,
    User,
)
from ..schemas.datasets import (
    ColumnSchemaOut,
    DatasetDetailOut,
    DatasetListItemOut,
    DatasetPreviewOut,
    DatasetVersionOut,
    PDFTableSummaryOut,
    ProcessingJobOut,
    QualityProfileOut,
    SheetSummaryOut,
)
from .file_processor import ExtractedPDFTable, process_uploaded_file
from .profiler import profile_dataframe
from .storage_service import get_processed_csv_path, resolve_safe_storage_path


def _json_loads(raw: str | None, default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return default


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def get_workspace_dataset(db: Session, dataset_id: str, user: User) -> Dataset:
    ds = db.scalar(
        select(Dataset).where(
            Dataset.id == dataset_id,
            Dataset.workspace_id == user.workspace_id,
            Dataset.is_deleted.is_(False),
        )
    )
    if ds is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found in your workspace.")
    return ds


def _get_current_version(db: Session, ds: Dataset) -> DatasetVersion | None:
    if ds.current_version_id:
        ver = db.scalar(select(DatasetVersion).where(DatasetVersion.id == ds.current_version_id))
        if ver is not None:
            return ver
    return db.scalar(
        select(DatasetVersion)
        .where(DatasetVersion.dataset_id == ds.id)
        .order_by(DatasetVersion.created_at.desc())
    )


def _quality_to_out(qp: DataQualityProfile | None) -> QualityProfileOut | None:
    if qp is None:
        return None
    return QualityProfileOut(
        total_rows=qp.total_rows,
        total_columns=qp.total_columns,
        missing_value_count=qp.missing_value_count,
        duplicate_row_count=qp.duplicate_row_count,
        invalid_value_count=qp.invalid_value_count,
        type_inconsistencies=_json_loads(qp.type_inconsistencies_json, []),
        warnings=_json_loads(qp.warnings_json, []),
        observations=_json_loads(qp.observations_json, []),
    )


def _column_to_out(col: DatasetColumn) -> ColumnSchemaOut:
    return ColumnSchemaOut(
        column_name=col.column_name,
        ordinal_position=col.ordinal_position,
        data_type=col.data_type,
        detected_format=col.detected_format,
        missing_count=col.missing_count,
        unique_count=col.unique_count,
        min_value=col.min_value,
        max_value=col.max_value,
        mean_value=col.mean_value,
        median_value=col.median_value,
    )


def build_dataset_list_item(db: Session, ds: Dataset) -> DatasetListItemOut:
    ver = _get_current_version(db, ds)
    qp = ver.quality_profile if ver else None
    return DatasetListItemOut(
        id=ds.id,
        dataset_name=ds.display_name,
        original_filename=ds.original_filename,
        file_format=ds.file_format,
        total_rows=ds.total_rows,
        total_columns=ds.total_columns,
        file_size_bytes=ds.file_size_bytes,
        upload_date=ds.created_at,
        data_quality_summary=_quality_to_out(qp),
        processing_status=ds.status,
        current_version=ver.version_number if ver else None,
        sql_ready=ds.sql_ready,
    )


def build_dataset_detail(db: Session, ds: Dataset) -> DatasetDetailOut:
    ver = _get_current_version(db, ds)
    qp = ver.quality_profile if ver else None
    cols = [_column_to_out(c) for c in ver.columns] if ver else []
    versions = [
        DatasetVersionOut(
            id=v.id,
            version_number=v.version_number,
            parent_version_id=v.parent_version_id,
            transformation_description=v.transformation_description,
            row_count=v.row_count,
            column_count=v.column_count,
            job_id=v.job_id,
            created_at=v.created_at,
        )
        for v in ds.versions
    ]
    jobs = [
        ProcessingJobOut(
            id=j.id,
            dataset_id=j.dataset_id,
            job_type=j.job_type,
            status=j.status,
            progress_message=j.progress_message,
            error_message=j.error_message,
            warnings=_json_loads(j.warnings_json, []),
            created_at=j.created_at,
            completed_at=j.completed_at,
        )
        for j in ds.jobs
    ]
    raw_pdf_tables = _json_loads(ds.pdf_tables_json, [])
    pdf_tables = [
        PDFTableSummaryOut(
            table_id=t["table_id"],
            page=t["page"],
            row_count=t["row_count"],
            column_count=t["column_count"],
            columns=t["columns"],
            sample_rows=t["rows"][:10],
        )
        for t in raw_pdf_tables
    ]

    available_sheets = _json_loads(ds.available_sheets_json, [])
    sheet_summaries: list[SheetSummaryOut] = []
    if ds.file_format in ("xlsx", "xls") and available_sheets:
        try:
            excel_path = resolve_safe_storage_path(ds.original_storage_path)
            for s_name in available_sheets:
                s_df = pd.read_excel(excel_path, sheet_name=s_name)
                sheet_summaries.append(
                    SheetSummaryOut(
                        sheet_name=s_name,
                        row_count=int(len(s_df)),
                        column_count=int(len(s_df.columns)),
                        columns=[str(c) for c in s_df.columns],
                    )
                )
        except Exception:
            sheet_summaries = []

    return DatasetDetailOut(
        id=ds.id,
        workspace_id=ds.workspace_id,
        dataset_name=ds.display_name,
        original_filename=ds.original_filename,
        file_format=ds.file_format,
        total_rows=ds.total_rows,
        total_columns=ds.total_columns,
        file_size_bytes=ds.file_size_bytes,
        upload_date=ds.created_at,
        data_quality_summary=_quality_to_out(qp),
        processing_status=ds.status,
        current_version=ver.version_number if ver else None,
        sql_ready=ds.sql_ready,
        available_sheets=available_sheets,
        sheet_summaries=sheet_summaries,
        selected_sheet=ds.selected_sheet,
        pdf_tables=pdf_tables,
        schema_columns=cols,
        versions=versions,
        processing_history=jobs,
    )


def _persist_structured_version(
    db: Session,
    ds: Dataset,
    job: ProcessingJob,
    df: pd.DataFrame,
    transformation_description: str,
    extra_warnings: list[str] | None = None,
) -> DatasetVersion:
    next_num = len(ds.versions) + 1
    version_number = f"v{next_num}"
    parent_id = ds.current_version_id

    processed_path = get_processed_csv_path(ds.workspace_id, ds.id, version_number)
    df.to_csv(processed_path, index=False)

    profile = profile_dataframe(df)
    all_warnings = list(extra_warnings or []) + profile.warnings

    version = DatasetVersion(
        dataset_id=ds.id,
        version_number=version_number,
        parent_version_id=parent_id,
        transformation_description=transformation_description,
        storage_path=ds.original_storage_path,
        processed_data_path=str(processed_path),
        row_count=profile.total_rows,
        column_count=profile.total_columns,
        job_id=job.id,
    )
    db.add(version)
    db.flush()

    for col_prof in profile.columns:
        db.add(
            DatasetColumn(
                dataset_version_id=version.id,
                column_name=col_prof.column_name,
                ordinal_position=col_prof.ordinal_position,
                data_type=col_prof.data_type,
                detected_format=col_prof.detected_format,
                missing_count=col_prof.missing_count,
                unique_count=col_prof.unique_count,
                min_value=col_prof.min_value,
                max_value=col_prof.max_value,
                mean_value=col_prof.mean_value,
                median_value=col_prof.median_value,
            )
        )

    db.add(
        DataQualityProfile(
            dataset_version_id=version.id,
            total_rows=profile.total_rows,
            total_columns=profile.total_columns,
            missing_value_count=profile.missing_value_count,
            duplicate_row_count=profile.duplicate_row_count,
            invalid_value_count=profile.invalid_value_count,
            type_inconsistencies_json=json.dumps(profile.type_inconsistencies),
            warnings_json=json.dumps(all_warnings),
            observations_json=json.dumps(profile.observations),
        )
    )

    ds.current_version_id = version.id
    ds.total_rows = profile.total_rows
    ds.total_columns = profile.total_columns
    ds.sql_ready = True
    job.warnings_json = json.dumps(all_warnings)
    return version


def execute_processing_job(
    dataset_id: str,
    job_id: str,
    sheet_name: str | None = None,
) -> None:
    """Process an uploaded file and persist extracted schema, quality profile, and v1 data."""
    with SessionLocal() as db:
        ds = db.scalar(select(Dataset).where(Dataset.id == dataset_id))
        job = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
        if ds is None or job is None:
            return

        try:
            ds.status = "Processing"
            job.status = "Processing"
            job.progress_message = "Validating file"
            db.commit()

            file_path = resolve_safe_storage_path(ds.original_storage_path)
            ext = Path(ds.original_filename).suffix.lower()

            job.progress_message = "Extracting data"
            db.commit()
            result = process_uploaded_file(file_path, ext, sheet_name=sheet_name)

            if result.available_sheets:
                ds.available_sheets_json = json.dumps(result.available_sheets)
                ds.selected_sheet = result.selected_sheet

            if result.file_format == "pdf":
                job.progress_message = "Saving dataset"
                db.commit()
                serialized_tables = [
                    {
                        "table_id": t.table_id,
                        "page": t.page,
                        "row_count": t.row_count,
                        "column_count": t.column_count,
                        "columns": t.columns,
                        "rows": t.rows,
                    }
                    for t in result.pdf_tables
                ]
                ds.pdf_tables_json = json.dumps(serialized_tables)
                ds.status = "Completed"
                ds.sql_ready = False
                job.status = "Completed"
                job.warnings_json = json.dumps(result.warnings)
                job.progress_message = (
                    f"Extracted {len(result.pdf_tables)} PDF table(s) for review."
                    if result.pdf_tables
                    else "PDF processed (no structured tables found)."
                )
                job.completed_at = _utcnow()
                db.commit()
                return

            if result.dataframe is not None:
                job.progress_message = "Analysing data structure"
                db.commit()
                job.progress_message = "Generating data profile"
                db.commit()
                _persist_structured_version(
                    db=db,
                    ds=ds,
                    job=job,
                    df=result.dataframe,
                    transformation_description="Initial upload ingestion (v1)",
                    extra_warnings=result.warnings,
                )
                ds.status = "Completed"
                job.status = "Completed"
                job.progress_message = "Saving dataset"
                job.completed_at = _utcnow()
                db.commit()
                logger.info("Processed dataset %s (%s rows, %s cols)", ds.id, ds.total_rows, ds.total_columns)
        except HTTPException as exc:
            db.rollback()
            ds_err = db.scalar(select(Dataset).where(Dataset.id == dataset_id))
            job_err = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
            if ds_err is not None:
                ds_err.status = "Failed"
            if job_err is not None:
                job_err.status = "Failed"
                job_err.error_message = str(exc.detail)
                job_err.progress_message = "Processing failed."
                job_err.completed_at = _utcnow()
            db.commit()
            logger.warning("Dataset %s processing failed: %s", dataset_id, exc.detail)
        except Exception:
            db.rollback()
            ds_err = db.scalar(select(Dataset).where(Dataset.id == dataset_id))
            job_err = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
            if ds_err is not None:
                ds_err.status = "Failed"
            if job_err is not None:
                job_err.status = "Failed"
                job_err.error_message = "Unable to process the uploaded file. Please verify the file format and contents."
                job_err.progress_message = "Processing failed."
                job_err.completed_at = _utcnow()
            db.commit()
            logger.exception("Unexpected error processing dataset %s", dataset_id)


def read_paginated_preview(
    db: Session,
    ds: Dataset,
    page: int,
    page_size: int,
    search: str | None = None,
) -> DatasetPreviewOut:
    ver = _get_current_version(db, ds)
    if ver is None or not ver.processed_data_path:
        return DatasetPreviewOut(
            dataset_id=ds.id,
            version_number=ver.version_number if ver else None,
            page=page,
            page_size=page_size,
            total_rows=0,
            total_pages=0,
            columns=[],
            rows=[],
        )

    csv_path = resolve_safe_storage_path(ver.processed_data_path)
    cols_out = [_column_to_out(c) for c in ver.columns]

    if search and search.strip():
        needle = search.strip().lower()
        matched_rows: list[dict[str, Any]] = []
        total_matched = 0
        start_idx = (page - 1) * page_size
        end_idx = start_idx + page_size

        for chunk in pd.read_csv(csv_path, chunksize=5000):
            mask = chunk.astype(str).apply(lambda col: col.str.lower().str.contains(needle, regex=False, na=False)).any(axis=1)
            filtered = chunk[mask]
            for record in filtered.where(pd.notna(filtered), None).to_dict(orient="records"):
                if start_idx <= total_matched < end_idx:
                    matched_rows.append(record)
                total_matched += 1

        total_pages = math.ceil(total_matched / page_size) if total_matched > 0 else 0
        return DatasetPreviewOut(
            dataset_id=ds.id,
            version_number=ver.version_number,
            page=page,
            page_size=page_size,
            total_rows=total_matched,
            total_pages=total_pages,
            columns=cols_out,
            rows=matched_rows,
        )

    # Efficient chunked/windowed read without loading entire dataset into memory
    total_rows = ver.row_count
    total_pages = math.ceil(total_rows / page_size) if total_rows > 0 else 0
    if total_rows == 0 or page > max(total_pages, 1):
        return DatasetPreviewOut(
            dataset_id=ds.id,
            version_number=ver.version_number,
            page=page,
            page_size=page_size,
            total_rows=total_rows,
            total_pages=total_pages,
            columns=cols_out,
            rows=[],
        )

    skip = (page - 1) * page_size
    skip_rows = range(1, skip + 1) if skip > 0 else None
    df_page = pd.read_csv(csv_path, skiprows=skip_rows, nrows=page_size)
    rows = df_page.where(pd.notna(df_page), None).to_dict(orient="records")

    return DatasetPreviewOut(
        dataset_id=ds.id,
        version_number=ver.version_number,
        page=page,
        page_size=page_size,
        total_rows=total_rows,
        total_pages=total_pages,
        columns=cols_out,
        rows=rows,
    )
