# VA-Audit Center (NCS)

Nền tảng quản trị kiểm toán cấu hình an toàn (CIS/TCVN/STIG) & đánh giá lỗ hổng (Vulnerability Assessment) tích hợp Mask/Unmask 2 chiều, AI Workspace, xuất/đồng bộ ngược báo cáo `.docx`/`.xlsx` và MCP Server 9 công cụ.

## Kiến trúc
- **Backend**: Node.js (Express, ESM) + PostgreSQL-backed background job queue + MCP JSON-RPC 2.0 (`/mcp`) + stdio (`backend/src/mcp/stdio.js`)
- **Database**: PostgreSQL 16 (auto-migration & seed tài khoản mặc định khi khởi động)
- **Frontend**: React + Vite + TypeScript (Theme Sáng/Tối lưu theo tài khoản, 100% SVG, Logo NCS)

## Khởi chạy nhanh bằng 1 lệnh Docker Compose
```bash
cp .env.example .env
docker compose up -d --build
```
- Web UI: `http://localhost:3000`
- Backend API & MCP Endpoint: `http://localhost:4000` (`/api/health`, `/mcp`)

## Tài khoản mặc định (Seed)
- **Admin**: `admin` / `Admin@123456`
- **Member**: `member` / `Member@123456`

## Chạy bộ kiểm thử 4 cổng nghiệm thu
```bash
node tests/gate1.test.mjs
node tests/gate2.test.mjs
node tests/gate3.test.mjs
node tests/gate4.test.mjs
```
