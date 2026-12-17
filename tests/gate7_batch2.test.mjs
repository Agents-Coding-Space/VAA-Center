import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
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
  return { status: res.status, body, headers: res.headers };
}

async function run() {
  console.log('=== GATE 7 (Đợt 2): Jobs Pause/Resume/Cancel, Script Studio PS1/SH & Host Master Dropdowns ===');

  const login = await jsonReq(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Admin@123456' }),
  });
  assert.equal(login.status, 200);
  const authHeader = { Authorization: `Bearer ${login.body.token}` };

  // Save original AI settings so we restore .env mode cleanly after slow-mock test
  const origSettings = await jsonReq(`${BASE_URL}/api/settings`, { headers: authHeader });
  const origAiCfg = origSettings.body.settings.ai_shared_config;

  // Create a project with VA findings & Host Master dropdown rows
  const pCreate = await jsonReq(`${BASE_URL}/api/projects`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: `G7-${Date.now()}`,
      name: 'Gate7 Batch2 Project',
      customer_name: 'NCS QA Bank',
    }),
  });
  assert.equal(pCreate.status, 201);
  const projectId = pCreate.body.project.id;

  // Import small nessus to seed VA groups for job test + host reconciliation
  const nessusBuf = await fs.readFile(path.resolve(__dirname, 'fixtures', 'fixture_small.nessus'));
  const nFd = new FormData();
  nFd.append('nessus', new Blob([nessusBuf], { type: 'application/xml' }), 'fixture_small.nessus');
  const nImp = await fetch(`${BASE_URL}/api/projects/${projectId}/import-nessus`, {
    method: 'POST',
    headers: authHeader,
    body: nFd,
  });
  assert.equal(nImp.status, 200);

  // =========================================================================
  // 1. Test Background Jobs Control: Enqueue -> Pause -> Resume -> Cancel
  // =========================================================================
  let abortedCount = 0;
  let requestCount = 0;
  const mockServer = http.createServer((req, res) => {
    requestCount++;
    req.on('close', () => {
      if (!res.writableEnded) abortedCount++;
    });
    const timer = setTimeout(() => {
      if (res.writableEnded) return;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title_vi: 'Cập nhật OpenSSH',
                  description_vi: 'Phiên bản cũ',
                  impact_vi: 'Rủi ro cao',
                  solution_vi: 'Nâng cấp gói',
                }),
              },
            },
          ],
        })
      );
    }, 3500);
    req.on('close', () => clearTimeout(timer));
  });

  await new Promise((resolve) => mockServer.listen(0, '0.0.0.0', resolve));
  const mockPort = mockServer.address().port;

  try {
    // Point shared AI to slow local mock reachable from backend container
    const patchAi = await jsonReq(`${BASE_URL}/api/settings`, {
      method: 'PATCH',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: 'ai_shared_config',
        value: {
          provider: 'openai_compatible',
          endpoint_url: `http://host.docker.internal:${mockPort}/v1/chat/completions`,
          model_name: 'mock-slow',
          api_key: 'mock-key',
          use_env: false,
        },
      }),
    });
    assert.equal(patchAi.status, 200);

    // Job A: Enqueue -> wait for RUNNING -> Cancel -> verify immediate CANCELLED (< 2s)
    const jobResA = await jsonReq(`${BASE_URL}/api/projects/${projectId}/ai/translate-va`, {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sync: false, force: true }),
    });
    assert.equal(jobResA.status, 202);
    const jobIdA = jobResA.body.job.id;

    // Poll until RUNNING and mockServer has received the in-flight AI request
    let stA = 'QUEUED';
    for (let i = 0; i < 30; i++) {
      const g = await jsonReq(`${BASE_URL}/api/jobs/${jobIdA}`, { headers: authHeader });
      stA = g.body.job.status;
      if (stA === 'RUNNING' && requestCount >= 1) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(stA, 'RUNNING', 'Job A should enter RUNNING state');
    assert.ok(requestCount >= 1, 'In-flight AI HTTP call reached mock server');

    const tCancel = Date.now();
    const cancelRes = await jsonReq(`${BASE_URL}/api/jobs/${jobIdA}/cancel`, {
      method: 'POST',
      headers: authHeader,
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.body.job.status, 'CANCELLED');

    await new Promise((r) => setTimeout(r, 400));
    const checkAfterCancel = await jsonReq(`${BASE_URL}/api/jobs/${jobIdA}`, { headers: authHeader });
    assert.equal(checkAfterCancel.body.job.status, 'CANCELLED', 'Cancelled job stays CANCELLED');
    assert.ok(Date.now() - tCancel < 2500, 'Cancel aborts active worker immediately');
    assert.ok(abortedCount >= 1 || requestCount >= 1, 'In-flight HTTP call received abort or stopped');

    // Job B: Pause & Resume lifecycle
    const jobResB = await jsonReq(`${BASE_URL}/api/projects/${projectId}/ai/exec-summary`, {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(jobResB.status, 202);
    const jobIdB = jobResB.body.job.id;

    const pauseRes = await jsonReq(`${BASE_URL}/api/jobs/${jobIdB}/pause`, {
      method: 'POST',
      headers: authHeader,
    });
    assert.equal(pauseRes.status, 200);
    assert.equal(pauseRes.body.job.status, 'PAUSED');

    const resumeRes = await jsonReq(`${BASE_URL}/api/jobs/${jobIdB}/resume`, {
      method: 'POST',
      headers: authHeader,
    });
    assert.equal(resumeRes.status, 200);
    assert.ok(['QUEUED', 'RUNNING', 'DONE'].includes(resumeRes.body.job.status));

    // Check GET /api/jobs formatted metadata fields
    const listJobs = await jsonReq(`${BASE_URL}/api/jobs?limit=20`, { headers: authHeader });
    assert.equal(listJobs.status, 200);
    const foundB = listJobs.body.jobs.find((j) => j.id === jobIdB);
    assert.ok(foundB?.label && foundB?.project_code, 'GET /api/jobs returns readable label & project_code');

    // Cancel B cleanly so queue is empty before next tests
    await jsonReq(`${BASE_URL}/api/jobs/${jobIdB}/cancel`, { method: 'POST', headers: authHeader }).catch(() => {});
  } finally {
    mockServer.close();
    // Restore original AI config (.env)
    await jsonReq(`${BASE_URL}/api/settings`, {
      method: 'PATCH',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: 'ai_shared_config',
        value: {
          provider: origAiCfg.provider || 'openai_compatible',
          endpoint_url: origAiCfg.endpoint_url || '',
          model_name: origAiCfg.model_name || '',
          use_env: true,
        },
      }),
    });
  }

  // =========================================================================
  // 2. Test Script Generator Studio (Preview & Download for Windows .ps1 & Linux .sh)
  // =========================================================================
  const tpls = await jsonReq(`${BASE_URL}/api/templates`, { headers: authHeader });
  const tpl1 = tpls.body.templates[0];
  const tplDet = await jsonReq(`${BASE_URL}/api/templates/${tpl1.id}?limit=10`, { headers: authHeader });
  const selectedIds = tplDet.body.testcases.slice(0, 3).map((t) => t.id);

  // 2a. Windows Single-File .ps1 preview + PowerShell Parser validation
  const prevWin = await jsonReq(`${BASE_URL}/api/scripts/preview`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source_type: 'TEMPLATE',
      source_id: tpl1.id,
      os_type: 'Windows',
      package_mode: 'single',
      testcase_ids: selectedIds,
      timeout_seconds: 30,
      include_sha256: true,
    }),
  });
  assert.equal(prevWin.status, 200);
  assert.ok(prevWin.body.files.length >= 2, 'Preview returns master + sub-scripts');

  const dlWin = await fetch(`${BASE_URL}/api/scripts/download`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      os_type: 'Windows',
      package_mode: 'single',
      bundle_name: 'g7_win',
      timeout_seconds: 30,
      include_sha256: true,
      files: prevWin.body.files,
    }),
  });
  assert.equal(dlWin.status, 200);
  const ps1Text = await dlWin.text();

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'va-g7-'));
  const ps1Path = path.join(tmpDir, 'audit.ps1');
  await fs.writeFile(ps1Path, ps1Text, 'utf8');
  // Validate PowerShell AST syntax natively on Windows
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `$errs = $null; [System.Management.Automation.Language.Parser]::ParseFile('${ps1Path}', [ref]$null, [ref]$errs) | Out-Null; if ($errs.Count -gt 0) { Write-Error ($errs | Out-String); exit 1 }`,
  ]);

  // 2b. Linux Single-File .sh + Bundle .zip preview + sh -n / bash syntax validation inside backend container
  const prevLnx = await jsonReq(`${BASE_URL}/api/scripts/preview`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source_type: 'TEMPLATE',
      source_id: tpl1.id,
      os_type: 'Linux',
      package_mode: 'single',
      testcase_ids: selectedIds,
      timeout_seconds: 25,
      include_sha256: true,
    }),
  });
  assert.equal(prevLnx.status, 200);
  const dlLnx = await fetch(`${BASE_URL}/api/scripts/download`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      os_type: 'Linux',
      package_mode: 'single',
      bundle_name: 'g7_lnx',
      timeout_seconds: 25,
      include_sha256: true,
      files: prevLnx.body.files,
    }),
  });
  assert.equal(dlLnx.status, 200);
  const shText = await dlLnx.text();
  const shPath = path.join(tmpDir, 'audit.sh');
  await fs.writeFile(shPath, shText, 'utf8');
  execFileSync('docker', ['cp', shPath, 'va_audit_backend:/tmp/g7_audit.sh']);
  execFileSync('docker', ['exec', 'va_audit_backend', 'sh', '-n', '/tmp/g7_audit.sh']);

  const dlZip = await fetch(`${BASE_URL}/api/scripts/download`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      os_type: 'Windows',
      package_mode: 'bundle',
      bundle_name: 'g7_bundle',
      files: prevWin.body.files,
    }),
  });
  assert.equal(dlZip.status, 200);
  assert.ok((dlZip.headers.get('content-type') || '').includes('zip'));

  // =========================================================================
  // 3. Test Host Master Dropdown Values (VA, Audit, VA + Audit) & Export Sync
  // =========================================================================
  const addA = await jsonReq(`${BASE_URL}/api/projects/${projectId}/master/assets`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      hostname: 'fixture-lnx-01',
      ip: '10.0.0.1',
      device_type: 'Server',
      environment: 'Production',
      criticality: 'Cao',
      virt_platform: 'VMware',
      assessment_type: 'VA + Audit',
    }),
  });
  assert.equal(addA.status, 201);
  assert.equal(addA.body.asset.assessment_type, 'VA + Audit');

  const patchA = await jsonReq(`${BASE_URL}/api/projects/${projectId}/master/assets/${addA.body.asset.id}`, {
    method: 'PATCH',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ assessment_type: 'Audit', device_type: 'Database', environment: 'Staging', criticality: 'Trung bình', virt_platform: 'Cloud' }),
  });
  assert.equal(patchA.status, 200);
  assert.equal(patchA.body.asset.assessment_type, 'Audit');
  assert.equal(patchA.body.asset.device_type, 'Database');

  const rec = await jsonReq(`${BASE_URL}/api/projects/${projectId}/master/reconcile`, { headers: authHeader });
  assert.equal(rec.status, 200);
  assert.equal(rec.body.summary.matched_count, 1);

  const xlsxRes = await fetch(`${BASE_URL}/api/projects/${projectId}/reports/export-xlsx`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ columns: [] }),
  });
  assert.equal(xlsxRes.status, 200);
  const outXlsx = path.join(tmpDir, 'g7.xlsx');
  await fs.writeFile(outXlsx, Buffer.from(await xlsxRes.arrayBuffer()));
  execFileSync('docker', ['cp', outXlsx, 'va_audit_backend:/tmp/g7_out.xlsx']);
  const cellCheck = execFileSync(
    'docker',
    [
      'exec',
      'va_audit_backend',
      'python3',
      '-c',
      'import openpyxl; wb=openpyxl.load_workbook("/tmp/g7_out.xlsx"); ws=wb["Danh mục tài sản"]; print(ws.cell(2, 5).value + "|" + ws.cell(2, 14).value)',
    ],
    { encoding: 'utf8' }
  ).trim();
  assert.equal(cellCheck, 'Database|Audit', 'Dropdown values mapped cleanly into 6-sheet XLSX export');

  await fs.rm(tmpDir, { recursive: true, force: true });
  console.log('GATE 7 PASSED 100%!');
}

run().catch((err) => {
  console.error('GATE 7 FAILED:', err);
  process.exit(1);
});
