import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent.parent
load_dotenv(BASE_DIR / ".env")


class Settings:
    PROJECT_NAME: str = "BUSINESS INTELLIGENCE"
    API_PREFIX: str = "/api"

    # Database: defaults to local SQLite for zero-config execution; supports PostgreSQL via DATABASE_URL
    STORAGE_ROOT: Path = Path(os.getenv("BI_STORAGE_ROOT", str(BASE_DIR / "backend" / "storage")))
    DATABASE_URL: str = os.getenv(
        "DATABASE_URL",
        f"sqlite:///{(BASE_DIR / 'backend' / 'storage' / 'bi.db').as_posix()}",
    )

    # Security & Auth
    JWT_SECRET: str = os.getenv("BI_JWT_SECRET", "dev-bi-secret-change-in-production-2026")
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("BI_TOKEN_EXPIRE_MINUTES", "480"))

    # File Upload Limits & Validation
    MAX_UPLOAD_SIZE_BYTES: int = int(os.getenv("BI_MAX_UPLOAD_BYTES", str(50 * 1024 * 1024)))  # 50 MB default
    ASYNC_THRESHOLD_BYTES: int = int(os.getenv("BI_ASYNC_THRESHOLD_BYTES", str(2 * 1024 * 1024)))  # 2 MB
    ALLOWED_EXTENSIONS: frozenset[str] = frozenset({".csv", ".xlsx", ".xls", ".pdf", ".json"})

    # Pagination
    DEFAULT_PREVIEW_LIMIT: int = 20
    MAX_PREVIEW_LIMIT: int = 100

    # CORS
    CORS_ORIGINS: list[str] = [
        o.strip()
        for o in os.getenv("BI_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
        if o.strip()
    ]


settings = Settings()
settings.STORAGE_ROOT.mkdir(parents=True, exist_ok=True)
(settings.STORAGE_ROOT / "originals").mkdir(parents=True, exist_ok=True)
(settings.STORAGE_ROOT / "processed").mkdir(parents=True, exist_ok=True)
