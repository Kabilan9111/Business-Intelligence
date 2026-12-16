import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
import pandas as pd
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session
from ..core.auth import get_current_user, require_analyst
from ..core.config import settings
from ..core.logging_config import logger
from ..db.database import get_db
from ..db.models import Dataset, DatasetVersion, ProcessingJob, User
from ..schemas.datasets import (
    ColumnSchemaOut,
    ConfirmPDFTableIn,
    DatasetDetailOut,
    DatasetListItemOut,
    DatasetPreviewOut,
    DatasetVersionOut,
    ProcessingJobOut,
    QualityProfileOut,
    RenameDatasetIn,
    SelectSheetIn,
    UploadResponseOut,
)
from ..services.dataset_service import (
    _get_current_version,
    _json_loads,
    _persist_structured_version,
    _quality_to_out,
    build_dataset_detail,
    build_dataset_list_item,
    execute_processing_job,
    get_workspace_dataset,
    read_paginated_preview,
)
from ..services.file_processor import process_uploaded_file, validate_magic_bytes
from ..services.storage_service import resolve_safe_storage_path, sanitize_filename, save_upload_streaming

router = APIRouter(prefix="/api/datasets", tags=["datasets"])


@router.post("/upload", response_model=UploadResponseOut)
async def upload_dataset(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    dataset_name: str | None = Form(default=None),
    sheet_name: str | None = Form(default=None),
    user: User = Depends(require_analyst),
    db: Session = Depends(get_db),
):
    original_filename = sanitize_filename(file.filename or "dataset")
    ext = Path(original_filename).suffix.lower()
    if ext not in settings.ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported file format '{ext}'. Allowed formats: CSV, XLSX, XLS, PDF, JSON.",
        )

    dataset_id = str(uuid.uuid4())
    stored_path, byte_size, content_hash = await save_upload_streaming(
        upload_file=file,
        workspace_id=user.workspace_id,
        dataset_id=dataset_id,
        safe_filename=original_filename,
    )

    # Validate magic bytes / binary safety immediately
    try:
        validate_magic_bytes(stored_path, ext)
    except HTTPException:
        db.rollback()
        stored_path.unlink(missing_ok=True)
        raise

    # Idempotency check: prevent duplicate dataset records on repeated upload requests
    existing = db.scalar(
        select(Dataset).where(
            Dataset.workspace_id == user.workspace_id,
            Dataset.content_hash == content_hash,
            Dataset.original_filename == original_filename,
            Dataset.is_deleted.is_(False),
        )
    )
    if existing is not None:
        stored_path.unlink(missing_ok=True)
        latest_job = existing.jobs[0] if existing.jobs else None
        preview = read_paginated_preview(db, existing, page=1, page_size=15)
        return UploadResponseOut(
            dataset_id=existing.id,
            job_id=latest_job.id if latest_job else "",
            status=existing.status,
            deduplicated=True,
            warnings=["Identical file already exists in this workspace; returning existing dataset."],
            dataset=build_dataset_detail(db, existing),
            sample_rows=preview.rows,
        )

    display_name = (dataset_name or Path(original_filename).stem).strip()[:255] or "Untitled Dataset"
    ds = Dataset(
        id=dataset_id,
        workspace_id=user.workspace_id,
        owner_user_id=user.id,
        display_name=display_name,
        original_filename=original_filename,
        file_format=ext.lstrip("."),
        file_size_bytes=byte_size,
        content_hash=content_hash,
        original_storage_path=str(stored_path),
        status="Pending",
    )
    db.add(ds)
    db.flush()

    job = ProcessingJob(
        dataset_id=ds.id,
        workspace_id=user.workspace_id,
        user_id=user.id,
        job_type="ingest",
        status="Pending",
        progress_message="Queued for processing.",
    )
    db.add(job)
    db.commit()

    # Large files run in background; small files run inline so immediate preview is returned
    if byte_size > settings.ASYNC_THRESHOLD_BYTES:
        background_tasks.add_task(execute_processing_job, ds.id, job.id, sheet_name)
        return UploadResponseOut(
            dataset_id=ds.id,
            job_id=job.id,
            status="Pending",
            warnings=["Large file queued for background processing. Poll job status for completion."],
        )

    execute_processing_job(ds.id, job.id, sheet_name=sheet_name)
    db.expire_all()
    ds_refreshed = get_workspace_dataset(db, ds.id, user)
    job_refreshed = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job.id))

    if ds_refreshed.status == "Failed":
        error_msg = job_refreshed.error_message if job_refreshed else "Dataset processing failed."
        stored_path.unlink(missing_ok=True)
        db.delete(ds_refreshed)
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=error_msg,
        )

    preview = read_paginated_preview(db, ds_refreshed, page=1, page_size=15)
    warnings = _json_loads(job_refreshed.warnings_json if job_refreshed else None, [])

    return UploadResponseOut(
        dataset_id=ds_refreshed.id,
        job_id=job.id,
        status=ds_refreshed.status,
        warnings=warnings,
        dataset=build_dataset_detail(db, ds_refreshed),
        sample_rows=preview.rows,
    )


