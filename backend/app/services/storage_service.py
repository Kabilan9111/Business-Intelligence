import hashlib
import re
from pathlib import Path
from fastapi import HTTPException, UploadFile, status
from ..core.config import settings

SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._-]+")


def sanitize_filename(filename: str) -> str:
    """Strip directory components and unsafe characters to prevent path traversal."""
    base = Path(filename or "dataset").name
    cleaned = SAFE_NAME_RE.sub("_", base).strip("._")
    return cleaned[:180] if cleaned else "dataset"


def resolve_safe_storage_path(relative_or_abs: str) -> Path:
    """Ensure resolved path stays strictly inside settings.STORAGE_ROOT."""
    root = settings.STORAGE_ROOT.resolve()
    candidate = Path(relative_or_abs)
    if not candidate.is_absolute():
        candidate = root / candidate
    resolved = candidate.resolve()
    if root not in resolved.parents and resolved != root:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid storage path.")
    return resolved


async def save_upload_streaming(
    upload_file: UploadFile,
    workspace_id: str,
    dataset_id: str,
    safe_filename: str,
) -> tuple[Path, int, str]:
    """
    Stream an uploaded file to disk in chunks without loading large files into memory.
    Enforces MAX_UPLOAD_SIZE_BYTES and empty-file checks.
    Returns (absolute_path, byte_size, sha256_hex).
    """
    target_dir = resolve_safe_storage_path(f"originals/{sanitize_filename(workspace_id)}/{sanitize_filename(dataset_id)}")
    target_dir.mkdir(parents=True, exist_ok=True)
    target_path = resolve_safe_storage_path(str(target_dir / safe_filename))

    hasher = hashlib.sha256()
    total_bytes = 0
    chunk_size = 1024 * 1024  # 1 MB chunks

    try:
        with target_path.open("wb") as out:
            while True:
                chunk = await upload_file.read(chunk_size)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > settings.MAX_UPLOAD_SIZE_BYTES:
                    out.close()
                    target_path.unlink(missing_ok=True)
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=f"File exceeds maximum allowed size of {settings.MAX_UPLOAD_SIZE_BYTES // (1024 * 1024)} MB.",
                    )
                hasher.update(chunk)
                out.write(chunk)
    except HTTPException:
        raise
    except Exception as exc:
        target_path.unlink(missing_ok=True)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to store uploaded file.") from exc

    if total_bytes == 0:
        target_path.unlink(missing_ok=True)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty (0 bytes).")

    return target_path, total_bytes, hasher.hexdigest()


def get_processed_csv_path(workspace_id: str, dataset_id: str, version_number: str) -> Path:
    target_dir = resolve_safe_storage_path(f"processed/{sanitize_filename(workspace_id)}/{sanitize_filename(dataset_id)}")
    target_dir.mkdir(parents=True, exist_ok=True)
    return resolve_safe_storage_path(str(target_dir / f"{sanitize_filename(version_number)}.csv"))
