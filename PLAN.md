# VA-Audit Center (NCS) — Technical Architecture & Execution Plan

## 1. System Architecture
- **Backend**: Node.js (Express, ES Modules, streaming/non-blocking I/O) running on port `4000`
- **Database**: PostgreSQL 16 (`pg` connection pool, idempotent auto-migration & Admin/Member seed on boot)
- **Background Queue**: PostgreSQL-backed `background_jobs` worker (`FOR UPDATE SKIP LOCKED`) isolating heavy tasks (`.audit`/`.nessus`/`.pdf` parsing, AI batch processing, `.docx`/`.xlsx` export)
- **Frontend**: React + Vite + TypeScript + Tailwind/CSS custom design tokens, 100% consistent SVG icon set, Light/Dark theme persisted per user (`users.theme`), NCS SVG Logos (`NCS_Logo_NEN_TRANG.svg` / `Logo_NCS_NEN_DEN.svg`), Virtual/Paginated tables, debounced search, optimistic UI, SideDrawer detail editing
- **MCP Server**: Streamable HTTP JSON-RPC 2.0 endpoint (`/mcp`) + stdio bridge sharing `backend/src/services/`, enforcing token RBAC, per-tool toggles, and mandatory Mask + Leak Check

## 2. Directory Structure (`va-audit-center/`)
```
va-audit-center/
├── PLAN.md
├── README.md
├── HANDOFF_REVIEW.md
├── docker-compose.yml
├── .env.example
├── .gitignore
├── backend/
│   ├── Dockerfile
│   ├── package.json
│   └── src/
│       ├── app.js, server.js
│       ├── assets/            (NCS SVG logos)
│       ├── models/            (db.js, migrate.js, seed.js)
│       ├── middlewares/       (auth.js, errorHandler.js, optimisticLock.js)
│       ├── parsers/           (auditParser.js, pdfAppendixParser.js, nessusParser.js, pluginLoader.js)
│       ├── script_generators/ (subScriptGenerator.js, masterScriptGenerator.js, bundlePackager.js)
│       ├── services/          (auth, checklist, customChecklist, cisMap, project, vaGrouping, auditReview, mask, ai, settings, report, mcp)
│       ├── controllers/       (modular HTTP controllers per domain)
│       ├── routes/            (modular Express routers)
│       ├── workers/           (jobQueue.js, handlers)
│       ├── mcp/               (mcpServer.js, tools.js, stdio.js)
│       └── utils/             (crypto.js, hash.js, logger.js)
├── frontend/
│   ├── Dockerfile, nginx.conf, package.json, tsconfig.json, vite.config.ts
│   └── src/
│       ├── assets/            (Logo_NCS_NEN_DEN.svg, NCS_Logo_NEN_TRANG.svg)
│       ├── components/        (Layout, SideDrawer, VirtualTable, DragDropTree, DiffPreview, SvgIcons)
│       ├── pages/             (LoginPage, ProjectsPage, ProjectDetailPage, LibraryPage, KnowledgePage, SettingsPage)
│       ├── hooks/             (useAuth, useTheme, useDebounce, useJobPolling)
│       ├── services/          (api.ts)
│       └── store/             (AuthContext, ThemeContext, JobContext)
├── storage/
│   ├── scripts/               (sub-scripts grouped by .audit slug)
│   ├── bundles/               (custom checklist + master-script .zip bundles)
│   └── projects/<project_id>/
│       ├── raw/               (.nessus, result.json, evidence_raw.txt, reports)
│       └── masked/            (AI Workspace sanitized packages)
└── tests/
    ├── fixtures/              (cis_v1.audit, cis_v2.audit, fixture_cis.nessus, fixture_small.nessus, sample_result.json, sample_evidence_raw.txt)
    └── gate1.test.mjs ... gate4.test.mjs
```

## 3. PostgreSQL Schema (Optimistic Locking via `updated_by`, `updated_at`, `version`)
1. **Users & Preferences**:
   - `users(id, username, password_hash, full_name, role, theme, is_active, created_at)`
   - `user_preferences(user_id, table_filters_json, docx_column_presets_json, ai_provider_pref)`
   - `user_secrets(id, user_id, provider, encrypted_api_key, endpoint_url, model_name, custom_prompts_json, updated_at)`
