# VA-Audit Center — Handoff Review

## 1. Cấu trúc tổng quan (`va-audit-center/`)
- `PLAN.md`, `README.md`, `HANDOFF_REVIEW.md`, `docker-compose.yml`, `.env.example`, `.gitignore`
- `backend/`: Node.js (Express, ESM) + Python report engine (`python-docx`, `openpyxl`) + PostgreSQL 16 + Background Worker Queue + MCP Server (`/mcp` & `stdio.js`)
  - `src/models/`: `db.js`, `migrate.js` (khóa lạc quan `version`/`updated_by`/`updated_at`), `seed.js` (Admin/Member + bảng màu `ncs_config.json`)
  - `src/parsers/`: `auditParser.js`, `pdfAppendixParser.js`, `nessusParser.js`
  - `src/script_generators/`: `subScriptGenerator.js` (`CMD_EXEC` đối chiếu regex/expected, `PASSWORD_POLICY`/`LOCKOUT_POLICY` so sánh ngưỡng số học, `try/catch`), `masterScriptGenerator.js` (timeout, `result.json`, `evidence_raw.txt`, SHA-256, `.zip` bundle)
  - `src/scripts/generate_ncs_report.py` + `src/assets/SAMPLE.docx`: Sinh báo cáo `.docx` chuẩn mẫu `SAMPLE.docx` (`theme.py`: `NAVY #1F3864`, `NAVY_2 #2E5496`, `BANNER #D9E2F3`, `BAND #F7F9FC`, logo NCS độ phân giải gốc trong `SAMPLE.docx`, Finding Cards `MC-01..MC-N`, highlight vàng `[Cần điền ...]`, tùy biến cột `custom_...`) và `.xlsx` 4 sheet.
  - `src/services/`: `maskService.js` (cơ chế case-insensitive canonical token, domain `.com/.net/.org/.io/.edu/.vn/.local/.corp/.internal` kèm public allowlist, Leak Check IPv4/IPv6/X.509 `O`/`CN`, `getMaskPreview` read-only, Mask/Unmask `.docx`), `settingsService.js` & `aiService.js` (nạp `AI_PROVIDER`/`AI_BASE_URL`/`AI_API_KEY`/`AI_MODEL` từ `.env`, `POST /api/settings/ai/test`, `AI_TRANSLATE_VA` JSON 4 trường, batch `AI_TRANSLATE_AUDIT` không giới hạn 20, `AI_TRANSLATE_TEMPLATE`, `AI_SUGGEST_VA_GROUP`, `AI_CIS_CROSS_MAP`), `reportService.js` (xuất + đồng bộ ngược `collectXmlText` lọc thuộc tính XML), `customChecklistService.js` (thêm/sửa/xóa/gộp/kéo-thả), `vaGroupingService.js` (Zero-Miss Check).
  - `src/mcp/`: `mcpServer.js` (9 tools: 6 Read-only + 3 Draft-only tắt mặc định, Auto Mask + Leak Check + Access Logs), `stdio.js`.
- `frontend/`: React + Vite + TypeScript
  - Enterprise NCS Navy Design System (`index.css`), Typography scale đồng nhất (`14.5px` body, `22px` H2, `14px` form label/input), Light/Dark mode (status classes theo biến CSS), `ToastContext.tsx`, `FileDropzone.tsx`, Split-Screen `LoginPage.tsx`, Split-Pane Drag-and-Drop Custom Checklist Builder (`LibraryPage.tsx`), trang `ProjectDetailPage.tsx`, `SettingsPage.tsx`, `KnowledgePage.tsx` đầy đủ tính năng.

## 2. Kết quả kiểm thử (Docker Compose Full Stack)
- **Frontend Production Build (`tsc -b && vite build`)**: PASS 0 lỗi.
- **Gate 1 (`tests/gate1.test.mjs`)**: PASS 100% — Auth JWT/RBAC, Theme + Logo NCS sáng/tối, parse `cis_v1.audit` & `cis_v2.audit`, sinh sub-script, Map chéo v1↔v2, RBAC Member 403.
- **Gate 2 (`tests/gate2.test.mjs`)**: PASS 100% — Custom Checklist + Bundle `master-script.ps1`, import `.nessus` & Master-Script (SHA-256), OS/MAC OUI, raw evidence, dropdown + Tỉ lệ Đạt + Lock 409, VA Zero-Miss Check + VA Cache, xuất ngược `.nessus` XML.
- **Gate 3 (`tests/gate3.test.mjs`)**: PASS 100% — Mask/Unmask 2 chiều + Leak Check 0 rò rỉ, bảo toàn CVE/KB/CIS/versions, AI Executive Summary chỉ gửi thống kê đã mask và unmask vào DB.
- **Gate 4 (`tests/gate4.test.mjs`)**: PASS 100% — Xuất `.docx` theo 2 cấu hình cột + Logo NCS `SAMPLE.docx`, đồng bộ ngược `.docx` tính lại Tỉ lệ Đạt (`57.14% -> 66.67%`) giữ nguyên ghi chú thủ công, MCP Server 9 tools (Auto Mask + khóa scope/draft mặc định + `mcp_access_logs`).
- **Gate 5 (`tests/gate5_upgrade.test.mjs`)**: PASS 100% —
  - Test AI thật từ `.env` (`POST /api/settings/ai/test` -> `ok: true`, `source: 'env'`, `model: 'openrouter/free'`, `latency_ms: 2299`, `reply_preview: 'OK'`).
  - Test chạy thật `AI_TRANSLATE_VA` (JSON 4 trường) và `AI_TRANSLATE_AUDIT` qua `Mask -> AI -> Unmask`.
  - Xác minh case-insensitive mask, `.com` domain + allowlist, IPv6/X.509 Leak Check, read-only `getMaskPreview`, `.docx` Mask/Unmask, `SAMPLE.docx` Finding Card `MC-01` + logo PNG gốc (`> 1KB`) + custom column, và `CMD_EXEC` regex check.

## 3. Cách chạy
```bash
cd va-audit-center
cp .env.example .env
# Điền AI_PROVIDER, AI_BASE_URL, AI_API_KEY, AI_MODEL trong .env
docker compose up -d --build
```
- Web UI: `http://localhost:3000` | API & MCP: `http://localhost:4000`
- Tài khoản mặc định: `admin` / `Admin@123456` và `member` / `Member@123456`
