import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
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
  console.log('=== GATE 3: 2-Way Mask/Unmask, Leak Check, Settings & Masked AI 1-Click ===');

  const login = await jsonReq(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Admin@123456' }),
  });
  assert.equal(login.status, 200);
  const token = login.body.token;
  const authHeader = { Authorization: `Bearer ${token}` };

  // Create Project for Gate 3
  const projCreate = await jsonReq(`${BASE_URL}/api/projects`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: `PRJ3-${Date.now()}`,
      name: 'Mask & AI Gate 3',
      customer_name: 'NganHangABC Corp',
      visibility: 'TEAM',
    }),
  });
  const projectId = projCreate.body.project.id;

  // Import fixture_cis.nessus so host seeds exist
  const bufCis = await fs.readFile(path.join(__dirname, 'fixtures', 'fixture_cis.nessus'));
  const fd = new FormData();
  fd.append('nessus', new Blob([bufCis]), 'fixture_cis.nessus');
  await fetch(`${BASE_URL}/api/projects/${projectId}/import-nessus`, {
    method: 'POST',
    headers: authHeader,
    body: fd,
  });

  // Add custom keyword
  await jsonReq(`${BASE_URL}/api/projects/${projectId}/mask/keywords`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ keywords: ['NganHangABC', 'SecretCoreDB'] }),
  });

  // 1. Test Mask + Leak Check + Unmask on rich payload & sample_evidence_raw.txt
  const evText = await fs.readFile(path.join(__dirname, 'fixtures', 'sample_evidence_raw.txt'), 'utf8');
  const sensitiveSample = {
    text: `Host fixture-cis-win-01 (192.0.2.11) for NganHangABC running OpenSSL 3.0.13 and Windows Build 10.0.19045.1 affected by CVE-2024-38063 and KB5041580 on CIS 1.1.1. Admin: secops@corp.internal, Share: \\\\dc01.corp.internal\\audit, MAC: 00:50:56:AA:BB:01.`,
    evidence: evText,
  };

  const maskRes = await jsonReq(`${BASE_URL}/api/projects/${projectId}/mask/run`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: sensitiveSample }),
  });
  assert.equal(maskRes.status, 200);
  assert.equal(maskRes.body.leak_check.passed, true, `Leak check failed: ${JSON.stringify(maskRes.body.leak_check)}`);

  const maskedStr = maskRes.body.masked.text;
  assert.ok(!maskedStr.includes('192.0.2.11'), 'IP masked');
  assert.ok(!maskedStr.includes('secops@corp.internal'), 'Email masked');
  assert.ok(!maskedStr.includes('NganHangABC'), 'Keyword masked');
  assert.ok(!maskedStr.includes('00:50:56:AA:BB:01'), 'MAC masked');
  assert.ok(maskedStr.includes('CVE-2024-38063'), 'CVE preserved verbatim');
  assert.ok(maskedStr.includes('KB5041580'), 'KB preserved verbatim');
  assert.ok(maskedStr.includes('OpenSSL 3.0.13'), 'Software version preserved');
  assert.ok(maskedStr.includes('10.0.19045.1'), 'Build version preserved');
  assert.ok(maskedStr.includes('1.1.1'), 'CIS ID preserved');

  // Unmask must restore 100% original text
  const unmaskRes = await jsonReq(`${BASE_URL}/api/projects/${projectId}/mask/unmask`, {
    method: 'POST',
    headers: { ...authHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: maskRes.body.masked }),
  });
  assert.equal(unmaskRes.status, 200);
  assert.equal(unmaskRes.body.unmasked.text, sensitiveSample.text, 'Unmask restores 100% exact original text');
  assert.equal(unmaskRes.body.unmasked.evidence, sensitiveSample.evidence, 'Unmask restores evidence_raw.txt 100%');

  // 2. Test AI 1-Click Pipeline against an ephemeral local HTTP test server (test harness only)
  const capturedRequests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const parsed = JSON.parse(body);
      capturedRequests.push(parsed);
      const userMsg = parsed.messages.find((m) => m.role === 'user')?.content || '';
      const parsedStats = JSON.parse(userMsg);
      const maskedCustomer = parsedStats.project?.customer_name || '[KW_001]';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: `Báo cáo đánh giá cho khách hàng ${maskedCustomer}: Tỉ lệ đạt ${parsedStats.audit_summary?.pass_rate_percent}%.`,
              },
            },
          ],
        })
      );
    });
  });

  await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
  const { port } = server.address();

  try {
    // Configure shared AI to point to local test endpoint via host.docker.internal
    const cfgRes = await jsonReq(`${BASE_URL}/api/settings`, {
      method: 'PATCH',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: 'ai_shared_config',
        value: {
          provider: 'custom',
          endpoint_url: `http://host.docker.internal:${port}/v1/chat/completions`,
          model_name: 'test-model',
          api_key: 'sk-test-1234567890',
        },
      }),
    });
    assert.equal(cfgRes.status, 200);
    assert.ok(!cfgRes.body.settings.ai_shared_config.encrypted_api_key, 'API key never returned in plaintext');

    const aiRes = await jsonReq(`${BASE_URL}/api/projects/${projectId}/ai/exec-summary`, {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sync: true }),
    });
    assert.equal(aiRes.status, 200, `AI Exec Summary failed: ${JSON.stringify(aiRes.body)}`);
    assert.equal(capturedRequests.length, 1, 'AI endpoint received 1 request');

    const sentUserContent = capturedRequests[0].messages.find((m) => m.role === 'user').content;
    assert.ok(!sentUserContent.includes('NganHangABC'), 'Outbound AI payload has customer masked');
    assert.ok(!sentUserContent.includes('192.0.2.11'), 'Outbound AI payload has no raw IP');
    assert.ok(!sentUserContent.includes('[EVIDENCE:'), 'Exec Summary strictly excludes raw evidence');
    assert.ok(!sentUserContent.includes('<NessusClientData_v2'), 'Exec Summary strictly excludes raw .nessus');

    // Stored summary in DB must be unmasked accurately!
    assert.ok(aiRes.body.summary.includes('NganHangABC'), 'AI response unmasked back to real customer name');
  } finally {
    server.close();
  }

  console.log('GATE 3 PASSED 100%!');
}

run().catch((err) => {
  console.error('GATE 3 FAILED:', err);
  process.exit(1);
});
