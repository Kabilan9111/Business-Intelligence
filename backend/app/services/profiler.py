from dataclasses import dataclass
from typing import Any
import math
import pandas as pd


@dataclass
class ColumnProfile:
    column_name: str
    ordinal_position: int
    data_type: str
    detected_format: str | None
    missing_count: int
    unique_count: int
    min_value: str | None
    max_value: str | None
    mean_value: float | None
    median_value: float | None


@dataclass
class DatasetProfileResult:
    total_rows: int
    total_columns: int
    missing_value_count: int
    duplicate_row_count: int
    invalid_value_count: int
    columns: list[ColumnProfile]
    type_inconsistencies: list[str]
    warnings: list[str]
    observations: list[str]


def _safe_float(val: Any) -> float | None:
    try:
        f = float(val)
        if math.isnan(f) or math.isinf(f):
            return None
        return round(f, 4)
    except (TypeError, ValueError):
        return None


def _is_datetime_series(series: pd.Series) -> bool:
    if pd.api.types.is_datetime64_any_dtype(series):
        return True
    non_null = series.dropna()
    if non_null.empty:
        return False
    sample = non_null.astype(str).head(50)
    # Require at least one date separator to avoid treating plain integers as timestamps
    has_date_syntax = sample.str.contains(r"[-/:T]", regex=True).mean() >= 0.8
    if not has_date_syntax:
        return False
    parsed = pd.to_datetime(sample, errors="coerce", format="mixed")
    return float(parsed.notna().mean()) >= 0.85


def profile_dataframe(df: pd.DataFrame) -> DatasetProfileResult:
    """
    Analyze a DataFrame without modifying or deleting any data.
    Produces schema metadata, numeric/date stats, and data quality observations.
    """
    total_rows = int(len(df))
    total_columns = int(len(df.columns))
    duplicate_row_count = int(df.duplicated().sum()) if total_rows > 0 else 0
    total_missing = 0
    invalid_value_count = 0

    columns: list[ColumnProfile] = []
    type_inconsistencies: list[str] = []
    warnings: list[str] = []
    observations: list[str] = []
    date_columns: list[str] = []

    for idx, col in enumerate(df.columns):
        series = df[col]
        col_name = str(col)
        missing_count = int(series.isna().sum())
        total_missing += missing_count
        non_null = series.dropna()
        unique_count = int(non_null.nunique()) if not non_null.empty else 0

        min_val: str | None = None
        max_val: str | None = None
        mean_val: float | None = None
        median_val: float | None = None
        detected_format: str | None = None

        if pd.api.types.is_bool_dtype(series):
            data_type = "boolean"
            detected_format = "true/false"
        elif pd.api.types.is_integer_dtype(series):
            data_type = "integer"
            detected_format = "int64"
            if not non_null.empty:
                min_val = str(int(non_null.min()))
                max_val = str(int(non_null.max()))
                mean_val = _safe_float(non_null.mean())
                median_val = _safe_float(non_null.median())
        elif pd.api.types.is_float_dtype(series):
            data_type = "float"
            detected_format = "decimal"
            if not non_null.empty:
                min_val = str(_safe_float(non_null.min()))
                max_val = str(_safe_float(non_null.max()))
                mean_val = _safe_float(non_null.mean())
                median_val = _safe_float(non_null.median())
        elif _is_datetime_series(series):
            data_type = "datetime"
            detected_format = "ISO-8601 / date"
            date_columns.append(col_name)
            parsed = pd.to_datetime(non_null, errors="coerce", format="mixed").dropna()
            if not parsed.empty:
                min_val = parsed.min().isoformat()
                max_val = parsed.max().isoformat()
            failed_parses = int(len(non_null) - len(parsed))
            if failed_parses > 0:
                invalid_value_count += failed_parses
                type_inconsistencies.append(
                    f"Column '{col_name}' contains {failed_parses} unparseable date value(s)."
                )
        else:
            data_type = "string"
            detected_format = "text"
            if not non_null.empty:
                as_str = non_null.astype(str)
                # Check for mixed numeric/string values
                numeric_coerced = pd.to_numeric(as_str, errors="coerce")
                numeric_ratio = float(numeric_coerced.notna().mean())
                if 0.2 <= numeric_ratio < 0.95:
                    bad_count = int(numeric_coerced.isna().sum())
                    invalid_value_count += bad_count
                    type_inconsistencies.append(
                        f"Column '{col_name}' has mixed types ({numeric_ratio:.0%} numeric, {bad_count} non-numeric entries)."
                    )
                min_val = str(as_str.min())[:120]
                max_val = str(as_str.max())[:120]

        if total_rows > 0 and missing_count > 0:
            pct = (missing_count / total_rows) * 100
            if pct >= 25:
                warnings.append(f"Column '{col_name}' is missing {pct:.1f}% of values ({missing_count}/{total_rows}).")

        columns.append(
            ColumnProfile(
                column_name=col_name,
                ordinal_position=idx,
                data_type=data_type,
                detected_format=detected_format,
                missing_count=missing_count,
                unique_count=unique_count,
                min_value=min_val,
                max_value=max_val,
                mean_value=mean_val,
                median_value=median_val,
            )
        )

    if total_rows == 0:
        warnings.append("Dataset contains headers only (0 data rows).")
    if duplicate_row_count > 0:
        observations.append(f"Detected {duplicate_row_count} exact duplicate row(s).")
    if total_missing > 0:
        observations.append(f"Detected {total_missing} missing cell(s) across {total_columns} column(s).")
    else:
        observations.append("No missing values detected.")
    if date_columns:
        observations.append(f"Identified date/time column(s): {', '.join(date_columns)}.")
    if not type_inconsistencies and total_rows > 0:
        observations.append("Column data types are consistent across sampled values.")

    return DatasetProfileResult(
        total_rows=total_rows,
        total_columns=total_columns,
        missing_value_count=total_missing,
        duplicate_row_count=duplicate_row_count,
        invalid_value_count=invalid_value_count,
        columns=columns,
        type_inconsistencies=type_inconsistencies,
        warnings=warnings,
        observations=observations,
    )