2. **Template Checklists (Immutable for MEMBER)**:
   - `parser_scripts(id, name, description, file_path, is_default, created_by, created_at)`
   - `template_checklists(id, name, file_name, os_type, standard, benchmark_name, benchmark_version, pdf_file_name, is_locked, created_by, created_at)`
   - `template_categories(id, template_id, stt, name, sort_order)`
   - `template_testcases(id, template_id, category_id, stt, title, description, rationale, impact, solution, check_type, command_or_condition, expected_value, reference, is_manual, extra_fields, script_path, policy_key, tech_key, sort_order)`
   - `testcase_translations(id, testcase_id, lang, title_vi, description_vi, rationale_vi, impact_vi, solution_vi, is_ai_generated, is_verified, updated_by, updated_at, version)`
3. **Custom Checklists & Bundles**:
   - `custom_checklists(id, template_id, code, name, description, os_type, visibility, owner_id, bundle_path, version, updated_by, updated_at)`
   - `custom_categories(id, custom_checklist_id, stt, name, sort_order)`
   - `custom_testcases(id, custom_checklist_id, custom_category_id, stt, code, title, description, rationale, impact, solution, is_manual, mapped_template_stts, script_path, sort_order, version, updated_by, updated_at)`
4. **Projects (VA + Audit), Hosts & Reports**:
   - `projects(id, code, name, customer_name, visibility, executive_summary_vi, summary_synced_at, created_by, created_at, updated_by, updated_at, version)`
   - `project_members(project_id, user_id)`
   - `project_hosts(id, project_id, hostname, ip, mac, os_raw, os_family, virt_platform, is_credentialed, network_zone, exposure, source_type, last_scanned_at)`
   - `project_audit_runs(id, project_id, host_id, checklist_type, checklist_id, source_file_path, evidence_txt_path, result_sha256, evidence_sha256, executed_at)`
   - `project_audit_results(id, run_id, testcase_id, auto_status, status, actual_value, actual_summary_vi, evidence_ref, note, is_manual_override, updated_by, updated_at, version)`
   - `project_va_findings(id, project_id, host_id, plugin_id, plugin_name, port, protocol, svc_name, severity, cvss3_base, cvss3_env, risk_level, priority, cves, cpes, is_kev, has_exploit, is_eol, group_id, raw_description, raw_solution, plugin_output, version, updated_by, updated_at)`
   - `project_va_groups(id, project_id, group_key, product, action_type, title_vi, description_vi, impact_vi, solution_vi, max_severity, max_cvss, count_crit, count_high, count_med, count_low, is_verified, updated_by, updated_at, version)`
   - `project_reports(id, project_id, report_type, file_path, column_config_json, created_by, created_at)`
5. **Knowledge, Masking, Settings, MCP & Jobs**:
   - `knowledge_va_cache(id, product, action_type, variant_key, title_vi, description_vi, impact_vi, solution_vi, approved_by, updated_at)`
   - `knowledge_cis_map_cache(id, source_key, target_cis_id, target_title, approved_by, updated_at)`
   - `project_mask_maps(id, project_id, encrypted_mapping_json, custom_keywords_json, updated_at)`
   - `system_settings(key, value_json, updated_by, updated_at)`
   - `mcp_tokens(id, user_id, name, token_hash, allowed_scopes, allowed_project_ids, is_active, created_at, last_used_at)`
   - `mcp_access_logs(id, token_id, user_id, tool_name, project_id, status, leaked_blocked, created_at)`
   - `mcp_drafts(id, project_id, draft_type, target_id, payload_json, status, submitted_by_token_id, reviewed_by, created_at, updated_at)`
   - `background_jobs(id, user_id, project_id, job_type, status, progress, result_json, error_message, created_at, finished_at)`

