import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:4000';
const FRONTEND_URL = process.env.TEST_FRONTEND_URL || 'http://localhost:3000';
const STORAGE_ROOT = path.resolve(__dirname, '../storage');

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
  console.log('=== GATE 1: Infrastructure, Auth, Templates, Scripts & Cross-Map ===');

  const health = await jsonReq(`${BASE_URL}/api/health`);
  assert.equal(health.status, 200, 'Backend /api/health should return 200');

  const feRes = await fetch(FRONTEND_URL);
  assert.equal(feRes.status, 200, 'Frontend should return 200');
  const feHtml = await feRes.text();
  assert.ok(feHtml.includes('VA-Audit Center'), 'Frontend HTML title present');

  const lightLogo = await fetch(`${BASE_URL}/api/settings/logo/light`);
  const darkLogo = await fetch(`${BASE_URL}/api/settings/logo/dark`);
  assert.equal(lightLogo.status, 200);
  assert.equal(darkLogo.status, 200);
  assert.ok((await lightLogo.text()).includes('<svg'), 'Light NCS logo is valid SVG');
  assert.ok((await darkLogo.text()).includes('<svg'), 'Dark NCS logo is valid SVG');

  const adminLogin = await jsonReq(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Admin@123456' }),
  });
  assert.equal(adminLogin.status, 200, 'Admin login should succeed');
  const adminToken = adminLogin.body.token;

  const memberLogin = await jsonReq(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'member', password: 'Member@123456' }),
  });
  assert.equal(memberLogin.status, 200, 'Member login should succeed');
  const memberToken = memberLogin.body.token;

  const themeRes = await jsonReq(`${BASE_URL}/api/auth/theme`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${memberToken}`,
    },
    body: JSON.stringify({ theme: 'dark' }),
  });
  assert.equal(themeRes.status, 200);
  assert.equal(themeRes.body.user.theme, 'dark');

  const uploadAudit = async (fileName) => {
    const buf = await fs.readFile(path.join(__dirname, 'fixtures', fileName));
    const fd = new FormData();
    fd.append('audit', new Blob([buf]), fileName);
    fd.append('standard', 'CIS');
    const res = await fetch(`${BASE_URL}/api/templates/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: fd,
    });
    const body = await res.json();
    assert.equal(res.status, 201, `Upload ${fileName} failed: ${JSON.stringify(body)}`);
    return body.template;
  };

  const tpl1 = await uploadAudit('cis_v1.audit');
  const tpl2 = await uploadAudit('cis_v2.audit');
  assert.equal(tpl1.testcase_count, 5, `cis_v1 should extract 5 testcases, got ${tpl1.testcase_count}`);
  assert.equal(tpl2.testcase_count, 6, `cis_v2 should extract 6 testcases, got ${tpl2.testcase_count}`);

  const detail1 = await jsonReq(`${BASE_URL}/api/templates/${tpl1.id}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(detail1.status, 200);
  const cmdTc = detail1.body.testcases.find((t) => t.stt === '18.9.53.1.1');
  assert.ok(cmdTc && cmdTc.extra_fields?.cmd, 'extra_fields preserved cmd');

  const regTc = detail1.body.testcases.find((t) => t.stt === '1.1.1');
  assert.ok(regTc && regTc.extra_fields?.reg_key, 'extra_fields preserved reg_key');

  const scriptPath = path.join(STORAGE_ROOT, regTc.script_path);
  const scriptContent = await fs.readFile(scriptPath, 'utf8');
  assert.ok(scriptContent.includes('try {') && scriptContent.includes('catch {'), 'Sub-script has try/catch');

  const cross = await jsonReq(`${BASE_URL}/api/templates/${tpl1.id}/cross-map`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ target_template_id: tpl2.id }),
  });
  assert.equal(cross.status, 200);
  assert.equal(cross.body.matched_count, 5, `Expected all 5 v1 items matched in v2, got ${cross.body.matched_count}`);
  const shiftedMatch = cross.body.mappings.find((m) => m.source_stt === '18.9.53.1.1');
  assert.equal(shiftedMatch?.target_stt, '18.10.90.1.1', 'Shifted STT 18.9.53.1.1 mapped to 18.10.90.1.1 via tech_key');

  const memberPatch = await jsonReq(`${BASE_URL}/api/templates/${tpl1.id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${memberToken}`,
    },
    body: JSON.stringify({ name: 'Hacked' }),
  });
  assert.equal(memberPatch.status, 403, 'Member must be blocked (403) from editing Template');

  const memberDel = await jsonReq(`${BASE_URL}/api/templates/${tpl1.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${memberToken}` },
  });
  assert.equal(memberDel.status, 403, 'Member must be blocked (403) from deleting Template');

  console.log('GATE 1 PASSED 100%!');
}

run().catch((err) => {
  console.error('GATE 1 FAILED:', err);
  process.exit(1);
});
