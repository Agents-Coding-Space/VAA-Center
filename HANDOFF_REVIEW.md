# VA-Audit Center — Handoff Review

## 1. Cấu trúc tổng quan (`va-audit-center/`)
- `PLAN.md`, `README.md`, `HANDOFF_REVIEW.md`, `docker-compose.yml`, `.env.example`, `.gitignore`
- `backend/`: Node.js (Express, ESM) + Python report engine (`python-docx`, `openpyxl`) + PostgreSQL 16 + Background Worker Queue + MCP Server (`/mcp` & `stdio.js`)
  - `src/models/`: `db.js`, `migrate.js` (idempotent schema + cột kỹ thuật `cis_mapping_id`/`command_text`/`expected_value`/`note`, `projects.master_info_json`, `project_hosts.asset_id`, bảng `project_master_assets` 16 cột), `seed.js`
  - `src/parsers/`: `auditParser.js`, `pdfAppendixParser.js`, `nessusParser.js`
  - `src/script_generators/`: `subScriptGenerator.js` (`CMD_EXEC` đối chiếu regex/expected, `PASSWORD_POLICY`/`LOCKOUT_POLICY` so sánh ngưỡng số học, `try/catch`), `masterScriptGenerator.js` (timeout, `result.json`, `evidence_raw.txt`, SHA-256, `.zip` bundle)
  - `src/scripts/generate_ncs_report.py` + `src/assets/SAMPLE.docx`: Sinh báo cáo `.docx` chuẩn mẫu `SAMPLE.docx` điền tự động `master_info` (`T0`, `T1`, Cover) + `master_assets` (`Asset_ID`, Hostname, IP, VA stats theo từng Asset) + Finding Cards `MC-01..MC-N` + logo NCS độ phân giải gốc; và xuất Excel đủ **6 sheet chuẩn NCS** (`Thông tin chung`, `Danh mục tài sản`, `VA`, `VA_Grouped`, `Audit`, `Audit_Failed_Detail`).
  - `src/services/`:
    - `masterService.js` + `routes/masterRoutes.js`: Quản lý Thông tin chung (24 trường chuẩn `master_input.py`), CRUD & dán TSV từ Excel bảng Host Master 16 cột, import `Master.xlsx`, đối soát tự động `Matched` / `Missing` / `Unmatched` theo IP/Hostname/MAC, 1-click thêm Unmatched vào Master, thống kê VA theo `Asset_ID` / Môi trường / Mức độ quan trọng / Priority `P1–P4`.
    - `checklistService.js`: Cây 2 cấp Category → Testcase, `PATCH`/`DELETE` testcase template đầy đủ trường kỹ thuật (`cis_mapping_id`, `command_text`, `expected_value`, `title_vi`, `note`).
    - `customChecklistService.js`: CRUD Custom Category, kéo-thả cả Category hoặc từng Testcase từ `.audit`, tự đánh số phân cấp 2 cấp (`1 -> 1.1, 1.2`), gộp sub-script & xuất bundle `.zip`.
    - `maskService.js`, `settingsService.js`, `aiService.js`, `reportService.js`, `vaGroupingService.js`.
  - `src/mcp/`: `mcpServer.js` (9 tools: 6 Read-only + 3 Draft-only tắt mặc định, Auto Mask + Leak Check + Access Logs), `stdio.js`.
- `frontend/`: React + Vite + TypeScript
  - Anti-AI-Slop Enterprise Design System (Linear/Shadcn Zinc + NCS Navy `#1F3864`, Dark `#09090B`, font `Inter` + `JetBrains Mono`, không gradient/glow, button heights đồng bộ `36px`/`30px`/`44px`).
  - Fixed sticky collapsible left sidebar (`240px <-> 64px` lưu `localStorage` kèm Hover `<Tooltip>`).
  - Flat Minimalist Split-Screen `LoginPage.tsx`.
  - Cây 2 cấp thu gọn/mở rộng cho Templates, Audit Review và trình dựng **Split-Pane 2-Level Drag-Drop Builder** (`LibraryPage.tsx`) kèm `TestcaseEditorDrawer.tsx`.
  - Tab đầu tiên trong `ProjectDetailPage.tsx`: **Thông tin chung & Tài sản (Master)** (`ProjectMasterTab.tsx`).

## 2. Kết quả kiểm thử (Docker Compose Full Stack)
- **Frontend Production Build (`tsc -b && vite build`)**: PASS 0 lỗi.
- **Gate 1 (`tests/gate1.test.mjs`)**: PASS 100% — Auth JWT/RBAC, Theme + Logo NCS sáng/tối, parse `.audit`, sinh sub-script, Map chéo v1↔v2, RBAC Member 403.
- **Gate 2 (`tests/gate2.test.mjs`)**: PASS 100% — Custom Checklist + Bundle `master-script.ps1`, import `.nessus` & Master-Script (SHA-256), VA Zero-Miss Check + VA Cache, xuất ngược `.nessus` XML.
- **Gate 3 (`tests/gate3.test.mjs`)**: PASS 100% — Mask/Unmask 2 chiều + Leak Check 0 rò rỉ, AI Executive Summary qua Mask/Unmask.
- **Gate 4 (`tests/gate4.test.mjs`)**: PASS 100% — Xuất `.docx` theo `SAMPLE.docx`, đồng bộ ngược `.docx` giữ nguyên ghi chú thủ công, MCP Server 9 tools.
- **Gate 5 (`tests/gate5_upgrade.test.mjs`)**: PASS 100% — Test AI thật từ `.env` (`openrouter/free`, `1753 ms`, `AI_TRANSLATE_VA`, `AI_TRANSLATE_AUDIT`), `.docx` Mask/Unmask, `CMD_EXEC` regex check.
- **Gate 6 (`tests/gate6_master_tree.test.mjs`)**: PASS 100% — Testcase technical editor `PATCH`/`DELETE`, Custom Category CRUD + kéo-thả cả Category + đánh số `N.M`, `Master.xlsx` import, 16-col Host Master CRUD/bulk, đối soát `Matched`/`Missing`/`Unmatched` + 1-click Add-to-Master, xuất `.xlsx` đủ 6 sheet & `.docx` gắn `Master_Info` + `Asset_ID`.

## 3. Cách chạy
```bash
cd va-audit-center
cp .env.example .env
# Điền AI_PROVIDER, AI_BASE_URL, AI_API_KEY, AI_MODEL trong .env
docker compose up -d --build
```
- Web UI: `http://localhost:3000` | API & MCP: `http://localhost:4000`
- Tài khoản mặc định: `admin` / `Admin@123456` và `member` / `Member@123456`
