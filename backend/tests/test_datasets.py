import io
import json
import os
import shutil
import tempfile
from pathlib import Path

# Isolate test DB & storage before importing app modules
_TEST_ROOT = Path(tempfile.mkdtemp(prefix="bi_test_"))
os.environ["BI_STORAGE_ROOT"] = str(_TEST_ROOT / "storage")
os.environ["DATABASE_URL"] = f"sqlite:///{(_TEST_ROOT / 'test_bi.db').as_posix()}"

import fitz  # noqa: E402
import openpyxl  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

from backend.app.db.database import SessionLocal  # noqa: E402
from backend.app.db.migrate import hash_password, run_migrations  # noqa: E402
from backend.app.db.models import User  # noqa: E402
from backend.app.main import app  # noqa: E402


@pytest.fixture(scope="module")
def client():
    run_migrations()
    # Seed a secondary-workspace analyst for cross-workspace authorization tests
    with SessionLocal() as db:
        if db.get(User, "usr_analyst_sec") is None:
            db.add(
                User(
                    id="usr_analyst_sec",
                    workspace_id="ws_secondary",
                    username="analyst_sec",
                    display_name="Secondary Analyst",
                    role="analyst",
                    password_hash=hash_password("SecPass@2026"),
                )
            )
            db.commit()

    with TestClient(app) as c:
        yield c

    shutil.rmtree(_TEST_ROOT, ignore_errors=True)


