import fs from 'node:fs/promises';
import path from 'node:path';
import unzipper from 'unzipper';
import { query, withTransaction, createHttpError } from '../models/db.js';
import { parseNessusXml, classifyOsFamily, detectVirtPlatform, buildUpdatedNessusXml } from '../parsers/nessusParser.js';
import { regroupProjectVaFindings } from './vaGroupingService.js';
import { sha256 } from '../utils/crypto.js';

const STORAGE_ROOT = process.env.STORAGE_ROOT || '/app/storage';

export async function listProjects(user) {
  const res = await query(
    `SELECT p.*,
            (SELECT COUNT(*)::int FROM project_hosts h WHERE h.project_id = p.id) AS host_count,
            (SELECT COUNT(*)::int FROM project_va_findings v WHERE v.project_id = p.id) AS va_count,
            (SELECT COUNT(*)::int FROM project_va_groups g WHERE g.project_id = p.id) AS va_group_count
     FROM projects p
     WHERE $1 = 'ADMIN'
        OR p.visibility = 'TEAM'
        OR p.created_by = $2
        OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = $2)
     ORDER BY p.id DESC`,
    [user.role, user.id]
  );
  return res.rows;
}

export async function createProject({ code, name, customer_name, visibility = 'TEAM', member_ids = [] }, userId) {
  if (!code || !name || !customer_name) {
    throw createHttpError(400, 'code, name, customer_name are required', 'BAD_REQUEST');
  }
  const existing = await query('SELECT id FROM projects WHERE code = $1', [code.trim()]);
  if (existing.rows.length > 0) {
    throw createHttpError(409, 'Project code already exists', 'CONFLICT');
  }

  return withTransaction(async (client) => {
    const pRes = await client.query(
      `INSERT INTO projects (code, name, customer_name, visibility, created_by, updated_by, version)
       VALUES ($1,$2,$3,$4,$5,$5,1) RETURNING *`,
      [code.trim(), name.trim(), customer_name.trim(), visibility, userId]
    );
    const project = pRes.rows[0];

    const members = Array.from(new Set([userId, ...(Array.isArray(member_ids) ? member_ids : [])]));
    for (const mId of members) {
      await client.query(
        `INSERT INTO project_members (project_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [project.id, mId]
      );
    }

    await fs.mkdir(path.join(STORAGE_ROOT, 'projects', String(project.id), 'raw'), { recursive: true });
    await fs.mkdir(path.join(STORAGE_ROOT, 'projects', String(project.id), 'masked'), { recursive: true });
    return project;
  });
}

export async function getProjectOverview(projectId) {
  const [pRes, hostsRes, runsRes, vaGroupsRes, auditStatsRes] = await Promise.all([
    query('SELECT * FROM projects WHERE id = $1', [projectId]),
    query('SELECT * FROM project_hosts WHERE project_id = $1 ORDER BY id', [projectId]),
    query(
      `SELECT r.*, h.hostname, h.ip FROM project_audit_runs r
       JOIN project_hosts h ON h.id = r.host_id
       WHERE r.project_id = $1 ORDER BY r.executed_at DESC`,
      [projectId]
    ),
    query('SELECT * FROM project_va_groups WHERE project_id = $1 ORDER BY max_severity DESC, max_cvss DESC', [
      projectId,
    ]),
    query(
      `SELECT ar.status, COUNT(*)::int AS cnt, MAX(ar.updated_at) AS last_updated
       FROM project_audit_results ar
       JOIN project_audit_runs r ON r.id = ar.run_id
       WHERE r.project_id = $1
       GROUP BY ar.status`,
      [projectId]
    ),
  ]);

  const project = pRes.rows[0];
  const counts = {
    PASSED: 0,
    FAILED: 0,
    CAUTION: 0,
    WARNING: 0,
    ERROR: 0,
    'N/A': 0,
    UNASSESSED: 0,
  };
  let lastAuditUpdate = null;
  for (const row of auditStatsRes.rows) {
    counts[row.status] = row.cnt;
    if (row.last_updated && (!lastAuditUpdate || new Date(row.last_updated) > new Date(lastAuditUpdate))) {
      lastAuditUpdate = row.last_updated;
    }
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const denom = total - counts['N/A'];
  const passRate = denom > 0 ? Number(((counts.PASSED / denom) * 100).toFixed(2)) : 0;

  const summaryStale = Boolean(
    project.executive_summary_vi &&
      project.summary_synced_at &&
      lastAuditUpdate &&
      new Date(lastAuditUpdate) > new Date(project.summary_synced_at)
  );

  return {
    project,
    hosts: hostsRes.rows,
    audit_runs: runsRes.rows,
    va_groups: vaGroupsRes.rows,
    audit_summary: {
      counts,
      total,
      denominator: denom,
      pass_rate: passRate,
      summary_stale: summaryStale,
    },
  };
}

export async function importNessusToProject(projectId, file, { checklist_type = 'TEMPLATE', checklist_id = null } = {}, userId) {
  if (!file) {
    throw createHttpError(400, '.nessus file is required', 'BAD_REQUEST');
  }
  const rawXml = file.buffer.toString('utf8');
  const parsed = parseNessusXml(rawXml);

  const rawDir = path.join(STORAGE_ROOT, 'projects', String(projectId), 'raw');
  await fs.mkdir(rawDir, { recursive: true });
  const savedName = `${Date.now()}_${file.originalname}`;
  const relFilePath = path.posix.join('projects', String(projectId), 'raw', savedName);
  await fs.writeFile(path.join(STORAGE_ROOT, relFilePath), rawXml, 'utf8');
  const fileSha = sha256(rawXml);

  // Load checklist testcases if provided to link testcase_id and support custom mapped_template_stts
  let checklistTestcases = [];
  if (checklist_id) {
    const table = checklist_type === 'CUSTOM' ? 'custom_testcases' : 'template_testcases';
    const col = checklist_type === 'CUSTOM' ? 'custom_checklist_id' : 'template_id';
    const tcRes = await query(`SELECT * FROM ${table} WHERE ${col} = $1 ORDER BY sort_order`, [checklist_id]);
    checklistTestcases = tcRes.rows;
  }

  await withTransaction(async (client) => {
    const hostIdByIp = new Map();

    for (const h of parsed.hosts) {
      const existingHost = await client.query(
        `SELECT * FROM project_hosts WHERE project_id = $1 AND (ip = $2 OR hostname = $3) LIMIT 1`,
        [projectId, h.ip, h.hostname]
      );
      if (existingHost.rows.length > 0) {
        const eh = existingHost.rows[0];
        await client.query(
          `UPDATE project_hosts
           SET mac = COALESCE(NULLIF($1,''), mac),
               os_raw = COALESCE(NULLIF($2,''), os_raw),
               os_family = COALESCE(NULLIF($3,''), os_family),
               virt_platform = COALESCE(NULLIF($4,''), virt_platform),
               is_credentialed = $5,
               last_scanned_at = NOW()
           WHERE id = $6`,
          [h.mac, h.os_raw, h.os_family, h.virt_platform, h.is_credentialed, eh.id]
        );
        hostIdByIp.set(h.ip, eh.id);
      } else {
        const hIns = await client.query(
          `INSERT INTO project_hosts
           (project_id, hostname, ip, mac, os_raw, os_family, virt_platform, is_credentialed, source_type)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'NESSUS') RETURNING id`,
          [projectId, h.hostname, h.ip, h.mac, h.os_raw, h.os_family, h.virt_platform, h.is_credentialed]
        );
        hostIdByIp.set(h.ip, hIns.rows[0].id);
      }
    }

    // Store VA findings (dedup by host_id + plugin_id)
    for (const f of parsed.va_findings) {
      const hostId = hostIdByIp.get(f.host_ip);
      if (!hostId) continue;
      const dup = await client.query(
        `SELECT id FROM project_va_findings WHERE project_id = $1 AND host_id = $2 AND plugin_id = $3 LIMIT 1`,
        [projectId, hostId, f.plugin_id]
      );
      if (dup.rows.length === 0) {
        await client.query(
          `INSERT INTO project_va_findings
           (project_id, host_id, plugin_id, plugin_name, port, protocol, svc_name, severity, cvss3_base,
            risk_level, cves, cpes, is_kev, has_exploit, is_eol, raw_description, raw_solution, plugin_output, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14,$15,$16,$17,$18,$19)`,
          [
            projectId,
            hostId,
            f.plugin_id,
            f.plugin_name,
            f.port,
            f.protocol,
            f.svc_name,
            f.severity,
            f.cvss3_base,
            f.risk_level,
            JSON.stringify(f.cves || []),
            JSON.stringify(f.cpes || []),
            f.is_kev,
            f.has_exploit,
            f.is_eol,
            f.raw_description,
            f.raw_solution,
            f.plugin_output,
            userId,
          ]
        );
      }
    }

    // Store Compliance Audit runs & results per host (preserving manual overrides on re-import!)
    const compByHost = new Map();
    for (const ci of parsed.compliance_items) {
      if (!compByHost.has(ci.host_ip)) compByHost.set(ci.host_ip, []);
      compByHost.get(ci.host_ip).push(ci);
    }

    for (const [hostIp, items] of compByHost.entries()) {
      const hostId = hostIdByIp.get(hostIp);
      if (!hostId) continue;

      const existingRun = await client.query(
        `SELECT id FROM project_audit_runs WHERE project_id = $1 AND host_id = $2 ORDER BY id DESC LIMIT 1`,
        [projectId, hostId]
      );
      let runId;
      if (existingRun.rows.length > 0) {
        runId = existingRun.rows[0].id;
        await client.query(
          `UPDATE project_audit_runs SET source_file_path = $1, result_sha256 = $2, executed_at = NOW() WHERE id = $3`,
          [relFilePath, fileSha, runId]
        );
      } else {
        const rIns = await client.query(
          `INSERT INTO project_audit_runs
           (project_id, host_id, checklist_type, checklist_id, source_file_path, result_sha256)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [projectId, hostId, checklist_type, checklist_id || null, relFilePath, fileSha]
        );
        runId = rIns.rows[0].id;
      }

      // If custom checklist with mapped_template_stts, aggregate matching compliance items
      if (checklist_type === 'CUSTOM' && checklistTestcases.length > 0) {
        const byStt = new Map(items.filter((i) => i.stt).map((i) => [i.stt, i]));
        for (const ctc of checklistTestcases) {
          const stts = Array.isArray(ctc.mapped_template_stts) ? ctc.mapped_template_stts : [ctc.stt];
          const matched = stts.map((s) => byStt.get(s)).filter(Boolean);
          if (matched.length === 0) continue;
          const statuses = matched.map((m) => m.status);
          let aggStatus = 'PASSED';
          for (const s of ['ERROR', 'FAILED', 'WARNING', 'CAUTION', 'UNASSESSED']) {
            if (statuses.includes(s)) {
              aggStatus = s;
              break;
            }
          }
          const actualVal = matched.map((m) => `${m.stt}:${m.actual_value || m.status}`).join('; ');
          await upsertAuditResultRow(client, runId, {
            testcase_id: ctc.id,
            stt: ctc.stt,
            title: ctc.title,
            auto_status: aggStatus,
            actual_value: actualVal,
            evidence_ref: '',
            userId,
          });
        }
      } else {
        for (const ci of items) {
          const matchedTc = checklistTestcases.find((t) => t.stt === ci.stt);
          await upsertAuditResultRow(client, runId, {
            testcase_id: matchedTc?.id || null,
            stt: ci.stt,
            title: ci.title,
            auto_status: ci.status,
            actual_value: ci.actual_value,
            evidence_ref: '',
            userId,
          });
        }
      }
    }
  });

  // Automatically regroup VA findings with Zero-Miss Check
  const vaResult = await regroupProjectVaFindings(projectId, userId);

  return {
    imported_hosts: parsed.hosts.length,
    imported_compliance: parsed.compliance_items.length,
    imported_va: parsed.va_findings.length,
    non_credentialed_hosts: parsed.hosts.filter((h) => !h.is_credentialed).map((h) => h.ip),
    va_grouping: vaResult,
    source_file_path: relFilePath,
    result_sha256: fileSha,
  };
}