@router.get("/upload/{job_id}/status", response_model=ProcessingJobOut)
def get_upload_status(
    job_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    job = db.scalar(
        select(ProcessingJob).where(
            ProcessingJob.id == job_id,
            ProcessingJob.workspace_id == user.workspace_id,
        )
    )
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Processing job not found.")

    return ProcessingJobOut(
        id=job.id,
        dataset_id=job.dataset_id,
        job_type=job.job_type,
        status=job.status,
        progress_message=job.progress_message,
        error_message=job.error_message,
        warnings=_json_loads(job.warnings_json, []),
        created_at=job.created_at,
        completed_at=job.completed_at,
    )


@router.get("", response_model=list[DatasetListItemOut])
def list_datasets(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    datasets = db.scalars(
        select(Dataset)
        .where(
            Dataset.workspace_id == user.workspace_id,
            Dataset.is_deleted.is_(False),
        )
        .order_by(Dataset.created_at.desc())
    ).all()
    return [build_dataset_list_item(db, ds) for ds in datasets]


@router.get("/{dataset_id}", response_model=DatasetDetailOut)
def get_dataset_detail(
    dataset_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ds = get_workspace_dataset(db, dataset_id, user)
    return build_dataset_detail(db, ds)


@router.get("/{dataset_id}/preview", response_model=DatasetPreviewOut)
def preview_dataset(
    dataset_id: str,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=settings.DEFAULT_PREVIEW_LIMIT, ge=1, le=settings.MAX_PREVIEW_LIMIT),
    search: str | None = Query(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ds = get_workspace_dataset(db, dataset_id, user)
    return read_paginated_preview(db, ds, page=page, page_size=page_size, search=search)


@router.get("/{dataset_id}/schema", response_model=list[ColumnSchemaOut])
def get_dataset_schema(
    dataset_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ds = get_workspace_dataset(db, dataset_id, user)
    ver = _get_current_version(db, ds)
    if ver is None:
        return []
    return [
        ColumnSchemaOut(
            column_name=c.column_name,
            ordinal_position=c.ordinal_position,
            data_type=c.data_type,
            detected_format=c.detected_format,
            missing_count=c.missing_count,
            unique_count=c.unique_count,
            min_value=c.min_value,
            max_value=c.max_value,
            mean_value=c.mean_value,
            median_value=c.median_value,
        )
        for c in ver.columns
    ]


@router.get("/{dataset_id}/quality", response_model=QualityProfileOut)
def get_dataset_quality(
    dataset_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ds = get_workspace_dataset(db, dataset_id, user)
    ver = _get_current_version(db, ds)
    qp = _quality_to_out(ver.quality_profile if ver else None)
    if qp is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Data quality profile not available yet.")
    return qp


@router.get("/{dataset_id}/versions", response_model=list[DatasetVersionOut])
def get_dataset_versions(
    dataset_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ds = get_workspace_dataset(db, dataset_id, user)
    return [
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


@router.patch("/{dataset_id}/rename", response_model=DatasetDetailOut)
def rename_dataset(
    dataset_id: str,
    payload: RenameDatasetIn,
    user: User = Depends(require_analyst),
    db: Session = Depends(get_db),
):
    ds = get_workspace_dataset(db, dataset_id, user)
    new_name = payload.display_name.strip()
    if not new_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Dataset name cannot be empty.")
    ds.display_name = new_name
    db.commit()
    db.refresh(ds)
    return build_dataset_detail(db, ds)


@router.get("/{dataset_id}/download")
def download_dataset(
    dataset_id: str,
    version: str | None = Query(default=None, description="Specific version number (e.g., v1, v2) or 'original'"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ds = get_workspace_dataset(db, dataset_id, user)

    if version and version != "original":
        ver = db.scalar(
            select(DatasetVersion).where(
                DatasetVersion.dataset_id == ds.id,
                DatasetVersion.version_number == version,
            )
        )
        if ver is None or not ver.processed_data_path:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Requested dataset version not found.")
        target_path = resolve_safe_storage_path(ver.processed_data_path)
        download_name = f"{sanitize_filename(ds.display_name)}_{ver.version_number}.csv"
        return FileResponse(path=target_path, filename=download_name, media_type="text/csv")

    target_path = resolve_safe_storage_path(ds.original_storage_path)
    return FileResponse(path=target_path, filename=ds.original_filename, media_type="application/octet-stream")


@router.delete("/{dataset_id}")
def delete_dataset(
    dataset_id: str,
    user: User = Depends(require_analyst),
    db: Session = Depends(get_db),
):
    ds = get_workspace_dataset(db, dataset_id, user)
    # Soft delete preserves version lineage and avoids breaking dependent queries, reports, or dashboards
    ds.is_deleted = True
    ds.deleted_at = datetime.now(timezone.utc)
    ds.sql_ready = False
    db.commit()
    logger.info("Soft-deleted dataset %s in workspace %s by user %s", ds.id, user.workspace_id, user.id)
    return {
        "deleted": True,
        "dataset_id": ds.id,
        "strategy": "soft_delete",
        "preserved_versions": len(ds.versions),
    }


@router.post("/{dataset_id}/select-sheet", response_model=DatasetDetailOut)
def select_excel_sheet(
    dataset_id: str,
    payload: SelectSheetIn,
    user: User = Depends(require_analyst),
    db: Session = Depends(get_db),
):
    ds = get_workspace_dataset(db, dataset_id, user)
    if ds.file_format not in ("xlsx", "xls"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Sheet selection applies only to Excel datasets.")

    sheets = _json_loads(ds.available_sheets_json, [])
    if payload.sheet_name not in sheets:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Sheet '{payload.sheet_name}' not found in workbook.")

    file_path = resolve_safe_storage_path(ds.original_storage_path)
    result = process_uploaded_file(file_path, f".{ds.file_format}", sheet_name=payload.sheet_name)
    if result.dataframe is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Selected sheet produced no tabular data.")

    job = ProcessingJob(
        dataset_id=ds.id,
        workspace_id=user.workspace_id,
        user_id=user.id,
        job_type="sheet_extract",
        status="Completed",
        progress_message=f"Extracted worksheet '{payload.sheet_name}'.",
        completed_at=datetime.now(timezone.utc),
    )
    db.add(job)
    db.flush()

    ds.selected_sheet = payload.sheet_name
    _persist_structured_version(
        db=db,
        ds=ds,
        job=job,
        df=result.dataframe,
        transformation_description=f"Extracted Excel worksheet '{payload.sheet_name}'",
        extra_warnings=result.warnings,
    )
    db.commit()
    db.refresh(ds)
    return build_dataset_detail(db, ds)


@router.post("/{dataset_id}/confirm-pdf-table", response_model=DatasetDetailOut)
def confirm_pdf_table(
    dataset_id: str,
    payload: ConfirmPDFTableIn,
    user: User = Depends(require_analyst),
    db: Session = Depends(get_db),
):
    ds = get_workspace_dataset(db, dataset_id, user)
    if ds.file_format != "pdf":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="PDF table import applies only to PDF datasets.")

    tables = _json_loads(ds.pdf_tables_json, [])
    chosen = next((t for t in tables if t["table_id"] == payload.table_id), None)
    if chosen is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected PDF table not found.")

    df = pd.DataFrame(chosen["rows"], columns=chosen["columns"])
    job = ProcessingJob(
        dataset_id=ds.id,
        workspace_id=user.workspace_id,
        user_id=user.id,
        job_type="pdf_table_import",
        status="Completed",
        progress_message=f"Imported PDF table {payload.table_id} (page {chosen['page']}).",
        completed_at=datetime.now(timezone.utc),
    )
    db.add(job)
    db.flush()

    _persist_structured_version(
        db=db,
        ds=ds,
        job=job,
        df=df,
        transformation_description=f"Imported reviewed PDF table {payload.table_id} (page {chosen['page']})",
    )
    db.commit()
    db.refresh(ds)
    return build_dataset_detail(db, ds)


@router.post("/{dataset_id}/sql-ready")
def mark_sql_ready(
    dataset_id: str,
    user: User = Depends(require_analyst),
    db: Session = Depends(get_db),
):
    ds = get_workspace_dataset(db, dataset_id, user)
    ver = _get_current_version(db, ds)
    if ver is None or not ver.processed_data_path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Dataset has no structured tabular version ready for SQL analysis.",
        )
    ds.sql_ready = True
    db.commit()
    return {
        "dataset_id": ds.id,
        "dataset_name": ds.display_name,
        "version": ver.version_number,
        "sql_ready": True,
    }