def _login(client: TestClient, username: str, password: str, role: str) -> dict[str, str]:
    resp = client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": password, "role": role},
    )
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_1_csv_upload_and_profiling(client: TestClient):
    headers = _login(client, "analyst", "Analyst@BI2026", "analyst")
    csv_bytes = (
        "order_id,order_date,amount,customer\n"
        "1001,2026-01-05,120.50,Alice\n"
        "1002,2026-01-06,89.00,Bob\n"
        "1002,2026-01-06,89.00,Bob\n"
        "1003,2026-01-07,,Charlie\n"
    ).encode("utf-8")

    resp = client.post(
        "/api/datasets/upload",
        headers=headers,
        files={"file": ("orders.csv", io.BytesIO(csv_bytes), "text/csv")},
        data={"dataset_name": "Commerce Orders"},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "Completed"
    assert body["dataset"]["dataset_name"] == "Commerce Orders"
    assert body["dataset"]["total_rows"] == 4
    assert body["dataset"]["total_columns"] == 4
    assert body["dataset"]["data_quality_summary"]["missing_value_count"] == 1
    assert body["dataset"]["data_quality_summary"]["duplicate_row_count"] == 1
    assert len(body["sample_rows"]) == 4


def test_2_excel_multisheet_upload_and_switch(client: TestClient):
    headers = _login(client, "analyst", "Analyst@BI2026", "analyst")
    wb = openpyxl.Workbook()
    ws1 = wb.active
    ws1.title = "Sales"
    ws1.append(["sku", "revenue"])
    ws1.append(["SKU-1", 500])
    ws1.append(["SKU-2", 750])

    ws2 = wb.create_sheet("Customers")
    ws2.append(["customer_id", "tier", "ltv"])
    ws2.append(["C-1", "VIP", 2400])
    ws2.append(["C-2", "Standard", 320])
    ws2.append(["C-3", "VIP", 1800])

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)

    resp = client.post(
        "/api/datasets/upload",
        headers=headers,
        files={
            "file": (
                "commerce_workbook.xlsx",
                buf,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert resp.status_code == 200, resp.text
    ds_id = resp.json()["dataset_id"]
    assert resp.json()["dataset"]["available_sheets"] == ["Sales", "Customers"]
    assert resp.json()["dataset"]["selected_sheet"] == "Sales"
    assert resp.json()["dataset"]["total_rows"] == 2

    # Switch to Customers sheet -> creates v2
    switch_resp = client.post(
        f"/api/datasets/{ds_id}/select-sheet",
        headers=headers,
        json={"sheet_name": "Customers"},
    )
    assert switch_resp.status_code == 200, switch_resp.text
    detail = switch_resp.json()
    assert detail["selected_sheet"] == "Customers"
    assert detail["current_version"] == "v2"
    assert detail["total_rows"] == 3


def test_3_pdf_with_extractable_table_and_import(client: TestClient):
    headers = _login(client, "analyst", "Analyst@BI2026", "analyst")
    doc = fitz.open()
    page = doc.new_page()

    # Draw a clean 3x3 bordered table so PyMuPDF table finder extracts it
    x0, y0, col_w, row_h = 50, 50, 120, 30
    rows = [
        ["Region", "Orders", "Revenue"],
        ["North", "120", "14500"],
        ["South", "95", "11200"],
    ]
    for r_idx, row in enumerate(rows):
        for c_idx, cell in enumerate(row):
            rect = fitz.Rect(x0 + c_idx * col_w, y0 + r_idx * row_h, x0 + (c_idx + 1) * col_w, y0 + (r_idx + 1) * row_h)
            page.draw_rect(rect)
            page.insert_text((rect.x0 + 8, rect.y0 + 18), cell, fontsize=11)

    pdf_bytes = doc.tobytes()
    doc.close()

    resp = client.post(
        "/api/datasets/upload",
        headers=headers,
        files={"file": ("quarterly_table.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    tables = body["dataset"]["pdf_tables"]
    assert len(tables) >= 1

    confirm_resp = client.post(
        f"/api/datasets/{body['dataset_id']}/confirm-pdf-table",
        headers=headers,
        json={"table_id": tables[0]["table_id"]},
    )
    assert confirm_resp.status_code == 200, confirm_resp.text
    assert confirm_resp.json()["current_version"] == "v1"
    assert confirm_resp.json()["total_rows"] == 2
    assert confirm_resp.json()["sql_ready"] is True


def test_4_scanned_pdf_handling(client: TestClient):
    headers = _login(client, "analyst", "Analyst@BI2026", "analyst")
    img = Image.new("RGB", (400, 120), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.text((20, 40), "Scanned Invoice 2026", fill=(0, 0, 0))
    img_buf = io.BytesIO()
    img.save(img_buf, format="PNG")

    doc = fitz.open()
    page = doc.new_page()
    page.insert_image(fitz.Rect(20, 20, 420, 140), stream=img_buf.getvalue())
    pdf_bytes = doc.tobytes()
    doc.close()

    resp = client.post(
        "/api/datasets/upload",
        headers=headers,
        files={"file": ("scanned_doc.pdf", io.BytesIO(pdf_bytes), "application/pdf")},
    )
    assert resp.status_code == 200, resp.text
    warnings = " ".join(resp.json()["warnings"]).lower()
    assert "scanned pdf" in warnings


def test_5_json_upload_valid_and_invalid(client: TestClient):
    headers = _login(client, "analyst", "Analyst@BI2026", "analyst")
    valid_json = json.dumps(
        [
            {"product": "Laptop", "units": 12, "price": 999.0},
            {"product": "Monitor", "units": 30, "price": 249.5},
        ]
    ).encode("utf-8")

    resp = client.post(
        "/api/datasets/upload",
        headers=headers,
        files={"file": ("products.json", io.BytesIO(valid_json), "application/json")},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["dataset"]["total_rows"] == 2

    invalid_json = json.dumps({"not_a_table": "hello"}).encode("utf-8")
    bad_resp = client.post(
        "/api/datasets/upload",
        headers=headers,
        files={"file": ("bad_structure.json", io.BytesIO(invalid_json), "application/json")},
    )
    assert bad_resp.status_code == 400


def test_6_empty_file_rejected(client: TestClient):
    headers = _login(client, "analyst", "Analyst@BI2026", "analyst")
    resp = client.post(
        "/api/datasets/upload",
        headers=headers,
        files={"file": ("empty.csv", io.BytesIO(b""), "text/csv")},
    )
    assert resp.status_code == 400


def test_7_corrupted_file_rejected(client: TestClient):
    headers = _login(client, "analyst", "Analyst@BI2026", "analyst")
    resp = client.post(
        "/api/datasets/upload",
        headers=headers,
        files={"file": ("corrupt.xlsx", io.BytesIO(b"PK\x03\x04corrupted_zip_payload"), "application/octet-stream")},
    )
    assert resp.status_code == 400


def test_8_unsupported_file_format_rejected(client: TestClient):
    headers = _login(client, "analyst", "Analyst@BI2026", "analyst")
    resp = client.post(
        "/api/datasets/upload",
        headers=headers,
        files={"file": ("malware.exe", io.BytesIO(b"MZ\x90\x00"), "application/octet-stream")},
    )
    assert resp.status_code == 400


def test_9_to_13_manage_listing_details_preview_schema_quality_rename_download_delete(client: TestClient):
    headers = _login(client, "analyst", "Analyst@BI2026", "analyst")

    # 9. Listing
    list_resp = client.get("/api/datasets", headers=headers)
    assert list_resp.status_code == 200
    items = list_resp.json()
    assert len(items) >= 3
    target_id = next(item["id"] for item in items if item["original_filename"] == "orders.csv")

    # 10. Details & Preview (pagination + search)
    detail_resp = client.get(f"/api/datasets/{target_id}", headers=headers)
    assert detail_resp.status_code == 200
    assert detail_resp.json()["original_filename"] == "orders.csv"

    prev_resp = client.get(f"/api/datasets/{target_id}/preview?page=1&page_size=2", headers=headers)
    assert prev_resp.status_code == 200
    assert len(prev_resp.json()["rows"]) == 2
    assert prev_resp.json()["total_pages"] == 2

    search_resp = client.get(f"/api/datasets/{target_id}/preview?search=Alice", headers=headers)
    assert search_resp.status_code == 200
    assert search_resp.json()["total_rows"] == 1

    # 11. Schema & Quality
    schema_resp = client.get(f"/api/datasets/{target_id}/schema", headers=headers)
    assert schema_resp.status_code == 200
    cols = {c["column_name"]: c for c in schema_resp.json()}
    assert cols["order_date"]["data_type"] == "datetime"
    assert cols["amount"]["mean_value"] is not None

    qual_resp = client.get(f"/api/datasets/{target_id}/quality", headers=headers)
    assert qual_resp.status_code == 200
    assert qual_resp.json()["missing_value_count"] == 1
    assert qual_resp.json()["duplicate_row_count"] == 1

    # 12. Rename & Download
    rename_resp = client.patch(
        f"/api/datasets/{target_id}/rename",
        headers=headers,
        json={"display_name": "Orders Renamed"},
    )
    assert rename_resp.status_code == 200
    assert rename_resp.json()["dataset_name"] == "Orders Renamed"
    assert rename_resp.json()["original_filename"] == "orders.csv"

    dl_orig = client.get(f"/api/datasets/{target_id}/download", headers=headers)
    assert dl_orig.status_code == 200
    assert b"Alice" in dl_orig.content

    dl_v1 = client.get(f"/api/datasets/{target_id}/download?version=v1", headers=headers)
    assert dl_v1.status_code == 200
    assert b"Alice" in dl_v1.content

    # 13. Delete (soft-delete preserves version lineage)
    del_resp = client.delete(f"/api/datasets/{target_id}", headers=headers)
    assert del_resp.status_code == 200
    assert del_resp.json()["strategy"] == "soft_delete"
    assert del_resp.json()["preserved_versions"] >= 1

    after_list = client.get("/api/datasets", headers=headers).json()
    assert all(item["id"] != target_id for item in after_list)


def test_14_workspace_and_role_authorization(client: TestClient):
    ws1_headers = _login(client, "analyst", "Analyst@BI2026", "analyst")
    ws2_headers = _login(client, "analyst_sec", "SecPass@2026", "analyst")
    owner_headers = _login(client, "owner", "Owner@BI2026", "owner")

    ws1_items = client.get("/api/datasets", headers=ws1_headers).json()
    assert len(ws1_items) >= 1
    ws1_ds_id = ws1_items[0]["id"]

    # Secondary workspace analyst cannot see or access ws_default datasets
    ws2_list = client.get("/api/datasets", headers=ws2_headers).json()
    assert ws2_list == []
    assert client.get(f"/api/datasets/{ws1_ds_id}", headers=ws2_headers).status_code == 404
    assert client.delete(f"/api/datasets/{ws1_ds_id}", headers=ws2_headers).status_code == 404

    # Owner cannot upload, rename, or delete datasets (read-only governance)
    assert (
        client.post(
            "/api/datasets/upload",
            headers=owner_headers,
            files={"file": ("test.csv", io.BytesIO(b"a,b\n1,2\n"), "text/csv")},
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/datasets/{ws1_ds_id}/rename",
            headers=owner_headers,
            json={"display_name": "Hacked"},
        ).status_code
        == 403
    )
    assert client.delete(f"/api/datasets/{ws1_ds_id}", headers=owner_headers).status_code == 403