async function upsertAuditResultRow(client, runId, { testcase_id, stt, title, auto_status, actual_value, evidence_ref, userId }) {
  const existing = await client.query(
    `SELECT * FROM project_audit_results
     WHERE run_id = $1 AND ((stt IS NOT NULL AND stt = $2) OR title = $3) LIMIT 1`,
    [runId, stt || null, title]
  );
  if (existing.rows.length > 0) {
    const cur = existing.rows[0];
    // Never overwrite manually locked status (`is_manual_override = true`)!
    const nextStatus = cur.is_manual_override ? cur.status : auto_status;
    await client.query(
      `UPDATE project_audit_results
       SET auto_status = $1, status = $2, actual_value = COALESCE(NULLIF($3,''), actual_value),
           evidence_ref = COALESCE(NULLIF($4,''), evidence_ref),
           updated_by = $5, updated_at = NOW(), version = version + 1
       WHERE id = $6`,
      [auto_status, nextStatus, actual_value, evidence_ref, userId, cur.id]
    );
  } else {
    await client.query(
      `INSERT INTO project_audit_results
       (run_id, testcase_id, stt, title, auto_status, status, actual_value, evidence_ref, is_manual_override, updated_by, version)
       VALUES ($1,$2,$3,$4,$5,$5,$6,$7,FALSE,$8,1)`,
      [runId, testcase_id, stt || '', title, auto_status, actual_value || '', evidence_ref || '', userId]
    );
  }
}

