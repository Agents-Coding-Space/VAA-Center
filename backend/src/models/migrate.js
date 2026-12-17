import { query } from './db.js';

export async function runMigrations() {
  const sql = `
  CREATE EXTENSION IF NOT EXISTS pgcrypto;

  -- 1. Users & Preferences
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(100) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    full_name VARCHAR(200) NOT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('ADMIN', 'MEMBER')),
    theme VARCHAR(20) NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS user_preferences (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    table_filters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    docx_column_presets_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    ai_provider_pref VARCHAR(50) DEFAULT 'shared'
  );

  CREATE TABLE IF NOT EXISTS user_secrets (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider VARCHAR(50) NOT NULL,
    encrypted_api_key TEXT NOT NULL,
    endpoint_url TEXT,
    model_name VARCHAR(150),
    custom_prompts_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, provider)
  );

  -- 2. Template Checklists
  CREATE TABLE IF NOT EXISTS parser_scripts (
    id SERIAL PRIMARY KEY,
    name VARCHAR(150) UNIQUE NOT NULL,
    description TEXT,
    file_path TEXT NOT NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS template_checklists (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    os_type VARCHAR(100) NOT NULL DEFAULT 'Windows',
    standard VARCHAR(100) NOT NULL DEFAULT 'CIS',
    benchmark_name VARCHAR(255),
    benchmark_version VARCHAR(100),
    pdf_file_name VARCHAR(255),
    is_locked BOOLEAN NOT NULL DEFAULT TRUE,
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS template_categories (
    id SERIAL PRIMARY KEY,
    template_id INTEGER NOT NULL REFERENCES template_checklists(id) ON DELETE CASCADE,
    stt VARCHAR(50) NOT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS template_testcases (
    id SERIAL PRIMARY KEY,
    template_id INTEGER NOT NULL REFERENCES template_checklists(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES template_categories(id) ON DELETE CASCADE,
    stt VARCHAR(80) NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    rationale TEXT,
    impact TEXT,
    solution TEXT,
    check_type VARCHAR(120),
    command_or_condition TEXT,
    expected_value TEXT,
    reference TEXT,
    is_manual BOOLEAN NOT NULL DEFAULT FALSE,
    extra_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
    script_path TEXT,
    policy_key VARCHAR(255),
    tech_key VARCHAR(255),
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS testcase_translations (
    id SERIAL PRIMARY KEY,
    testcase_id INTEGER NOT NULL REFERENCES template_testcases(id) ON DELETE CASCADE,
    lang VARCHAR(10) NOT NULL DEFAULT 'vi',
    title_vi TEXT,
    description_vi TEXT,
    rationale_vi TEXT,
    impact_vi TEXT,
    solution_vi TEXT,
    is_ai_generated BOOLEAN NOT NULL DEFAULT FALSE,
    is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    updated_by INTEGER REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    version INTEGER NOT NULL DEFAULT 1,
    UNIQUE (testcase_id, lang)
  );

  -- 3. Custom Checklists & Bundles
  CREATE TABLE IF NOT EXISTS custom_checklists (
    id SERIAL PRIMARY KEY,
    template_id INTEGER REFERENCES template_checklists(id) ON DELETE SET NULL,
    code VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    os_type VARCHAR(100) NOT NULL DEFAULT 'Windows',
    visibility VARCHAR(20) NOT NULL DEFAULT 'TEAM' CHECK (visibility IN ('PRIVATE', 'TEAM')),
    owner_id INTEGER NOT NULL REFERENCES users(id),
    bundle_path TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    updated_by INTEGER REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS custom_categories (
    id SERIAL PRIMARY KEY,
    custom_checklist_id INTEGER NOT NULL REFERENCES custom_checklists(id) ON DELETE CASCADE,
    stt VARCHAR(50) NOT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS custom_testcases (
    id SERIAL PRIMARY KEY,
    custom_checklist_id INTEGER NOT NULL REFERENCES custom_checklists(id) ON DELETE CASCADE,
    custom_category_id INTEGER NOT NULL REFERENCES custom_categories(id) ON DELETE CASCADE,
    stt VARCHAR(80) NOT NULL,
    code VARCHAR(100),
    title TEXT NOT NULL,
    description TEXT,
    rationale TEXT,
    impact TEXT,
    solution TEXT,
    is_manual BOOLEAN NOT NULL DEFAULT FALSE,
    mapped_template_stts JSONB NOT NULL DEFAULT '[]'::jsonb,
    script_path TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    updated_by INTEGER REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  -- 4. Projects (VA + Audit), Hosts & Reports
  CREATE TABLE IF NOT EXISTS projects (
    id SERIAL PRIMARY KEY,
    code VARCHAR(100) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    customer_name VARCHAR(255) NOT NULL,
    visibility VARCHAR(20) NOT NULL DEFAULT 'TEAM' CHECK (visibility IN ('TEAM', 'RESTRICTED')),
    executive_summary_vi TEXT,
    summary_synced_at TIMESTAMPTZ,
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by INTEGER REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    version INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS project_members (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (project_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS project_hosts (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    hostname VARCHAR(255) NOT NULL,
    ip VARCHAR(100),
    mac VARCHAR(100),
    os_raw TEXT,
    os_family VARCHAR(100),
    virt_platform VARCHAR(100),
    is_credentialed BOOLEAN NOT NULL DEFAULT TRUE,
    network_zone VARCHAR(100),
    exposure VARCHAR(50),
    source_type VARCHAR(30) NOT NULL DEFAULT 'NESSUS' CHECK (source_type IN ('NESSUS', 'MASTER_SCRIPT', 'MANUAL')),
    last_scanned_at TIMESTAMPTZ DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS project_audit_runs (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    host_id INTEGER NOT NULL REFERENCES project_hosts(id) ON DELETE CASCADE,
    checklist_type VARCHAR(20) NOT NULL DEFAULT 'TEMPLATE' CHECK (checklist_type IN ('TEMPLATE', 'CUSTOM')),
    checklist_id INTEGER,
    source_file_path TEXT,
    evidence_txt_path TEXT,
    result_sha256 VARCHAR(128),
    evidence_sha256 VARCHAR(128),
    executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS project_audit_results (
    id SERIAL PRIMARY KEY,
    run_id INTEGER NOT NULL REFERENCES project_audit_runs(id) ON DELETE CASCADE,
    testcase_id INTEGER,
    stt VARCHAR(80),
    title TEXT,
    auto_status VARCHAR(20) NOT NULL DEFAULT 'UNASSESSED',
    status VARCHAR(20) NOT NULL DEFAULT 'UNASSESSED' CHECK (status IN ('PASSED', 'FAILED', 'CAUTION', 'WARNING', 'ERROR', 'N/A', 'UNASSESSED')),
    actual_value TEXT,
    actual_summary_vi TEXT,
    evidence_ref VARCHAR(150),
    note TEXT,
    is_manual_override BOOLEAN NOT NULL DEFAULT FALSE,
    updated_by INTEGER REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    version INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS project_va_groups (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    group_key VARCHAR(255) NOT NULL,
    product VARCHAR(200) NOT NULL,
    action_type VARCHAR(30) NOT NULL DEFAULT 'Specific' CHECK (action_type IN ('Patch', 'Config', 'Specific')),
    title_vi TEXT,
    description_vi TEXT,
    impact_vi TEXT,
    solution_vi TEXT,
    max_severity INTEGER NOT NULL DEFAULT 0,
    max_cvss NUMERIC(4,1) NOT NULL DEFAULT 0.0,
    count_crit INTEGER NOT NULL DEFAULT 0,
    count_high INTEGER NOT NULL DEFAULT 0,
    count_med INTEGER NOT NULL DEFAULT 0,
    count_low INTEGER NOT NULL DEFAULT 0,
    is_verified BOOLEAN NOT NULL DEFAULT FALSE,
    updated_by INTEGER REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    version INTEGER NOT NULL DEFAULT 1,
    UNIQUE (project_id, group_key)
  );

  CREATE TABLE IF NOT EXISTS project_va_findings (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    host_id INTEGER NOT NULL REFERENCES project_hosts(id) ON DELETE CASCADE,
    plugin_id VARCHAR(50) NOT NULL,
    plugin_name TEXT NOT NULL,
    port VARCHAR(30),
    protocol VARCHAR(20),
    svc_name VARCHAR(100),
    severity INTEGER NOT NULL DEFAULT 0,
    cvss3_base NUMERIC(4,1),
    cvss3_env NUMERIC(4,1),
    risk_level VARCHAR(30),
    priority VARCHAR(30),
    cves JSONB NOT NULL DEFAULT '[]'::jsonb,
    cpes JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_kev BOOLEAN NOT NULL DEFAULT FALSE,
    has_exploit BOOLEAN NOT NULL DEFAULT FALSE,
    is_eol BOOLEAN NOT NULL DEFAULT FALSE,
    group_id INTEGER REFERENCES project_va_groups(id) ON DELETE SET NULL,
    raw_description TEXT,
    raw_solution TEXT,
    plugin_output TEXT,
    updated_by INTEGER REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    version INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS project_reports (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    report_type VARCHAR(30) NOT NULL CHECK (report_type IN ('DOCX', 'XLSX', 'NESSUS_UPDATED')),
    file_path TEXT NOT NULL,
    column_config_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  -- 5. Knowledge, Masking, Settings, MCP & Background Jobs
  CREATE TABLE IF NOT EXISTS knowledge_va_cache (
    id SERIAL PRIMARY KEY,
    product VARCHAR(200) NOT NULL,
    action_type VARCHAR(30) NOT NULL CHECK (action_type IN ('Patch', 'Config', 'Specific')),
    variant_key VARCHAR(255) NOT NULL,
    title_vi TEXT NOT NULL,
    description_vi TEXT,
    impact_vi TEXT,
    solution_vi TEXT,
    approved_by INTEGER REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (product, action_type, variant_key)
  );

  CREATE TABLE IF NOT EXISTS knowledge_cis_map_cache (
    id SERIAL PRIMARY KEY,
    source_key VARCHAR(255) NOT NULL,
    target_cis_id VARCHAR(100) NOT NULL,
    target_title TEXT NOT NULL,
    approved_by INTEGER REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (source_key, target_cis_id)
  );

  CREATE TABLE IF NOT EXISTS project_mask_maps (
    id SERIAL PRIMARY KEY,
    project_id INTEGER UNIQUE NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    encrypted_mapping_json TEXT NOT NULL,
    custom_keywords_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS system_settings (
    key VARCHAR(120) PRIMARY KEY,
    value_json JSONB NOT NULL,
    updated_by INTEGER REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS mcp_tokens (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    token_hash VARCHAR(128) UNIQUE NOT NULL,
    allowed_scopes JSONB NOT NULL DEFAULT '["read"]'::jsonb,
    allowed_project_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_used_at TIMESTAMPTZ
  );

  CREATE TABLE IF NOT EXISTS mcp_access_logs (
    id SERIAL PRIMARY KEY,
    token_id INTEGER REFERENCES mcp_tokens(id) ON DELETE SET NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    tool_name VARCHAR(120) NOT NULL,
    project_id INTEGER,
    status VARCHAR(40) NOT NULL,
    leaked_blocked BOOLEAN NOT NULL DEFAULT FALSE,
    details TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS mcp_drafts (
    id SERIAL PRIMARY KEY,
    project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
    draft_type VARCHAR(50) NOT NULL CHECK (draft_type IN ('TRANSLATION', 'VA_GROUP', 'EXEC_SUMMARY')),
    target_id INTEGER,
    payload_json JSONB NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    submitted_by_token_id INTEGER REFERENCES mcp_tokens(id) ON DELETE SET NULL,
    reviewed_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS background_jobs (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
    job_type VARCHAR(100) NOT NULL,
    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    status VARCHAR(20) NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'RUNNING', 'DONE', 'FAILED')),
    progress INTEGER NOT NULL DEFAULT 0,
    result_json JSONB,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMPTZ
  );

  -- P1/P2 Idempotent Schema Upgrades
  ALTER TABLE template_testcases ADD COLUMN IF NOT EXISTS cis_mapping_id VARCHAR(120);
  ALTER TABLE template_testcases ADD COLUMN IF NOT EXISTS standard_ref VARCHAR(150);
  ALTER TABLE template_testcases ADD COLUMN IF NOT EXISTS command_text TEXT;
  ALTER TABLE template_testcases ADD COLUMN IF NOT EXISTS note TEXT;

  ALTER TABLE custom_testcases ADD COLUMN IF NOT EXISTS cis_mapping_id VARCHAR(120);
  ALTER TABLE custom_testcases ADD COLUMN IF NOT EXISTS standard_ref VARCHAR(150);
  ALTER TABLE custom_testcases ADD COLUMN IF NOT EXISTS check_type VARCHAR(120);
  ALTER TABLE custom_testcases ADD COLUMN IF NOT EXISTS command_text TEXT;
  ALTER TABLE custom_testcases ADD COLUMN IF NOT EXISTS expected_value TEXT;
  ALTER TABLE custom_testcases ADD COLUMN IF NOT EXISTS title_vi TEXT;
  ALTER TABLE custom_testcases ADD COLUMN IF NOT EXISTS description_vi TEXT;
  ALTER TABLE custom_testcases ADD COLUMN IF NOT EXISTS impact_vi TEXT;
  ALTER TABLE custom_testcases ADD COLUMN IF NOT EXISTS solution_vi TEXT;
  ALTER TABLE custom_testcases ADD COLUMN IF NOT EXISTS note TEXT;

  ALTER TABLE projects ADD COLUMN IF NOT EXISTS master_info_json JSONB NOT NULL DEFAULT '{}'::jsonb;
  ALTER TABLE project_hosts ADD COLUMN IF NOT EXISTS asset_id VARCHAR(100);

  CREATE TABLE IF NOT EXISTS project_master_assets (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    stt INTEGER NOT NULL DEFAULT 1,
    asset_id VARCHAR(100),
    hostname VARCHAR(255),
    ip VARCHAR(100),
    device_type VARCHAR(120),
    os_version TEXT,
    role_app TEXT,
    mac VARCHAR(100),
    environment VARCHAR(100),
    criticality VARCHAR(100),
    virt_platform VARCHAR(100),
    network_zone VARCHAR(120),
    owner VARCHAR(200),
    assessment_type VARCHAR(120),
    standard VARCHAR(200),
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  -- Đợt 2: Background Jobs Pause/Resume/Cancel + metadata columns
  ALTER TABLE background_jobs DROP CONSTRAINT IF EXISTS background_jobs_status_check;
  ALTER TABLE background_jobs ADD CONSTRAINT background_jobs_status_check
    CHECK (status IN ('QUEUED', 'RUNNING', 'PAUSED', 'DONE', 'FAILED', 'CANCELLED'));
  ALTER TABLE background_jobs ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;
  ALTER TABLE background_jobs ADD COLUMN IF NOT EXISTS progress_text TEXT;
  ALTER TABLE background_jobs ADD COLUMN IF NOT EXISTS label VARCHAR(255);
  `;

  await query(sql);
}