## 4. REST API Contract
- `/api/auth`: `POST /login`, `GET /me`, `PATCH /theme`, `GET /users`, `POST /users` (Admin)
- `/api/templates`: `GET /`, `POST /upload` (`.audit` + optional `.pdf`), `GET /:id`, `DELETE /:id` (Admin), `PATCH /:id/lock` (Admin), `POST /:id/cross-map`, `PATCH /testcases/:tcId/translation`, `GET /testcases/:tcId/script`
- `/api/parsers`: `GET /`, `POST /` (Admin)
- `/api/custom-checklists`: `GET /`, `POST /`, `GET /:id`, `PATCH /:id`, `DELETE /:id`, `PUT /:id/reorder`, `POST /:id/merge`, `GET /:id/bundle`
- `/api/projects`: `GET /`, `POST /`, `GET /:id`, `PATCH /:id`, `POST /:id/import-nessus`, `POST /:id/import-master-script`, `GET /:id/audit-results`, `PATCH /:id/audit-results/:resId`, `POST /:id/audit-results/bulk`, `GET /:id/evidence`, `GET /:id/export-nessus`, `GET /:id/va-groups`, `PATCH /:id/va-groups/:groupId`, `POST /:id/va-groups/:groupId/approve-cache`
- `/api/projects/:id/mask`: `GET /preview`, `POST /run`, `POST /unmask`, `POST /keywords`, `POST /leak-check`, `GET /workspace-export`, `POST /workspace-import`
- `/api/projects/:id/ai`: `POST /translate-audit`, `POST /translate-va`, `POST /suggest-va-group`, `POST /exec-summary`, `POST /script-assist`, `POST /draft-testcase`
- `/api/projects/:id/reports`: `POST /export-docx`, `POST /export-xlsx`, `POST /sync`, `GET /:reportId/download`, `GET /presets`, `POST /presets`
- `/api/knowledge`: `GET /va-cache`, `POST /va-cache`, `GET /cis-cache`, `POST /cis-cache`, `GET /mcp-drafts`, `POST /mcp-drafts/:id/approve`, `POST /mcp-drafts/:id/reject`
- `/api/settings`: `GET /`, `PATCH /` (Admin), `GET /secrets`, `POST /secrets`, `POST /prompts/reset` (Admin), `POST /logos` (Admin), `GET /mcp-tokens`, `POST /mcp-tokens`, `DELETE /mcp-tokens/:id`, `GET /mcp-logs`
- `/api/jobs`: `GET /`, `GET /:id`

## 5. 9 MCP Tools & Security Boundary
- Endpoint: `POST /mcp` (JSON-RPC 2.0) + `backend/src/mcp/stdio.js`
- Auth: Bearer token hashed (SHA-256) against `mcp_tokens`; checks `is_active`, `allowed_scopes`, `allowed_project_ids`, and `system_settings.mcp_tools_enabled`.
- Mandatory Gateway: All project responses pass through `maskService.maskData()` + `maskService.leakCheck()` before serialization. Any leak aborts response and logs `leaked_blocked=true` in `mcp_access_logs`.
- **Read-only Tools (6)**:
  1. `list_allowed_projects`
  2. `get_project_overview`
  3. `list_va_groups`
  4. `list_audit_results`
  5. `search_checklist_library`
  6. `list_pending_review_items`
- **Draft Tools (3, disabled by default in `system_settings`)**:
  7. `submit_translation_draft`
  8. `submit_va_group_draft`
  9. `submit_summary_draft`
- **Hard-Denied**: Data deletion, finalized record mutation, raw `.nessus`/`evidence_raw.txt` access, `user_secrets`/`project_mask_maps`/`users` reads.

## 6. Sub-script, Master-Script & Raw Evidence Contract
- **Sub-scripts** (`.ps1` / `.sh`): modular header metadata (`STT`, `Title`, `CheckType`, `ExpectedValue`, `IsManual`), `try/catch` (PS) or error trap (Bash), outputs structured JSON with status in `{PASSED, FAILED, CAUTION, WARNING, ERROR, N/A, UNASSESSED}`.
- **Master-Script**: orchestrator only; gathers `hostname`, `ip`, `mac`, `executed_by`, `started_at`, `finished_at`; enforces per-subscript timeout (default `45s`, configurable); kills hung child -> records `ERROR` ("Timeout after Ns") and continues; marks manual checks `CAUTION` / `UNASSESSED`; writes:
  - `result.json`: metadata + truncated `raw_output` (head/tail + `evidence_ref` pointer) + `evidence_sha256`
  - `evidence_raw.txt`: global host header + framed `[EVIDENCE:<evidence_ref>]` blocks (command, stdout, stderr, exit_code, max cap 32KB/item)
  - `hashes.sha256`: SHA-256 digests of `result.json` and `evidence_raw.txt`
