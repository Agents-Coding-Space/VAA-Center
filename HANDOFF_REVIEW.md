# VA-Audit Center — Handoff Review

## 1. Cấu trúc tổng quan (`va-audit-center/`)
- `PLAN.md`, `README.md`, `docker-compose.yml`, `.env.example`, `.gitignore`
- `backend/`: Node.js (Express, ESM) + PostgreSQL 16 + Background Worker Queue + MCP Server (`/mcp` & `stdio.js`)
  - `src/models/`: `db.js`, `migrate.js` (27 bảng, khóa lạc quan `version`/`updated_by`/`updated_at`), `seed.js` (Admin/Member + `ncs_config.json` chuẩn NCS)
  - `src/parsers/`: `auditParser.js`, `pdfAppendixParser.js`, `nessusParser.js`
  - `src/script_generators/`: `subScriptGenerator.js` (`.ps1`/`.sh` có `try/catch`), `masterScriptGenerator.js` (timeout, `result.json`, `evidence_raw.txt`, SHA-256, `.zip` bundle)
  - `src/services/`: `authService.js`, `checklistService.js`, `cisMapService.js`, `customChecklistService.js`, `projectService.js`, `auditReviewService.js`, `vaGroupingService.js` (Zero-Miss Check), `maskService.js` (2 chiều AES-256-GCM + Leak Check), `settingsService.js`, `aiService.js`, `reportService.js` (DOCX tùy biến cột, XLSX, Đồng bộ ngược)
  - `src/mcp/`: `mcpServer.js` (9 tools: 6 Read-only + 3 Draft-only tắt mặc định, Auto Mask + Leak Check + Access Logs), `stdio.js`
- `frontend/`: React + Vite + TypeScript (4 phân hệ: Dự án, Kho Checklist & Script, Tri thức & Quy tắc, Cài đặt; 100% SVG; Theme Sáng/Tối + Logo NCS)
- `tests/`: Bộ fixture (`cis_v1.audit`, `cis_v2.audit`, `fixture_cis.nessus`, `fixture_small.nessus`, `sample_result.json`, `sample_evidence_raw.txt`) và 4 cổng kiểm thử `gate1.test.mjs` .. `gate4.test.mjs`.

## 2. Kết quả kiểm thử (Docker Compose Full Stack)
- **Gate 1 (`tests/gate1.test.mjs`)**: PASS 100% (Healthcheck, Frontend 200, Logo SVG sáng/tối, Auth Admin/Member, Theme persistence, Parse `cis_v1.audit` & `cis_v2.audit`, sinh sub-script `try/catch`, Map chéo v1↔v2, RBAC Member 403).
- **Gate 2 (`tests/gate2.test.mjs`)**: PASS 100% (Custom Checklist gộp testcase + Bundle `.zip` chứa `master-script.ps1` + timeout + SHA-256, Import `fixture_cis.nessus` + `fixture_small.nessus` + gói Master-Script, nhận diện OS/VMware MAC OUI, xem raw evidence, đổi trạng thái dropdown + Tỉ lệ Đạt + Lock 409, VA Zero-Miss Check + VA Cache reuse, xuất ngược `.nessus` XML).
- **Gate 3 (`tests/gate3.test.mjs`)**: PASS 100% (Mask/Unmask 2 chiều + Leak Check 0 rò rỉ, bảo toàn CVE/KB/CIS/versions, AI Executive Summary chỉ gửi thống kê tổng hợp đã mask qua endpoint kiểm thử HTTP và unmask chính xác vào DB).
- **Gate 4 (`tests/gate4.test.mjs`)**: PASS 100% (Xuất `.docx` theo 2 cấu hình cột + Logo NCS + Executive Summary, đồng bộ ngược `.docx` tính lại Tỉ lệ Đạt chuẩn và giữ nguyên ghi chú thủ công, MCP 9 tools với Auto Mask + chặn scope/tool cấm/tool nháp khi tắt mặc định + `mcp_access_logs`).

## 3. Cách chạy
```bash
cd va-audit-center
cp .env.example .env
docker compose up -d --build
```
- UI: `http://localhost:3000` | API & MCP: `http://localhost:4000`
- Tài khoản mặc định: `admin` / `Admin@123456` và `member` / `Member@123456`