export async function importMasterScriptResults(projectId, { resultFile, evidenceFile, zipFile, checklist_type = 'TEMPLATE', checklist_id = null }, userId) {
  let rFile = resultFile;
  let eFile = evidenceFile;
  if (zipFile && (!rFile || !eFile)) {
    const dir = await unzipper.Open.buffer(zipFile.buffer);
    const jsonEntry = dir.files.find((f) => f.path.toLowerCase().endsWith('result.json'));
    const txtEntry = dir.files.find((f) => f.path.toLowerCase().endsWith('evidence_raw.txt'));
    if (jsonEntry) rFile = { buffer: await jsonEntry.buffer(), originalname: path.basename(jsonEntry.path) };
    if (txtEntry) eFile = { buffer: await txtEntry.buffer(), originalname: path.basename(txtEntry.path) };
  }
  if (!rFile || !eFile) {
    throw createHttpError(400, 'Both result.json and evidence_raw.txt (or a .zip containing them) are required', 'BAD_REQUEST');
  }

  const resultText = rFile.buffer.toString('utf8');
  const evidenceText = eFile.buffer.toString('utf8');
  let parsedResult;
  try {
    parsedResult = JSON.parse(resultText);
  } catch {
    throw createHttpError(400, 'Invalid result.json format', 'BAD_REQUEST');
  }

  const actualEvidenceSha = sha256(evidenceText);
  const actualResultSha = sha256(resultText);
  const expectedSha = String(parsedResult.evidence_sha256 || '').toLowerCase();
  if (expectedSha && expectedSha !== actualEvidenceSha) {
    throw createHttpError(
      400,
      `SHA-256 mismatch on evidence_raw.txt (expected ${expectedSha}, got ${actualEvidenceSha})`,
      'INTEGRITY_ERROR'
    );
  }

  const rawDir = path.join(STORAGE_ROOT, 'projects', String(projectId), 'raw');
  await fs.mkdir(rawDir, { recursive: true });
  const ts = Date.now();
  const resRelPath = path.posix.join('projects', String(projectId), 'raw', `${ts}_result.json`);
  const evRelPath = path.posix.join('projects', String(projectId), 'raw', `${ts}_evidence_raw.txt`);
  await fs.writeFile(path.join(STORAGE_ROOT, resRelPath), resultText, 'utf8');
  await fs.writeFile(path.join(STORAGE_ROOT, evRelPath), evidenceText, 'utf8');

  const h = parsedResult.host || {};
  const hostname = h.hostname || h.ip || 'unknown-host';
  const ip = h.ip || hostname;
  const mac = h.mac || '';
  const osRaw = h.os_raw || '';

  let checklistTestcases = [];
  if (checklist_id) {
    const table = checklist_type === 'CUSTOM' ? 'custom_testcases' : 'template_testcases';
    const col = checklist_type === 'CUSTOM' ? 'custom_checklist_id' : 'template_id';
    const tcRes = await query(`SELECT * FROM ${table} WHERE ${col} = $1 ORDER BY sort_order`, [checklist_id]);
    checklistTestcases = tcRes.rows;
  }

  const imported = await withTransaction(async (client) => {
    const existingHost = await client.query(
      `SELECT id FROM project_hosts WHERE project_id = $1 AND (ip = $2 OR hostname = $3) LIMIT 1`,
      [projectId, ip, hostname]
    );
    let hostId;
    if (existingHost.rows.length > 0) {
      hostId = existingHost.rows[0].id;
    } else {
      const hIns = await client.query(
        `INSERT INTO project_hosts
         (project_id, hostname, ip, mac, os_raw, os_family, virt_platform, is_credentialed, source_type)
         VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,'MASTER_SCRIPT') RETURNING id`,
        [projectId, hostname, ip, mac, osRaw, classifyOsFamily(osRaw), detectVirtPlatform(mac)]
      );
      hostId = hIns.rows[0].id;
    }

    const runIns = await client.query(
      `INSERT INTO project_audit_runs
       (project_id, host_id, checklist_type, checklist_id, source_file_path, evidence_txt_path, result_sha256, evidence_sha256)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [projectId, hostId, checklist_type, checklist_id, resRelPath, evRelPath, actualResultSha, actualEvidenceSha]
    );
    const runId = runIns.rows[0].id;

    let count = 0;
    for (const item of parsedResult.results || []) {
      const matchedTc = checklistTestcases.find((t) => t.stt === item.stt);
      await upsertAuditResultRow(client, runId, {
        testcase_id: matchedTc?.id || null,
        stt: item.stt,
        title: matchedTc?.title || item.title || item.stt,
        auto_status: item.status || 'UNASSESSED',
        actual_value: item.actual_value || item.raw_output || '',
        evidence_ref: item.evidence_ref || '',
        userId,
      });
      count++;
    }

    return { run_id: runId, host_id: hostId, imported_results: count };
  });

  return {
    ...imported,
    sha256_verified: true,
    evidence_sha256: actualEvidenceSha,
    result_sha256: actualResultSha,
  };
}

export async function exportUpdatedNessus(projectId) {
  const runsRes = await query(
    `SELECT r.source_file_path, r.id AS run_id, h.ip
     FROM project_audit_runs r
     JOIN project_hosts h ON h.id = r.host_id
     WHERE r.project_id = $1 AND r.source_file_path LIKE '%.nessus'
     ORDER BY r.id DESC LIMIT 1`,
    [projectId]
  );
  if (runsRes.rows.length === 0) {
    throw createHttpError(404, 'No source .nessus file found for this project', 'NOT_FOUND');
  }
  const srcRel = runsRes.rows[0].source_file_path;
  const rawXml = await fs.readFile(path.join(STORAGE_ROOT, srcRel), 'utf8');

  const resultsRes = await query(
    `SELECT ar.*, h.ip AS host_ip
     FROM project_audit_results ar
     JOIN project_audit_runs r ON r.id = ar.run_id
     JOIN project_hosts h ON h.id = r.host_id
     WHERE r.project_id = $1`,
    [projectId]
  );

  const updatedXml = buildUpdatedNessusXml(rawXml, resultsRes.rows);
  const outName = `updated_${Date.now()}.nessus`;
  const outRel = path.posix.join('projects', String(projectId), 'raw', outName);
  await fs.writeFile(path.join(STORAGE_ROOT, outRel), updatedXml, 'utf8');

  await query(
    `INSERT INTO project_reports (project_id, report_type, file_path) VALUES ($1, 'NESSUS_UPDATED', $2)`,
    [projectId, outRel]
  );
  return { file_name: outName, xml: updatedXml };
}
