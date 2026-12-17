import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:4000';

async function jsonReq(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

async function run() {
  console.log('=== GATE 4: Custom DOCX/XLSX Reports, Reverse Sync & 9-Tool MCP Server ===');

  const login = await jsonReq(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Admin@123456' }),
  });
  assert.equal(login.status, 200);
  const token = login.body.token;
  const authHeader = { Authorization: `Bearer ${token}` };

  // Create Project with fixture_cis + fixture_small
  const projCreate = await jsonReq(`${BASE_URL}/api/projects`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: `PRJ4-${Date.now()}`,
      name: 'Report & MCP Gate 4',
      customer_name: 'DeltaBank VN',
      visibility: 'TEAM',
    }),
  });
  const projectId = projCreate.body.project.id;

  const bufCis = await fs.readFile(path.join(__dirname, 'fixtures', 'fixture_cis.nessus'));
  const fd = new FormData();
  fd.append('nessus', new Blob([bufCis]), 'fixture_cis.nessus');
  await fetch(`${BASE_URL}/api/projects/${projectId}/import-nessus`, {
    method: 'POST',
    headers: authHeader,
    body: fd,
  });

  // Save an Executive Summary & add a manual note to row 1.1.4 to verify note preservation during reverse sync
  await jsonReq(`${BASE_URL}/api/projects/${projectId}/ai/exec-summary`, {
    method: 'PATCH',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ executive_summary_vi: 'Tóm tắt kiểm toán DeltaBank VN đã duyệt.' }),
  });

  const auditBefore = await jsonReq(`${BASE_URL}/api/projects/${projectId}/audit-results`, { headers: authHeader });
  const row114 = auditBefore.body.results.find((r) => r.stt === '1.1.4');
  assert.ok(row114, 'Found 1.1.4 audit result');
  await jsonReq(`${BASE_URL}/api/projects/${projectId}/audit-results/${row114.id}`, {
    method: 'PATCH',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ note: 'Customer exception approved', version: row114.version }),
  });

  // 1. Export .docx with 2 different column configurations & validate XML + NCS Logo
  const colCfg1 = [
    { key: 'host', label: 'Thiết bị', enabled: true },
    { key: 'stt', label: 'STT', enabled: true },
    { key: 'title', label: 'Tiêu chí', enabled: true },
    { key: 'status', label: 'Trạng thái', enabled: true },
  ];
  const colCfg2 = [
    { key: 'stt', label: 'Mã CIS', enabled: true },
    { key: 'status', label: 'Trạng thái', enabled: true },
    { key: 'note', label: 'Ghi chú', enabled: true },
  ];

  const exp1 = await fetch(`${BASE_URL}/api/projects/${projectId}/reports/export-docx`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ columns: colCfg1 }),
  });
  assert.equal(exp1.status, 200);
  const docx1Buf = Buffer.from(await exp1.arrayBuffer());

  const exp2 = await fetch(`${BASE_URL}/api/projects/${projectId}/reports/export-docx`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ columns: colCfg2 }),
  });
  assert.equal(exp2.status, 200);
  const docx2Buf = Buffer.from(await exp2.arrayBuffer());

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'va-docx-'));
  const d1Zip = path.join(tmpDir, 'r1.zip');
  const d1Out = path.join(tmpDir, 'r1');
  await fs.writeFile(d1Zip, docx1Buf);
  execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -Path '${d1Zip}' -DestinationPath '${d1Out}' -Force`]);
  const doc1Xml = await fs.readFile(path.join(d1Out, 'word', 'document.xml'), 'utf8');
  assert.ok(doc1Xml.includes('Tóm tắt kiểm toán DeltaBank VN đã duyệt.'), 'DOCX 1 includes Executive Summary');
  assert.ok(doc1Xml.includes('Thiết bị') && doc1Xml.includes('Tiêu chí'), 'DOCX 1 matches column config 1');
  const mediaFiles = await fs.readdir(path.join(d1Out, 'word', 'media'));
  assert.ok(mediaFiles.length >= 1, 'DOCX embeds NCS logo media');

  // Modify status of 1.1.4 from FAILED -> N/A inside DOCX 2 XML, repackage, and upload to Reverse Sync!
  const d2Zip = path.join(tmpDir, 'r2.zip');
  const d2Out = path.join(tmpDir, 'r2');
  await fs.writeFile(d2Zip, docx2Buf);
  execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -Path '${d2Zip}' -DestinationPath '${d2Out}' -Force`]);
  const doc2XmlPath = path.join(d2Out, 'word', 'document.xml');
  let doc2Xml = await fs.readFile(doc2XmlPath, 'utf8');
  const appIdx = doc2Xml.indexOf('PHỤ LỤC CHI TIẾT KẾT QUẢ KIỂM TRA AUDIT');
  assert.ok(appIdx !== -1, 'Appendix heading present');
  const appendixSlice = doc2Xml.slice(appIdx);
  assert.ok(appendixSlice.includes('Mã CIS') && !appendixSlice.includes('Thiết bị'), 'DOCX 2 matches column config 2');
  assert.ok(appendixSlice.includes('FAILED (Không đạt)'), 'Appendix contains FAILED (Không đạt) before edit');
  doc2Xml = doc2Xml.slice(0, appIdx) + appendixSlice.replace('FAILED (Không đạt)', 'N/A (Không áp dụng)');
  await fs.writeFile(doc2XmlPath, doc2Xml, 'utf8');

  const editedDocxPath = path.join(tmpDir, 'edited.docx');
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${d2Out}', '${editedDocxPath}')`,
  ]);
  const editedBuf = await fs.readFile(editedDocxPath);
  const syncFd = new FormData();
  syncFd.append('report', new Blob([editedBuf]), 'edited.docx');
  const syncRes = await fetch(`${BASE_URL}/api/projects/${projectId}/reports/sync`, {
    method: 'POST',
    headers: authHeader,
    body: syncFd,
  });
  const syncBody = await syncRes.json();
  assert.equal(syncRes.status, 200, `Reverse sync failed: ${JSON.stringify(syncBody)}`);
  assert.ok(syncBody.updated_rows >= 1, `Reverse sync updated row from edited DOCX: ${JSON.stringify(syncBody)}`);
  assert.ok(
    syncBody.summary.pass_rate > auditBefore.body.summary.pass_rate,
    `Pass rate recalculated accurately after N/A (${auditBefore.body.summary.pass_rate}% -> ${syncBody.summary.pass_rate}%)`
  );

  // Verify manual note was NOT wiped
  const auditAfter = await jsonReq(`${BASE_URL}/api/projects/${projectId}/audit-results`, { headers: authHeader });
  const row114After = auditAfter.body.results.find((r) => r.id === row114.id);
  assert.equal(row114After.status, 'N/A');
  assert.equal(row114After.note, 'Customer exception approved', 'Manual note preserved on reverse sync');
  await fs.rm(tmpDir, { recursive: true, force: true });

  // 2. Test 9-Tool MCP Server & Security Boundaries
  const tokRes = await jsonReq(`${BASE_URL}/api/mcp/tokens`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Gate4-Scoped-Token',
      allowed_scopes: ['read', 'draft'],
      allowed_project_ids: [projectId],
    }),
  });
  assert.equal(tokRes.status, 201);
  const mcpToken = tokRes.body.raw_token;

  const mcpCall = (toolName, args = {}) =>
    jsonReq(`${BASE_URL}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mcpToken}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: toolName, arguments: args } }),
    });

  // Read-only tools (all 6)
  for (const [tool, args] of [
    ['list_allowed_projects', {}],
    ['get_project_overview', { project_id: projectId }],
    ['list_va_groups', { project_id: projectId }],
    ['list_audit_results', { project_id: projectId }],
    ['search_checklist_library', { query: '1.1.1' }],
    ['list_pending_review_items', { project_id: projectId }],
  ]) {
    const r = await mcpCall(tool, args);
    assert.equal(r.status, 200);
    assert.ok(r.body.result, `MCP tool ${tool} succeeded: ${JSON.stringify(r.body)}`);
    const serialized = JSON.stringify(r.body.result);
    assert.ok(!serialized.includes('192.0.2.11'), `${tool} masked IP 192.0.2.11`);
    assert.ok(!serialized.includes('DeltaBank'), `${tool} masked customer name`);
  }

  // Draft tools MUST be blocked by default!
  const draftBlocked = await mcpCall('submit_summary_draft', {
    project_id: projectId,
    summary: 'Draft summary attempt',
  });
  assert.ok(draftBlocked.body.error, 'Draft tool blocked while disabled by default');

  // Enable draft tools, then invoke all 3 draft tools -> verify queued in mcp_drafts
  await jsonReq(`${BASE_URL}/api/settings`, {
    method: 'PATCH',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      key: 'mcp_tools_enabled',
      value: {
        list_allowed_projects: true,
        get_project_overview: true,
        list_va_groups: true,
        list_audit_results: true,
        search_checklist_library: true,
        list_pending_review_items: true,
        submit_translation_draft: true,
        submit_va_group_draft: true,
        submit_summary_draft: true,
      },
    }),
  });

  const d1 = await mcpCall('submit_summary_draft', { project_id: projectId, summary: 'MCP Draft Exec Summary' });
  assert.ok(d1.body.result?.structuredContent?.draft?.id, 'submit_summary_draft queued');
  const d2 = await mcpCall('submit_translation_draft', { project_id: projectId, testcase_id: 1, title_vi: 'Đề xuất dịch MCP' });
  assert.ok(d2.body.result?.structuredContent?.draft?.id, 'submit_translation_draft queued');
  const vaGroups = await jsonReq(`${BASE_URL}/api/projects/${projectId}/va-groups`, { headers: authHeader });
  const firstGroupId = vaGroups.body.groups?.[0]?.id || 1;
  const d3 = await mcpCall('submit_va_group_draft', {
    project_id: projectId,
    group_id: firstGroupId,
    product: 'Windows Server 2022',
    action_type: 'Patch',
    title_vi: 'Đề xuất nhóm VA từ MCP',
  });
  assert.ok(d3.body.result?.structuredContent?.draft?.id, 'submit_va_group_draft queued');

  // Restore default disabled state for 3 draft tools
  await jsonReq(`${BASE_URL}/api/settings`, {
    method: 'PATCH',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      key: 'mcp_tools_enabled',
      value: {
        list_allowed_projects: true,
        get_project_overview: true,
        list_va_groups: true,
        list_audit_results: true,
        search_checklist_library: true,
        list_pending_review_items: true,
        submit_translation_draft: false,
        submit_va_group_draft: false,
        submit_summary_draft: false,
      },
    }),
  });

  // Out-of-scope project & forbidden tools must be blocked
  const outScope = await mcpCall('get_project_overview', { project_id: 999999 });
  assert.ok(outScope.body.error, 'Out-of-scope project blocked');
  const forbidden = await mcpCall('read_raw_nessus_file', { project_id: projectId });
  assert.ok(forbidden.body.error, 'Forbidden raw tool blocked');

  // Verify access logs recorded
  const logs = await jsonReq(`${BASE_URL}/api/mcp/logs`, { headers: authHeader });
  assert.ok(logs.body.logs.some((l) => l.status === 'ALLOWED'), 'ALLOWED calls logged');
  assert.ok(logs.body.logs.some((l) => l.status === 'DENIED_FORBIDDEN'), 'DENIED_FORBIDDEN logged');
  assert.ok(logs.body.logs.some((l) => l.status === 'DENIED_DISABLED'), 'DENIED_DISABLED logged');

  console.log('GATE 4 PASSED 100%!');
}

run().catch((err) => {
  console.error('GATE 4 FAILED:', err);
  process.exit(1);
});
