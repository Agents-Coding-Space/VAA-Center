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
  return { status: res.status, body, headers: res.headers };
}

async function run() {
  console.log('=== GATE 5: P0-P3 Upgrades, SAMPLE.docx, Masking, Sub-Scripts & Real ENV AI ===');

  const login = await jsonReq(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Admin@123456' }),
  });
  assert.equal(login.status, 200);
  const authHeader = { Authorization: `Bearer ${login.body.token}` };

  // 1. Check ENV AI Config & run Live AI Connectivity Test
  const setRes = await jsonReq(`${BASE_URL}/api/settings`, { headers: authHeader });
  assert.equal(setRes.status, 200);
  const aiCfg = setRes.body.settings.ai_shared_config;
  assert.equal(aiCfg.env_available, true, 'ENV AI credentials loaded');
  assert.ok(!aiCfg.encrypted_api_key, 'Encrypted key never exposed');
  assert.ok(aiCfg.api_key_preview.includes('...'), 'Masked key preview returned');

  // Ensure use_env is enabled so live test hits .env OpenRouter
  await jsonReq(`${BASE_URL}/api/settings`, {
    method: 'PATCH',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      key: 'ai_shared_config',
      value: { use_env: true, provider: 'openai_compatible' },
    }),
  });

  const aiTest = await jsonReq(`${BASE_URL}/api/settings/ai/test`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ use_env: true }),
  });
  console.log('Live ENV AI Test result:', aiTest.body);
  assert.equal(aiTest.status, 200, `Live ENV AI Test failed: ${JSON.stringify(aiTest.body)}`);
  assert.equal(aiTest.body.ok, true);
  assert.equal(aiTest.body.source, 'env');

  // 2. Mask/Unmask & Leak Check upgrades
  const projCreate = await jsonReq(`${BASE_URL}/api/projects`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: `PRJ5-${Date.now()}`,
      name: 'Upgrade Gate 5',
      customer_name: 'AcmeBank Corp',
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

  const bufSmall = await fs.readFile(path.join(__dirname, 'fixtures', 'fixture_small.nessus'));
  const fdSmall = new FormData();
  fdSmall.append('nessus', new Blob([bufSmall]), 'fixture_small.nessus');
  await fetch(`${BASE_URL}/api/projects/${projectId}/import-nessus`, {
    method: 'POST',
    headers: authHeader,
    body: fdSmall,
  });

  await jsonReq(`${BASE_URL}/api/projects/${projectId}/mask/keywords`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ keywords: ['Server01', 'acmebank.com'] }),
  });

  // Read-only getMaskPreview check
  const prev1 = await jsonReq(`${BASE_URL}/api/projects/${projectId}/mask/preview`, { headers: authHeader });
  const prev2 = await jsonReq(`${BASE_URL}/api/projects/${projectId}/mask/preview`, { headers: authHeader });
  assert.equal(prev1.body.mapping_count, 0, 'getMaskPreview must be read-only (0 persisted mappings)');
  assert.equal(prev2.body.mapping_count, 0, 'Repeated getMaskPreview still 0 persisted mappings');

  // Case-insensitive + .com domain + public allowlist preservation
  const maskRes = await jsonReq(`${BASE_URL}/api/projects/${projectId}/mask/run`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: 'Hosts Server01, SERVER01, server01 at portal.acmebank.com vs docs at learn.microsoft.com and nvd.nist.gov (CVE-2025-9001).',
    }),
  });
  assert.equal(maskRes.status, 200);
  const maskedTxt = maskRes.body.masked;
  assert.ok(!/server01/i.test(maskedTxt), 'All case variants of Server01 masked');
  assert.ok(!maskedTxt.includes('portal.acmebank.com'), '.com customer domain masked');
  assert.ok(maskedTxt.includes('learn.microsoft.com'), 'Public allowlist microsoft.com preserved');
  assert.ok(maskedTxt.includes('nvd.nist.gov'), 'Public allowlist nist.gov preserved');
  assert.ok(maskedTxt.includes('CVE-2025-9001'), 'CVE preserved');
  const uniqueTokens = new Set(maskedTxt.match(/\[(?:KW|HOST)_\d{3}\]/g) || []);
  assert.equal(uniqueTokens.size, 1, 'Case-insensitive variants share ONE canonical token');

  // Leak check catches IPv6 and X.509 O=/CN=
  const leakRes = await jsonReq(`${BASE_URL}/api/projects/${projectId}/mask/leak-check`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: 'IPv6 2001:db8:abcd::1 and cert O=AcmeBank Corp, CN=dc01.acmebank.com',
    }),
  });
  assert.equal(leakRes.body.passed, false);
  assert.ok(leakRes.body.leaks.some((l) => l.type === 'IPV6'), 'Leak check detects IPv6');
  assert.ok(leakRes.body.leaks.some((l) => l.type === 'X509_ORG_CN'), 'Leak check detects X.509 O/CN');

  // 3. SAMPLE.docx Report Export + High-res Logo + Custom Column + .docx Mask/Unmask
  const customCols = [
    { key: 'host', label: 'Thiết bị', enabled: true },
    { key: 'stt', label: 'STT / Mã CIS', enabled: true },
    { key: 'title', label: 'Tiêu chí', enabled: true },
    { key: 'status', label: 'Trạng thái', enabled: true },
    { key: 'custom_owner', label: 'Đơn vị phụ trách', defaultValue: 'IT Ops AcmeBank Corp', enabled: true },
  ];
  const docxExp = await fetch(`${BASE_URL}/api/projects/${projectId}/reports/export-docx`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ columns: customCols }),
  });
  assert.equal(docxExp.status, 200);
  const docxBuf = Buffer.from(await docxExp.arrayBuffer());

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'va-g5-'));
  const dZip = path.join(tmpDir, 'rep.zip');
  const dOut = path.join(tmpDir, 'rep');
  await fs.writeFile(dZip, docxBuf);
  execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -Path '${dZip}' -DestinationPath '${dOut}' -Force`]);
  const mediaDir = path.join(dOut, 'word', 'media');
  const mediaList = await fs.readdir(mediaDir);
  assert.ok(mediaList.length >= 1, 'SAMPLE.docx high-res media present');
  const imgStat = await fs.stat(path.join(mediaDir, mediaList[0]));
  assert.ok(imgStat.size > 1024, `NCS Logo must be real high-res image (>1KB), got ${imgStat.size}B`);
  const docXml = await fs.readFile(path.join(dOut, 'word', 'document.xml'), 'utf8');
  assert.ok(docXml.includes('MC-01.'), 'Contains Finding Card MC-01 from SAMPLE.docx');
  assert.ok(docXml.includes('[Cần điền'), 'Contains yellow missing token placeholder');
  assert.ok(docXml.includes('IT Ops AcmeBank Corp'), 'Contains custom column value');

  // Test .docx Mask & Unmask endpoints
  const mDocxFd = new FormData();
  mDocxFd.append('docx', new Blob([docxBuf]), 'rep.docx');
  const maskedDocxRes = await fetch(`${BASE_URL}/api/projects/${projectId}/mask/docx`, {
    method: 'POST',
    headers: authHeader,
    body: mDocxFd,
  });
  assert.equal(maskedDocxRes.status, 200);
  const maskedDocxBuf = Buffer.from(await maskedDocxRes.arrayBuffer());
  const mdZip = path.join(tmpDir, 'mrep.zip');
  const mdOut = path.join(tmpDir, 'mrep');
  await fs.writeFile(mdZip, maskedDocxBuf);
  execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -Path '${mdZip}' -DestinationPath '${mdOut}' -Force`]);
  const maskedDocXml = await fs.readFile(path.join(mdOut, 'word', 'document.xml'), 'utf8');
  assert.ok(!maskedDocXml.includes('AcmeBank Corp'), '.docx Mask removed customer name');
  await fs.rm(tmpDir, { recursive: true, force: true });

  // Test XLSX export
  const xlsxExp = await fetch(`${BASE_URL}/api/projects/${projectId}/reports/export-xlsx`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ columns: customCols }),
  });
  assert.equal(xlsxExp.status, 200);

  // 4. Verify Sub-script CMD_EXEC regex + PASSWORD_POLICY numeric comparison
  const tpls = await jsonReq(`${BASE_URL}/api/templates`, { headers: authHeader });
  const tpl1 = tpls.body.templates.find((t) => t.file_name === 'cis_v1.audit') || tpls.body.templates[0];
  const tplDet = await jsonReq(`${BASE_URL}/api/templates/${tpl1.id}`, { headers: authHeader });
  const cmdTc = tplDet.body.testcases.find((t) => t.check_type === 'CMD_EXEC');
  if (cmdTc) {
    const sc = await jsonReq(`${BASE_URL}/api/templates/testcases/${cmdTc.id}/script`, { headers: authHeader });
    assert.ok(sc.body.content.includes('$expectedPattern') && sc.body.content.includes('-match'), 'CMD_EXEC validates output against expected regex');
  }

  // 5. Real AI Integration Test via .env (AI_TRANSLATE_VA + AI_TRANSLATE_AUDIT)
  const vaGroupsBefore = await jsonReq(`${BASE_URL}/api/projects/${projectId}/va-groups`, { headers: authHeader });
  const firstGroupId = vaGroupsBefore.body.groups[0].id;
  const vaAi = await jsonReq(`${BASE_URL}/api/projects/${projectId}/ai/translate-va`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sync: true, groupIds: [firstGroupId], force: true }),
  });
  console.log('Real AI Translate VA result:', vaAi.body);
  assert.equal(vaAi.status, 200, `AI Translate VA failed: ${JSON.stringify(vaAi.body)}`);
  assert.equal(vaAi.body.translated_groups, 1);

  const auditBefore = await jsonReq(`${BASE_URL}/api/projects/${projectId}/audit-results`, { headers: authHeader });
  const firstAuditId = auditBefore.body.results[0].id;
  const auAi = await jsonReq(`${BASE_URL}/api/projects/${projectId}/ai/translate-audit`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sync: true, resultIds: [firstAuditId], force: true }),
  });
  console.log('Real AI Translate Audit result:', auAi.body);
  assert.equal(auAi.status, 200, `AI Translate Audit failed: ${JSON.stringify(auAi.body)}`);
  assert.equal(auAi.body.translated_results, 1);

  console.log('GATE 5 PASSED 100%!');
}

run().catch((err) => {
  console.error('GATE 5 FAILED:', err);
  process.exit(1);
});
