import json
import shutil
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
import pymupdf
import openpyxl
import pandas as pd
import pytesseract
from PIL import Image
from fastapi import HTTPException, status


@dataclass
class ExtractedPDFTable:
    table_id: str
    page: int
    row_count: int
    column_count: int
    columns: list[str]
    rows: list[list[Any]]


@dataclass
class SheetSummary:
    sheet_name: str
    row_count: int
    column_count: int
    columns: list[str]


@dataclass
class ProcessedFileResult:
    file_format: str
    dataframe: pd.DataFrame | None = None
    available_sheets: list[str] = field(default_factory=list)
    sheet_summaries: list[SheetSummary] = field(default_factory=list)
    selected_sheet: str | None = None
    pdf_tables: list[ExtractedPDFTable] = field(default_factory=list)
    pdf_text_excerpt: str | None = None
    warnings: list[str] = field(default_factory=list)
    requires_table_review: bool = False


def validate_magic_bytes(file_path: Path, ext: str) -> None:
    """Validate file content header against expected extension."""
    with file_path.open("rb") as f:
        header = f.read(16)

    if not header:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File is empty.")

    # Reject obvious Windows/ELF executables disguised by extension
    if header.startswith(b"MZ") or header.startswith(b"\x7fELF"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Executable or unsafe binary content rejected.")

    if ext == ".pdf" and not header.startswith(b"%PDF-"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid PDF file header.")

    if ext == ".xlsx" and not (header.startswith(b"PK\x03\x04") or header.startswith(b"\xD0\xCF\x11\xE0")):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or corrupted XLSX file.")

    if ext == ".xls" and not header.startswith(b"\xD0\xCF\x11\xE0"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or corrupted XLS file.")

    if ext == ".csv":
        # Reject null-byte binary files masquerading as CSV
        with file_path.open("rb") as f:
            sample = f.read(4096)
        if b"\x00" in sample:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Binary content is not valid CSV.")

    if ext == ".json":
        with file_path.open("rb") as f:
            sample = f.read(4096)
        if b"\x00" in sample:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Binary content is not valid JSON.")


def _process_csv(file_path: Path) -> ProcessedFileResult:
    last_err: Exception | None = None
    for encoding in ("utf-8-sig", "utf-8", "latin-1"):
        try:
            df = pd.read_csv(file_path, encoding=encoding)
            if df.empty and len(df.columns) == 0:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="CSV file contains no columns or data.")
            return ProcessedFileResult(file_format="csv", dataframe=df)
        except HTTPException:
            raise
        except UnicodeDecodeError as exc:
            last_err = exc
            continue
        except pd.errors.EmptyDataError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="CSV file is empty or has no header row.") from exc
        except Exception as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Corrupted or malformed CSV: {exc}") from exc

    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unable to decode CSV file: {last_err}")


def _process_excel(file_path: Path, ext: str, sheet_name: str | None = None) -> ProcessedFileResult:
    # Detect encrypted / password-protected OOXML (.xlsx) stored in OLE2 container
    with file_path.open("rb") as f:
        header = f.read(8)
    if ext == ".xlsx" and header.startswith(b"\xD0\xCF\x11\xE0"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Excel file is password-protected or encrypted. Please upload an unencrypted workbook.",
        )

    if ext == ".xlsx":
        try:
            wb = openpyxl.load_workbook(file_path, read_only=True, data_only=True)
            sheets = list(wb.sheetnames)
            wb.close()
        except zipfile.BadZipFile as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Corrupted Excel (.xlsx) archive.") from exc
        except Exception as exc:
            msg = str(exc).lower()
            if "encrypt" in msg or "password" in msg:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Excel file is password-protected. Please remove protection before uploading.",
                ) from exc
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unable to read Excel workbook: {exc}") from exc
    else:
        try:
            xl = pd.ExcelFile(file_path)
            sheets = list(xl.sheet_names)
        except Exception as exc:
            msg = str(exc).lower()
            if "encrypt" in msg or "password" in msg:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Excel (.xls) file is password-protected.",
                ) from exc
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unable to read Excel (.xls) file: {exc}") from exc

    if not sheets:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Excel workbook contains no worksheets.")

    chosen_sheet = sheet_name if sheet_name and sheet_name in sheets else sheets[0]
    sheet_summaries: list[SheetSummary] = []
    chosen_df: pd.DataFrame | None = None

    for s_name in sheets:
        s_df = pd.read_excel(file_path, sheet_name=s_name)
        sheet_summaries.append(
            SheetSummary(
                sheet_name=s_name,
                row_count=int(len(s_df)),
                column_count=int(len(s_df.columns)),
                columns=[str(c) for c in s_df.columns],
            )
        )
        if s_name == chosen_sheet:
            chosen_df = s_df

    warnings: list[str] = []
    if len(sheets) > 1 and not sheet_name:
        summary_text = ", ".join(f"{s.sheet_name} ({s.row_count}×{s.column_count})" for s in sheet_summaries)
        warnings.append(
            f"Workbook contains {len(sheets)} worksheets: {summary_text}. Profiled '{chosen_sheet}' initially; switch sheets anytime in Manage Datasets."
        )

    return ProcessedFileResult(
        file_format=ext.lstrip("."),
        dataframe=chosen_df,
        available_sheets=sheets,
        sheet_summaries=sheet_summaries,
        selected_sheet=chosen_sheet,
        warnings=warnings,
    )


