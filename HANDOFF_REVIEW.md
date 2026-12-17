# VA-Audit Center — Handoff Review

## 1. Cấu trúc tổng quan (`va-audit-center/`)
- `PLAN.md`, `README.md`, `HANDOFF_REVIEW.md`, `docker-compose.yml`, `.env.example`, `.gitignore`
- `backend/`: Node.js (Express, ESM) + Python report engine (`python-docx`, `openpyxl`) + PostgreSQL 16 + Background Worker Queue + MCP Server (`/mcp` & `stdio.js`)
  - `src/models/`: `db.js`, `migrate.js` (idempotent schema + cột kỹ thuật `cis_mapping_id`/`command_text`/`expected_value`/`note`, `projects.master_info_json`, `project_hosts.asset_id`, bảng `project_master_assets` 16 cột, `background_jobs` hỗ trợ `PAUSED`/`CANCELLED` + `started_at`/`progress_text`/`label`), `seed.js`
  - `src/workers/jobQueue.js` + `src/routes/jobRoutes.js` + `src/services/aiService.js`: Trung tâm điều khiển tác vụ nền (`GET /api/jobs`, `POST /api/jobs/:id/pause`, `resume`, `cancel`) kèm `AbortController` theo `jobId` hủy tức thì request AI đang chạy (`AbortSignal.any`) và bảo toàn tiến độ khi Pause.
  - `src/services/scriptStudioService.js` + `src/routes/scriptRoutes.js`: API `POST /api/scripts/preview`, `download` (gói `.zip` Master + Sub-Scripts hoặc 1 file gộp `.ps1`/`.sh` tự chứa), và `ai-assist` sinh script Read-Only từ tiêu chí đã chọn.
  - `src/scripts/generate_ncs_report.py` + `src/assets/SAMPLE.docx`: Điền tự động `master_info` + `master_assets` (`Asset_ID`, Hostname, IP, VA stats theo từng Asset) + Finding Cards `MC-01..MC-N` vào `SAMPLE.docx`, và xuất Excel đủ **6 sheet chuẩn NCS** (`Thông tin chung`, `Danh mục tài sản`, `VA`, `VA_Grouped`, `Audit`, `Audit_Failed_Detail`).
  - `src/services/`: `masterService.js` (chuẩn hóa Dropdown `VA`/`Audit`/`VA + Audit`, đối soát tự động), `checklistService.js`, `customChecklistService.js`, `maskService.js`, `settingsService.js`, `reportService.js`, `vaGroupingService.js`.
  - `src/mcp/`: `mcpServer.js` (9 tools: 6 Read-only + 3 Draft-only tắt mặc định, Auto Mask + Leak Check + Access Logs), `stdio.js`.
- `frontend/`: React + Vite + TypeScript
  - Anti-AI-Slop Enterprise Design System (Linear/Shadcn Zinc + NCS Navy `#1F3864`, Dark `#09090B`, font `Inter` + `JetBrains Mono`, nút 1–3 từ + SVG icon + Hover `<Tooltip>`, single-row `.toolbar`, `.cell-ellipsis` + tooltip).
  - Sticky collapsible sidebar (`240px <-> 64px` lưu `localStorage`), nút Topbar mở `BackgroundJobsDrawer.tsx` (xem real-time, Pause/Resume/Cancel).
  - `LibraryPage.tsx`: Cây 2 cấp mở/thu gọn cho Template, Custom Builder 2 cột kéo-thả (`TestcaseEditorDrawer.tsx`), và tab **Trình tạo Script** (`ScriptStudioTab.tsx`).
  - `ProjectDetailPage.tsx` & `ProjectMasterTab.tsx`: Tab đầu tiên **Host Master** với bảng 16 cột dùng Dropdown chuẩn hóa (`Loại đánh giá`: `VA` / `Audit` / `VA + Audit`, `Môi trường`, `Mức độ quan trọng`, `Vật lý / Ảo hóa`, `Loại thiết bị`).

## 2. Kết quả kiểm thử (Docker Compose Full Stack)
- **Frontend Production Build (`tsc -b && vite build`)**: PASS 0 lỗi (`dist/` built cleanly).
- **Gate 1 (`tests/gate1.test.mjs`)**: PASS 100% — Auth JWT/RBAC, Theme + Logo NCS sáng/tối, parse `.audit`, sinh sub-script, Map chéo v1↔v2, RBAC Member 403.
- **Gate 2 (`tests/gate2.test.mjs`)**: PASS 100% — Custom Checklist + Bundle `master-script.ps1`, import `.nessus` & Master-Script (SHA-256), VA Zero-Miss Check + VA Cache, xuất ngược `.nessus` XML.
- **Gate 3 (`tests/gate3.test.mjs`)**: PASS 100% — Mask/Unmask 2 chiều + Leak Check 0 rò rỉ, AI Executive Summary qua Mask/Unmask.
- **Gate 4 (`tests/gate4.test.mjs`)**: PASS 100% — Xuất `.docx` theo `SAMPLE.docx`, đồng bộ ngược `.docx` giữ nguyên ghi chú thủ công, MCP Server 9 tools.
- **Gate 5 (`tests/gate5_upgrade.test.mjs`)**: PASS 100% — Test AI thật từ `.env` (`openrouter/free`, `4948 ms`, `AI_TRANSLATE_VA`, `AI_TRANSLATE_AUDIT`), `.docx` Mask/Unmask, `CMD_EXEC` regex check.
- **Gate 6 (`tests/gate6_master_tree.test.mjs`)**: PASS 100% — Testcase technical editor `PATCH`/`DELETE`, Custom Category CRUD + kéo-thả Category + đánh số `N.M`, `Master.xlsx` import, đối soát `Matched`/`Missing`/`Unmatched`, xuất `.xlsx` đủ 6 sheet & `.docx` gắn `Master_Info` + `Asset_ID`.
- **Gate 7 (`tests/gate7_batch2.test.mjs`)**: PASS 100% — Control Center `pause`/`resume`/`cancel` (xác minh `AbortController` ngắt tức thì request HTTP đang chạy), Script Studio preview + download `.ps1` (PASS PowerShell AST Parser), `.sh` (PASS `sh -n`), `.zip`, và Dropdown Host Master (`VA`/`Audit`/`VA + Audit`) đồng bộ ra Excel 6 sheet.

## 3. Cách chạy
```bash
cd va-audit-center
cp .env.example .env
# Điền AI_PROVIDER, AI_BASE_URL, AI_API_KEY, AI_MODEL trong .env
docker compose up -d --build
```
- Web UI: `http://localhost:3000` | API & MCP: `http://localhost:4000`
- Tài khoản mặc định: `admin` / `Admin@123456` và `member` / `Member@123456`
