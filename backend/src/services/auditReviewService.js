import fs from 'node:fs/promises';
import path from 'node:path';
import { query, withTransaction, createHttpError } from '../models/db.js';

const STORAGE_ROOT = process.env.STORAGE_ROOT || '/app/storage';
const VALID_STATUSES = ['PASSED', 'FAILED', 'CAUTION', 'WARNING', 'ERROR', 'N/A', 'UNASSESSED'];

export async function listProjectAuditResults(projectId, { status = '', filter_review = '', host_id = '', search = '' } = {}) {
  const params = [projectId];
  let where = 'WHERE r.project_id = $1';

  if (status) {
    params.push(status);
    where += ` AND ar.status = $${params.length}`;
  }
  if (filter_review === 'true') {
    where += ` AND ar.status IN ('WARNING', 'ERROR', 'CAUTION', 'UNASSESSED')`;
  }
  if (host_id) {
    params.push(Number(host_id));
    where += ` AND r.host_id = $${params.length}`;
  }
  if (search && search.trim()) {
    params.push(`%${search.trim()}%`);
    where += ` AND (ar.stt ILIKE $${params.length} OR ar.title ILIKE $${params.length} OR COALESCE(ar.note,'') ILIKE $${params.length})`;
  }

  const res = await query(
    `SELECT ar.*, r.host_id, r.evidence_txt_path, h.hostname, h.ip, u.username AS updated_by_name
     FROM project_audit_results ar
     JOIN project_audit_runs r ON r.id = ar.run_id
     JOIN project_hosts h ON h.id = r.host_id
     LEFT JOIN users u ON u.id = ar.updated_by
     ${where}
     ORDER BY h.id, ar.id`,
    params
  );

  // Compute live pass rate across the entire project (consistent denominator formula)
  const allStats = await query(
    `SELECT ar.status, COUNT(*)::int AS cnt
     FROM project_audit_results ar
     JOIN project_audit_runs r ON r.id = ar.run_id
     WHERE r.project_id = $1
     GROUP BY ar.status`,
    [projectId]
  );
  const counts = {
    PASSED: 0,
    FAILED: 0,
    CAUTION: 0,
    WARNING: 0,
    ERROR: 0,
    'N/A': 0,
    UNASSESSED: 0,
  };
  for (const row of allStats.rows) {
    counts[row.status] = row.cnt;
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const denom = total - counts['N/A'];
  const passRate = denom > 0 ? Number(((counts.PASSED / denom) * 100).toFixed(2)) : 0;

  return {
    results: res.rows,
    summary: { counts, total, denominator: denom, pass_rate: passRate },
  };
}

export async function updateAuditResult(projectId, resultId, payload, userId) {
  const existing = await query(
    `SELECT ar.* FROM project_audit_results ar
     JOIN project_audit_runs r ON r.id = ar.run_id
     WHERE ar.id = $1 AND r.project_id = $2`,
    [resultId, projectId]
  );
  if (existing.rows.length === 0) {
    throw createHttpError(404, 'Audit result not found', 'NOT_FOUND');
  }
  const cur = existing.rows[0];
  if (payload.version !== undefined && Number(payload.version) !== cur.version) {
    throw createHttpError(
      409,
      'Optimistic lock conflict: audit result was modified by another user',
      'VERSION_CONFLICT',
      { current_version: cur.version }
    );
  }
  if (payload.status && !VALID_STATUSES.includes(payload.status)) {
    throw createHttpError(400, `Invalid status: ${payload.status}`, 'BAD_REQUEST');
  }

  const nextStatus = payload.status ?? cur.status;
  const isOverride = payload.status !== undefined ? true : cur.is_manual_override;

  const upd = await query(
    `UPDATE project_audit_results
     SET status = $1, actual_summary_vi = $2, note = $3, is_manual_override = $4,
         updated_by = $5, updated_at = NOW(), version = version + 1
     WHERE id = $6 RETURNING *`,
    [
      nextStatus,
      payload.actual_summary_vi ?? cur.actual_summary_vi,
      payload.note ?? cur.note,
      isOverride,
      userId,
      resultId,
    ]
  );
  return upd.rows[0];
}

export async function bulkUpdateAuditResults(projectId, { result_ids, status, note }, userId) {
  if (!Array.isArray(result_ids) || result_ids.length === 0) {
    throw createHttpError(400, 'result_ids array required', 'BAD_REQUEST');
  }
  if (!VALID_STATUSES.includes(status)) {
    throw createHttpError(400, `Invalid status: ${status}`, 'BAD_REQUEST');
  }

  return withTransaction(async (client) => {
    const upd = await client.query(
      `UPDATE project_audit_results ar
       SET status = $1,
           note = COALESCE(NULLIF($2,''), ar.note),
           is_manual_override = TRUE,
           updated_by = $3,
           updated_at = NOW(),
           version = ar.version + 1
       FROM project_audit_runs r
       WHERE ar.run_id = r.id AND r.project_id = $4 AND ar.id = ANY($5::int[])
       RETURNING ar.id`,
      [status, note || '', userId, projectId, result_ids]
    );
    return { updated_count: upd.rowCount };
  });
}

export async function getRawEvidenceSlice(projectId, resultId) {
  const res = await query(
    `SELECT ar.evidence_ref, ar.stt, ar.actual_value, r.evidence_txt_path
     FROM project_audit_results ar
     JOIN project_audit_runs r ON r.id = ar.run_id
     WHERE ar.id = $1 AND r.project_id = $2`,
    [resultId, projectId]
  );
  if (res.rows.length === 0) {
    throw createHttpError(404, 'Audit result not found', 'NOT_FOUND');
  }
  const row = res.rows[0];
  if (!row.evidence_txt_path) {
    return { evidence_ref: row.evidence_ref, content: row.actual_value || '(No evidence_raw.txt attached)' };
  }

  const absPath = path.join(STORAGE_ROOT, row.evidence_txt_path);
  let fullText = '';
  try {
    fullText = await fs.readFile(absPath, 'utf8');
  } catch {
    return { evidence_ref: row.evidence_ref, content: '(Evidence file not found on disk)' };
  }

  if (row.evidence_ref) {
    const startTag = `[EVIDENCE:${row.evidence_ref}]`;
    const endTag = `[/EVIDENCE:${row.evidence_ref}]`;
    const sIdx = fullText.indexOf(startTag);
    const eIdx = fullText.indexOf(endTag);
    if (sIdx !== -1) {
      const slice = eIdx !== -1 ? fullText.slice(sIdx, eIdx + endTag.length) : fullText.slice(sIdx, sIdx + 8192);
      return { evidence_ref: row.evidence_ref, content: slice };
    }
  }
  return { evidence_ref: row.evidence_ref, content: fullText.slice(0, 8192) };
}

export async function updateVaGroup(projectId, groupId, payload, userId) {
  const existing = await query(
    'SELECT * FROM project_va_groups WHERE id = $1 AND project_id = $2',
    [groupId, projectId]
  );
  if (existing.rows.length === 0) {
    throw createHttpError(404, 'VA group not found', 'NOT_FOUND');
  }
  const cur = existing.rows[0];
  if (payload.version !== undefined && Number(payload.version) !== cur.version) {
    throw createHttpError(409, 'Optimistic lock conflict on VA group', 'VERSION_CONFLICT', {
      current_version: cur.version,
    });
  }

  const upd = await query(
    `UPDATE project_va_groups
     SET product = $1, action_type = $2, title_vi = $3, description_vi = $4,
         impact_vi = $5, solution_vi = $6, is_verified = $7,
         updated_by = $8, updated_at = NOW(), version = version + 1
     WHERE id = $9 RETURNING *`,
    [
      payload.product ?? cur.product,
      payload.action_type ?? cur.action_type,
      payload.title_vi ?? cur.title_vi,
      payload.description_vi ?? cur.description_vi,
      payload.impact_vi ?? cur.impact_vi,
      payload.solution_vi ?? cur.solution_vi,
      payload.is_verified !== undefined ? Boolean(payload.is_verified) : cur.is_verified,
      userId,
      groupId,
    ]
  );
  return upd.rows[0];
}

export async function approveVaGroupToCache(projectId, groupId, payload, userId) {
  const gRes = await query(
    `SELECT g.*,
            (SELECT f.plugin_id FROM project_va_findings f WHERE f.group_id = g.id LIMIT 1) AS sample_plugin_id,
            (SELECT f.plugin_name FROM project_va_findings f WHERE f.group_id = g.id LIMIT 1) AS sample_plugin_name
     FROM project_va_groups g
     WHERE g.id = $1 AND g.project_id = $2`,
    [groupId, projectId]
  );
  if (gRes.rows.length === 0) {
    throw createHttpError(404, 'VA group not found', 'NOT_FOUND');
  }
  const g = gRes.rows[0];
  const product = payload.product || g.product;
  const actionType = payload.action_type || g.action_type;
  const titleVi = payload.title_vi || g.title_vi;
  const descVi = payload.description_vi ?? g.description_vi;
  const impactVi = payload.impact_vi ?? g.impact_vi;
  const solVi = payload.solution_vi ?? g.solution_vi;
  const variantKey = payload.variant_key || g.sample_plugin_id || g.sample_plugin_name || g.group_key;

  const cacheIns = await query(
    `INSERT INTO knowledge_va_cache (product, action_type, variant_key, title_vi, description_vi, impact_vi, solution_vi, approved_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
     ON CONFLICT (product, action_type, variant_key) DO UPDATE SET
       title_vi = EXCLUDED.title_vi,
       description_vi = EXCLUDED.description_vi,
       impact_vi = EXCLUDED.impact_vi,
       solution_vi = EXCLUDED.solution_vi,
       approved_by = EXCLUDED.approved_by,
       updated_at = NOW()
     RETURNING *`,
    [product, actionType, variantKey, titleVi, descVi, impactVi, solVi, userId]
  );

  const updatedGroup = await query(
    `UPDATE project_va_groups
     SET product = $1, action_type = $2, title_vi = $3, description_vi = $4,
         impact_vi = $5, solution_vi = $6, is_verified = TRUE, updated_by = $7, updated_at = NOW(), version = version + 1
     WHERE id = $8 RETURNING *`,
    [product, actionType, titleVi, descVi, impactVi, solVi, userId, groupId]
  );

  return { cache_entry: cacheIns.rows[0], group: updatedGroup.rows[0] };
}
