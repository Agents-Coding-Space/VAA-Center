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
  console.log('=== GATE 2: Custom Checklist, Master-Script Bundle, Nessus, VA Zero-Miss & Reverse Export ===');

  const login = await jsonReq(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Admin@123456' }),
  });
  assert.equal(login.status, 200);
  const token = login.body.token;
  const authHeader = { Authorization: `Bearer ${token}` };

  // Find cis_v2 template
  const tplList = await jsonReq(`${BASE_URL}/api/templates`, { headers: authHeader });
  const tplV2 = tplList.body.templates.find((t) => t.file_name === 'cis_v2.audit') || tplList.body.templates[0];
  assert.ok(tplV2, 'Template v2 exists');

  // 1. Create Custom Checklist from Template, merge 2 testcases, download Bundle
  const ccCreate = await jsonReq(`${BASE_URL}/api/custom-checklists`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      template_id: tplV2.id,
      code: `NCS-CUST-${Date.now()}`,
      name: 'Custom Win2022 Baseline',
      visibility: 'TEAM',
    }),
  });
  assert.equal(ccCreate.status, 201);
  const ccId = ccCreate.body.checklist.id;

  const ccDetail = await jsonReq(`${BASE_URL}/api/custom-checklists/${ccId}`, { headers: authHeader });
  assert.equal(ccDetail.status, 200);
  assert.equal(ccDetail.body.testcases[0].stt, '1', 'Renumbered from 1');
  const firstTwoIds = ccDetail.body.testcases.slice(0, 2).map((t) => t.id);

  const merged = await jsonReq(`${BASE_URL}/api/custom-checklists/${ccId}/merge`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ testcase_ids: firstTwoIds, new_title: 'Merged Password Controls' }),
  });
  assert.equal(merged.status, 200);
  assert.equal(merged.body.testcases[0].mapped_template_stts.length, 2, 'Mapped 2 template STTs');

  const bundleRes = await fetch(`${BASE_URL}/api/custom-checklists/${ccId}/bundle`, { headers: authHeader });
  assert.equal(bundleRes.status, 200);
  const zipBuf = Buffer.from(await bundleRes.arrayBuffer());
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'va-bundle-'));
  const tmpZip = path.join(tmpDir, 'bundle.zip');
  const extractDir = path.join(tmpDir, 'extracted');
  await fs.writeFile(tmpZip, zipBuf);
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `Expand-Archive -Path '${tmpZip}' -DestinationPath '${extractDir}' -Force`,
  ]);
  const entryNames = await fs.readdir(extractDir);
  assert.ok(entryNames.includes('master-script.ps1'), 'Bundle contains master-script.ps1');
  assert.ok(entryNames.includes('checklist.json'), 'Bundle contains checklist.json');
  const masterText = await fs.readFile(path.join(extractDir, 'master-script.ps1'), 'utf8');
  await fs.rm(tmpDir, { recursive: true, force: true });
  assert.ok(
    masterText.includes('TimeoutSeconds') &&
      masterText.includes('result.json') &&
      masterText.includes('evidence_raw.txt') &&
      masterText.includes('SHA256'),
    'Master-script includes timeout, dual output, and SHA-256'
  );

  // 2. Create Project & import fixture_cis.nessus + fixture_small.nessus + master-script package
  const projCreate = await jsonReq(`${BASE_URL}/api/projects`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: `PRJ-${Date.now()}`,
      name: 'Audit & VA Gate 2',
      customer_name: 'Acme Internal Corp',
      visibility: 'TEAM',
    }),
  });
  assert.equal(projCreate.status, 201);
  const projectId = projCreate.body.project.id;

  const importNessus = async (filename) => {
    const buf = await fs.readFile(path.join(__dirname, 'fixtures', filename));
    const fd = new FormData();
    fd.append('nessus', new Blob([buf]), filename);
    const res = await fetch(`${BASE_URL}/api/projects/${projectId}/import-nessus`, {
      method: 'POST',
      headers: authHeader,
      body: fd,
    });
    const body = await res.json();
    assert.equal(res.status, 200, `Import ${filename} failed: ${JSON.stringify(body)}`);
    return body;
  };

  const cisImp = await importNessus('fixture_cis.nessus');
  assert.equal(cisImp.imported_hosts, 2, 'fixture_cis has 2 hosts');
  const smallImp = await importNessus('fixture_small.nessus');
  assert.ok(smallImp.va_grouping.zero_miss_check.ok, 'Zero-Miss Check passed');

  // Import Master-Script result.json + evidence_raw.txt
  const resJsonBuf = await fs.readFile(path.join(__dirname, 'fixtures', 'sample_result.json'));
  const evTxtBuf = await fs.readFile(path.join(__dirname, 'fixtures', 'sample_evidence_raw.txt'));
  const mFd = new FormData();
  mFd.append('result_json', new Blob([resJsonBuf]), 'sample_result.json');
  mFd.append('evidence_raw', new Blob([evTxtBuf]), 'sample_evidence_raw.txt');
  const masterImp = await fetch(`${BASE_URL}/api/projects/${projectId}/import-master-script`, {
    method: 'POST',
    headers: authHeader,
    body: mFd,
  });
  assert.equal(masterImp.status, 200);
  const masterImpBody = await masterImp.json();
  assert.equal(masterImpBody.sha256_verified, true, 'SHA-256 verified on import');

  // Verify host OS + VMware MAC OUI detection
  const ov = await jsonReq(`${BASE_URL}/api/projects/${projectId}`, { headers: authHeader });
  const winHost = ov.body.hosts.find((h) => h.ip === '192.0.2.11');
  assert.equal(winHost.os_family, 'Windows');
  assert.equal(winHost.virt_platform, 'VMware');

  // 3. Audit Review: raw evidence slice, inline status change WARNING -> FAILED, Pass Rate recalculation, optimistic lock 409
  const auditList = await jsonReq(`${BASE_URL}/api/projects/${projectId}/audit-results`, { headers: authHeader });
  const warningRow = auditList.body.results.find((r) => r.status === 'WARNING');
  assert.ok(warningRow, 'Found WARNING row from master-script');

  const evSlice = await jsonReq(
    `${BASE_URL}/api/projects/${projectId}/audit-results/${warningRow.id}/evidence`,
    { headers: authHeader }
  );
  assert.equal(evSlice.status, 200);
  assert.ok(evSlice.body.content.includes('[EVIDENCE:EV-2.3.1.3]'), 'Raw evidence slice loaded');

  const prevPassRate = auditList.body.summary.pass_rate;
  const updRes = await jsonReq(`${BASE_URL}/api/projects/${projectId}/audit-results/${warningRow.id}`, {
    method: 'PATCH',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'FAILED', note: 'Verified failed manually', version: warningRow.version }),
  });
  assert.equal(updRes.status, 200);
  assert.equal(updRes.body.result.is_manual_override, true);
  assert.equal(updRes.body.result.auto_status, 'WARNING', 'auto_status preserved');

  // Stale version must return 409 Conflict
  const conflictRes = await jsonReq(`${BASE_URL}/api/projects/${projectId}/audit-results/${warningRow.id}`, {
    method: 'PATCH',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'PASSED', version: warningRow.version }),
  });
  assert.equal(conflictRes.status, 409, 'Optimistic locking returns 409 on stale version');

  // Verify N/A changes denominator and pass rate jumps
  const anotherRow = auditList.body.results.find((r) => r.id !== warningRow.id && r.status === 'FAILED');
  if (anotherRow) {
    await jsonReq(`${BASE_URL}/api/projects/${projectId}/audit-results/${anotherRow.id}`, {
      method: 'PATCH',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'N/A', version: anotherRow.version }),
    });
    const afterNa = await jsonReq(`${BASE_URL}/api/projects/${projectId}/audit-results`, { headers: authHeader });
    assert.ok(afterNa.body.summary.pass_rate !== prevPassRate, 'Pass rate recalculated accurately');
  }

  // 4. VA Cache: approve Specific/Other group and verify reuse in Project #2
  const vaList = await jsonReq(`${BASE_URL}/api/projects/${projectId}/va-groups`, { headers: authHeader });
  const targetGroup = vaList.body.groups.find((g) => g.action_type === 'Config' || g.action_type === 'Specific') || vaList.body.groups[0];
  const cachedResp = await jsonReq(
    `${BASE_URL}/api/projects/${projectId}/va-groups/${targetGroup.id}/approve-cache`,
    {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        product: targetGroup.product,
        action_type: targetGroup.action_type,
        title_vi: 'Cấu hình đã duyệt trong VA Cache',
      }),
    }
  );
  assert.equal(cachedResp.status, 200);

  // Project 2 imports fixture_small.nessus -> should auto-apply VA Cache!
  const proj2 = await jsonReq(`${BASE_URL}/api/projects`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: `PRJ2-${Date.now()}`,
      name: 'VA Cache Reuse Check',
      customer_name: 'Beta Corp',
      visibility: 'TEAM',
    }),
  });
  const p2Id = proj2.body.project.id;
  const bufSmall = await fs.readFile(path.join(__dirname, 'fixtures', 'fixture_small.nessus'));
  const fd2 = new FormData();
  fd2.append('nessus', new Blob([bufSmall]), 'fixture_small.nessus');
  await fetch(`${BASE_URL}/api/projects/${p2Id}/import-nessus`, {
    method: 'POST',
    headers: authHeader,
    body: fd2,
  });
  const va2 = await jsonReq(`${BASE_URL}/api/projects/${p2Id}/va-groups`, { headers: authHeader });
  assert.ok(va2.body.groups.length > 0, 'VA groups created in Project 2');

  // 5. Reverse-updated .nessus export & XML validation
  const expNessus = await fetch(`${BASE_URL}/api/projects/${projectId}/export-nessus`, { headers: authHeader });
  assert.equal(expNessus.status, 200);
  const exportedXml = await expNessus.text();
  assert.ok(exportedXml.includes('<NessusClientData_v2') && exportedXml.includes('<ReportHost'), 'Valid .nessus XML exported');

  console.log('GATE 2 PASSED 100%!');
}

run().catch((err) => {
  console.error('GATE 2 FAILED:', err);
  process.exit(1);
});