def _process_json(file_path: Path) -> ProcessedFileResult:
    try:
        raw_text = file_path.read_text(encoding="utf-8-sig")
        parsed = json.loads(raw_text)
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="JSON file must be UTF-8 encoded.") from exc
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Invalid JSON syntax: {exc.msg}") from exc

    records: Any = parsed
    if isinstance(parsed, dict):
        # Support common API-envelope shapes {"data": [...]} or {"records": [...]} or {"rows": [...]}
        for key in ("data", "records", "rows", "items"):
            if key in parsed and isinstance(parsed[key], list):
                records = parsed[key]
                break
        else:
            # Support column-oriented dict of equal-length lists
            if parsed and all(isinstance(v, list) for v in parsed.values()):
                lengths = {len(v) for v in parsed.values()}
                if len(lengths) != 1:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="JSON column arrays have inconsistent lengths and cannot be converted to a table.",
                    )
                df = pd.DataFrame(parsed)
                return ProcessedFileResult(file_format="json", dataframe=df)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="JSON object structure is not tabular. Provide an array of records or a 'data'/'records' array.",
            )

    if not isinstance(records, list):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported JSON root type. Expected an array of objects.",
        )

    if len(records) == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="JSON array is empty.")

    if not all(isinstance(item, dict) for item in records):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Inconsistent JSON structure: all elements in the array must be JSON objects.",
        )

    df = pd.json_normalize(records)
    return ProcessedFileResult(file_format="json", dataframe=df)


def _process_pdf(file_path: Path) -> ProcessedFileResult:
    try:
        doc = pymupdf.open(file_path)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Corrupted or unreadable PDF: {exc}") from exc

    try:
        if doc.needs_pass:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="PDF is password-protected. Please upload an unlocked PDF.",
            )

        if len(doc) == 0:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="PDF contains 0 pages.")

        extracted_tables: list[ExtractedPDFTable] = []
        text_chunks: list[str] = []
        warnings: list[str] = []

        for page_index, page in enumerate(doc):
            page_num = page_index + 1
            page_text = page.get_text("text").strip()
            if page_text:
                text_chunks.append(page_text)

            # Extract structured tables using PyMuPDF table finder
            try:
                finder = page.find_tables()
                for t_idx, table in enumerate(finder.tables):
                    raw_rows = table.extract()
                    if not raw_rows or len(raw_rows) < 2:
                        continue
                    headers = [
                        str(cell).strip() if cell is not None and str(cell).strip() else f"col_{i+1}"
                        for i, cell in enumerate(raw_rows[0])
                    ]
                    data_rows = raw_rows[1:]
                    extracted_tables.append(
                        ExtractedPDFTable(
                            table_id=f"p{page_num}_t{t_idx+1}",
                            page=page_num,
                            row_count=len(data_rows),
                            column_count=len(headers),
                            columns=headers,
                            rows=data_rows,
                        )
                    )
            except Exception:
                # Non-fatal table detection fallback
                pass

        # OCR fallback for scanned PDFs when no embedded text was found
        if not text_chunks and not extracted_tables:
            tesseract_bin = shutil.which("tesseract")
            if tesseract_bin:
                ocr_texts: list[str] = []
                for page in doc:
                    pix = page.get_pixmap(dpi=200)
                    img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                    ocr_out = pytesseract.image_to_string(img).strip()
                    if ocr_out:
                        ocr_texts.append(ocr_out)
                if ocr_texts:
                    text_chunks = ocr_texts
                    warnings.append("Scanned PDF detected; text extracted via Tesseract OCR.")
                else:
                    warnings.append("Scanned PDF yielded no recognizable text via OCR.")
            else:
                warnings.append(
                    "Scanned PDF detected (no embedded text), and Tesseract OCR binary is not installed on this host."
                )

        if not extracted_tables:
            warnings.append(
                "No structured tables were automatically detected in this PDF. Review extracted text or upload a tabular PDF."
            )
        else:
            warnings.append(
                f"Detected {len(extracted_tables)} table(s) in PDF. Review and confirm a table to import it as a structured dataset."
            )

        excerpt = "\n\n".join(text_chunks)[:2000] if text_chunks else None
        return ProcessedFileResult(
            file_format="pdf",
            dataframe=None,
            pdf_tables=extracted_tables,
            pdf_text_excerpt=excerpt,
            warnings=warnings,
            requires_table_review=True,
        )
    finally:
        doc.close()


def process_uploaded_file(file_path: Path, ext: str, sheet_name: str | None = None) -> ProcessedFileResult:
    ext = ext.lower()
    validate_magic_bytes(file_path, ext)

    if ext == ".csv":
        return _process_csv(file_path)
    if ext in (".xlsx", ".xls"):
        return _process_excel(file_path, ext, sheet_name=sheet_name)
    if ext == ".json":
        return _process_json(file_path)
    if ext == ".pdf":
        return _process_pdf(file_path)

    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unsupported file format: {ext}")
