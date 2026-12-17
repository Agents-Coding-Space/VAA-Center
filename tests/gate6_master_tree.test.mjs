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
  console.log('=== GATE 6: 2-Level Tree, Testcase Editor, Host Master 16-Col, Reconciliation & 6-Sheet Export ===');

  const login = await jsonReq(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Admin@123456' }),
  });
  assert.equal(login.status, 200);
  const authHeader = { Authorization: `Bearer ${login.body.token}` };

  // 1. Upload .audit template & test PATCH/DELETE testcase technical fields
  const auditPath = path.resolve(__dirname, 'fixtures', 'cis_v1.audit');
  const auditBuf = await fs.readFile(auditPath);
  const fd = new FormData();
  fd.append('name', `Gate6 Win Template ${Date.now()}`);
  fd.append('standard', 'CIS');
  fd.append('audit', new Blob([auditBuf], { type: 'text/plain' }), 'cis_v1.audit');
  const tplUpload = await fetch(`${BASE_URL}/api/templates/upload`, {
    method: 'POST',
    headers: authHeader,
    body: fd,
  });
  assert.equal(tplUpload.status, 201);
  const tplData = await tplUpload.json();
  const tplId = tplData.template.id;

  const tplDetail = await jsonReq(`${BASE_URL}/api/templates/${tplId}?limit=100`, { headers: authHeader });
  assert.equal(tplDetail.status, 200);
  assert.ok(tplDetail.body.categories.length >= 1, 'Template has categories');
  assert.ok(tplDetail.body.testcases.length >= 3, 'Template has testcases');

  const firstTc = tplDetail.body.testcases[0];
  const patchTc = await jsonReq(`${BASE_URL}/api/templates/${tplId}/testcases/${firstTc.id}`, {
    method: 'PATCH',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cis_mapping_id: 'CIS-1.1.1-CUSTOM',
      command_text: 'secedit /export /cfg sec.inf',
      expected_value: '24',
      title_vi: 'Lịch sử mật khẩu tối thiểu 24',
      note: 'Verified by Gate6',
    }),
  });
  assert.equal(patchTc.status, 200);
  assert.equal(patchTc.body.testcase.cis_mapping_id, 'CIS-1.1.1-CUSTOM');
  assert.equal(patchTc.body.testcase.title_vi, 'Lịch sử mật khẩu tối thiểu 24');
  assert.equal(patchTc.body.testcase.note, 'Verified by Gate6');

  const lastTc = tplDetail.body.testcases[tplDetail.body.testcases.length - 1];
  const delTc = await jsonReq(`${BASE_URL}/api/templates/${tplId}/testcases/${lastTc.id}`, {
    method: 'DELETE',
    headers: authHeader,
  });
  assert.equal(delTc.status, 200);
  assert.equal(delTc.body.deleted, true);

  // 2. Empty Custom Checklist -> Category CRUD + Drag whole Template Category + Single Testcase -> Hierarchical STT 1.1, 1.2
  const ccCreate = await jsonReq(`${BASE_URL}/api/custom-checklists`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: `G6-${Date.now()}`,
      name: 'Gate6 2-Level Builder',
      os_type: 'Windows',
      visibility: 'TEAM',
    }),
  });
  assert.equal(ccCreate.status, 201);
  const ccId = ccCreate.body.checklist.id;

  const addCat = await jsonReq(`${BASE_URL}/api/custom-checklists/${ccId}/categories`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Custom Account Policies' }),
  });
  assert.equal(addCat.status, 201);
  const targetCustomCat = addCat.body.categories[addCat.body.categories.length - 1];

  // Rename category
  const renameCat = await jsonReq(
    `${BASE_URL}/api/custom-checklists/${ccId}/categories/${targetCustomCat.id}`,
    {
      method: 'PATCH',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Chính sách Tài khoản' }),
    }
  );
  assert.equal(renameCat.status, 200);
  assert.ok(renameCat.body.categories.some((c) => c.name === 'Chính sách Tài khoản'));

  // Drag entire template category (use category of firstTc so it has testcases) into Custom Checklist
  const srcCatId = firstTc.category_id;
  const dragCatRes = await jsonReq(`${BASE_URL}/api/custom-checklists/${ccId}/items`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ template_category_id: srcCatId, hierarchical: true }),
  });
  assert.equal(dragCatRes.status, 200);
  assert.ok(dragCatRes.body.testcases.length >= 1, 'Whole category testcases imported');
  assert.ok(
    dragCatRes.body.testcases.some((t) => /^\d+\.\d+$/.test(t.stt)),
    'Hierarchical STT format N.M enforced'
  );

  // Add manual item under targetCustomCat and edit all technical fields
  const addManual = await jsonReq(`${BASE_URL}/api/custom-checklists/${ccId}/items`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      custom_category_id: targetCustomCat.id,
      hierarchical: true,
      manual_item: {
        title: 'Check Custom Banner',
        title_vi: 'Kiểm tra Banner đăng nhập',
        cis_mapping_id: '2.3.7.4',
        check_type: 'REGISTRY_SETTING',
        command_text: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System\\LegalNoticeText',
        expected_value: 'Authorized Only',
      },
    }),
  });
  assert.equal(addManual.status, 200);
  const bannerTc = addManual.body.testcases.find((t) => t.cis_mapping_id === '2.3.7.4');
  assert.ok(bannerTc, 'Manual item with technical fields persisted');

  // 3. Project + Master General Info + Host Master 16-col + Master.xlsx Import + Nessus Reconciliation
  const pCreate = await jsonReq(`${BASE_URL}/api/projects`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: `G6PRJ-${Date.now()}`,
      name: 'Gate6 Master Integration Project',
      customer_name: 'DeltaFin Corp',
    }),
  });
  assert.equal(pCreate.status, 201);
  const projectId = pCreate.body.project.id;

  // Save General Info
  const putInfo = await jsonReq(`${BASE_URL}/api/projects/${projectId}/master/info`, {
    method: 'PUT',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customer: 'Ngân hàng DeltaFin Việt Nam',
      system: 'Core Banking & Portal 2026',
      doc_name: 'Báo cáo Đánh giá ATTT Q4/2026',
      version: 'v1.2',
      staff: 'Nguyễn Văn An (NCS)',
      benchmark: 'CIS Server 2022 v2.0.0',
    }),
  });
  assert.equal(putInfo.status, 200);
  assert.equal(putInfo.body.info.version, 'v1.2');

  // Import Master.xlsx dynamically generated inside backend container using openpyxl (exact Master.xlsx schema)
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'va-g6-'));
  const masterInPath = path.join(tmpDir, 'Master.xlsx');
  const pyMakeMaster = [
    'import openpyxl',
    'wb = openpyxl.Workbook()',
    'ws1 = wb.active',
    'ws1.title = "2. Thông tin chung"',
    'ws1.append(["STT", "Hạng mục", "Giá trị"])',
    'ws1.append(["Tên khách hàng", "Ngân hàng DeltaFin Việt Nam"])',
    'ws1.append(["Hệ thống thông tin", "Core Banking & Portal 2026"])',
    'ws1.append(["Nhân sự thực hiện", "Nguyễn Văn An (NCS)"])',
    'ws2 = wb.create_sheet("3. Danh mục tài sản")',
    'ws2.append(["DANH MỤC TÀI SẢN"])',
    'ws2.append([])',
    'ws2.append([])',
    'ws2.append([])',
    'ws2.append(["STT","Tên máy chủ / Hostname","Địa chỉ IP","Loại thiết bị","Hệ điều hành & phiên bản","Vai trò / Ứng dụng chạy trên máy","Địa chỉ MAC","Môi trường","Mức độ quan trọng","Vật lý/Ảo hóa","Vùng mạng/VLAN","Owner","Loại đánh giá","Tiêu chuẩn đánh giá","Ghi chú","Asset_ID"])',
    'ws2.append([])',
    'ws2.append([1,"fixture-lnx-01","10.0.0.1","Linux Server","Ubuntu 22.04","Portal API","00:11:22:33:44:55","Production","Nghiêm trọng","VMware","DMZ","IT Ops","VA + Audit","CIS Ubuntu","In scope","APP-001"])',
    'ws2.append([2,"backup-uat-02","10.10.99.99","Backup","Ubuntu 22.04","Veeam Repo","00:50:56:AA:BB:02","UAT","Trung bình","VMware","LAN","Infra Team","VA","CIS Ubuntu","Offline test","BKP-002"])',
    'wb.save("/tmp/g6_master_in.xlsx")',
  ].join('\n');
  execFileSync('docker', ['exec', 'va_audit_backend', 'python3', '-c', pyMakeMaster]);
  execFileSync('docker', ['cp', 'va_audit_backend:/tmp/g6_master_in.xlsx', masterInPath]);
  const masterXlsxBuf = await fs.readFile(masterInPath);

  const mFd = new FormData();
  mFd.append(
    'master',
    new Blob([masterXlsxBuf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'Master.xlsx'
  );
  const mImp = await fetch(`${BASE_URL}/api/projects/${projectId}/master/import-xlsx`, {
    method: 'POST',
    headers: authHeader,
    body: mFd,
  });
  assert.equal(mImp.status, 200);
  const mImpBody = await mImp.json();
  assert.equal(mImpBody.imported_assets, 2, 'Imported 2 master assets from Master.xlsx');

  // Bulk add a 3rd master asset
  const bulkRes = await jsonReq(`${BASE_URL}/api/projects/${projectId}/master/assets/bulk`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rows: [{ hostname: 'db-dr-03', ip: '10.10.50.30', environment: 'DR', criticality: 'Cao' }],
    }),
  });
  assert.equal(bulkRes.status, 201);

  // Import Nessus fixtures (fixture_small.nessus has 10.10.20.5 + fixture_cis.nessus has win2022 host -> Unmatched)
  const smallNessus = await fs.readFile(path.resolve(__dirname, 'fixtures', 'fixture_small.nessus'));
  const nFd1 = new FormData();
  nFd1.append('nessus', new Blob([smallNessus], { type: 'application/xml' }), 'fixture_small.nessus');
  const nImp1 = await fetch(`${BASE_URL}/api/projects/${projectId}/import-nessus`, {
    method: 'POST',
    headers: authHeader,
    body: nFd1,
  });
  assert.equal(nImp1.status, 200);

  const cisNessus = await fs.readFile(path.resolve(__dirname, 'fixtures', 'fixture_cis.nessus'));
  const nFd2 = new FormData();
  nFd2.append('nessus', new Blob([cisNessus], { type: 'application/xml' }), 'fixture_cis.nessus');
  const nImp2 = await fetch(`${BASE_URL}/api/projects/${projectId}/import-nessus`, {
    method: 'POST',
    headers: authHeader,
    body: nFd2,
  });
  assert.equal(nImp2.status, 200);

  // Check Reconciliation (Matched, Missing, Unmatched)
  const recRes = await jsonReq(`${BASE_URL}/api/projects/${projectId}/master/reconcile`, { headers: authHeader });
  assert.equal(recRes.status, 200);
  assert.ok(recRes.body.summary.matched_count >= 1, 'Matched host found (10.10.20.5 -> APP-001)');
  assert.ok(recRes.body.summary.missing_count >= 1, 'Missing host detected (backup-uat-02)');
  assert.ok(recRes.body.summary.unmatched_count >= 1, 'Unmatched scanned host detected');
  assert.ok(recRes.body.stats_by_environment.Production, 'VA stats grouped by Environment');
  assert.ok(recRes.body.matched[0].va_stats.total > 0, 'VA stats computed per Asset_ID');

  // 1-click Add Unmatched to Master
  const addUnm = await jsonReq(`${BASE_URL}/api/projects/${projectId}/master/add-unmatched`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ all: true }),
  });
  assert.equal(addUnm.status, 200);
  assert.ok(addUnm.body.added >= 1, 'Added unmatched hosts to Master');
  assert.equal(addUnm.body.reconciliation.summary.unmatched_count, 0, 'All unmatched reconciled');

  // 4. Verify 6-Sheet XLSX Export
  const xlsxExp = await fetch(`${BASE_URL}/api/projects/${projectId}/reports/export-xlsx`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ columns: [] }),
  });
  assert.equal(xlsxExp.status, 200);
  const xlsxOutBuf = Buffer.from(await xlsxExp.arrayBuffer());
  const outXlsxPath = path.join(tmpDir, 'out.xlsx');
  await fs.writeFile(outXlsxPath, xlsxOutBuf);
  execFileSync('docker', ['cp', outXlsxPath, 'va_audit_backend:/tmp/g6_out.xlsx']);
  const inspectOut = execFileSync(
    'docker',
    [
      'exec',
      'va_audit_backend',
      'python3',
      '-c',
      'import json, openpyxl; wb=openpyxl.load_workbook("/tmp/g6_out.xlsx"); print(json.dumps({"sheets": wb.sheetnames, "asset_rows": wb["Danh mục tài sản"].max_row}, ensure_ascii=False))',
    ],
    { encoding: 'utf8' }
  );
  const xlsxMeta = JSON.parse(inspectOut);
  const sheetNames = xlsxMeta.sheets;
  for (const expectedSheet of [
    'Thông tin chung',
    'Danh mục tài sản',
    'VA',
    'VA_Grouped',
    'Audit',
    'Audit_Failed_Detail',
  ]) {
    assert.ok(sheetNames.includes(expectedSheet), `6-Sheet XLSX includes "${expectedSheet}"`);
  }
  assert.ok(xlsxMeta.asset_rows >= 4, 'Danh mục tài sản sheet populated');

  // 5. Verify SAMPLE.docx includes Master General Info & Asset_ID
  const docxExp = await fetch(`${BASE_URL}/api/projects/${projectId}/reports/export-docx`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ columns: [] }),
  });
  assert.equal(docxExp.status, 200);
  const docxBuf = Buffer.from(await docxExp.arrayBuffer());
  const tmpDocx = path.join(tmpDir, 'out.zip');
  const extDir = path.join(tmpDir, 'ext');
  await fs.writeFile(tmpDocx, docxBuf);
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `Expand-Archive -Path '${tmpDocx}' -DestinationPath '${extDir}' -Force`,
  ]);
  const docXml = await fs.readFile(path.join(extDir, 'word', 'document.xml'), 'utf8');
  assert.ok(docXml.includes('Ngân hàng DeltaFin Việt Nam'), 'DOCX reflects Master customer info');
  assert.ok(docXml.includes('APP-001'), 'DOCX Scope/Summary reflects Master Asset_ID');
  await fs.rm(tmpDir, { recursive: true, force: true });

  console.log('GATE 6 PASSED 100%!');
}

run().catch((err) => {
  console.error('GATE 6 FAILED:', err);
  process.exit(1);
});
