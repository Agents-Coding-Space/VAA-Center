import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import unzipper from 'unzipper';
import { XMLParser } from 'fast-xml-parser';
import { query, withTransaction, createHttpError } from '../models/db.js';
import { listProjectAuditResults } from './auditReviewService.js';
import { MASTER_INFO_FIELDS, reconcileMasterAssets } from './masterService.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORAGE_ROOT = process.env.STORAGE_ROOT || '/app/storage';
const SAMPLE_DOCX_PATH = path.join(__dirname, '..', 'assets', 'SAMPLE.docx');
const PY_GENERATOR_PATH = path.join(__dirname, '..', 'scripts', 'generate_ncs_report.py');

export const DEFAULT_DOCX_COLUMNS = [
  { key: 'host', label: 'Thiết bị', enabled: true },
  { key: 'stt', label: 'STT / Mã CIS', enabled: true },
  { key: 'title', label: 'Tiêu chí kiểm tra', enabled: true },
  { key: 'status', label: 'Trạng thái', enabled: true },
  { key: 'actual_value', label: 'Giá trị thực tế', enabled: true },
  { key: 'note', label: 'Ghi chú / Nhận xét', enabled: true },
];

const REVERSE_STATUS_MAP = {
  passed: 'PASSED',
  đạt: 'PASSED',
  pass: 'PASSED',
  failed: 'FAILED',
  'không đạt': 'FAILED',
  fail: 'FAILED',
  caution: 'CAUTION',
  'cảnh báo': 'CAUTION',
  warning: 'WARNING',
  'cần kiểm tra thủ công': 'WARNING',
  error: 'ERROR',
  'lỗi thực thi': 'ERROR',
  'n/a': 'N/A',
  'không áp dụng': 'N/A',
  unassessed: 'UNASSESSED',
  'chưa đánh giá': 'UNASSESSED',
};

async function buildReportPayload(projectId, columnConfig = []) {
  const [pRes, hostsRes, vaGroupsRes, vaFindingsRes, masterAssetsRes, auditData, reconciliation] =
    await Promise.all([
      query(
        `SELECT p.*, u.full_name AS auditor_name
         FROM projects p LEFT JOIN users u ON u.id = p.created_by
         WHERE p.id = $1`,
        [projectId]
      ),
      query('SELECT * FROM project_hosts WHERE project_id = $1 ORDER BY id', [projectId]),
      query(
        `SELECT g.*,
                (SELECT string_agg(DISTINCT cve_val, ', ')
                 FROM project_va_findings f, jsonb_array_elements_text(f.cves) AS cve_val
                 WHERE f.group_id = g.id) AS cves,
                (SELECT string_agg(DISTINCT h.ip, ', ')
                 FROM project_va_findings f JOIN project_hosts h ON h.id = f.host_id
                 WHERE f.group_id = g.id) AS hosts_summary
         FROM project_va_groups g
         WHERE g.project_id = $1
         ORDER BY g.max_severity DESC, g.max_cvss DESC`,
        [projectId]
      ),
      query(
        `SELECT f.*, h.hostname, h.ip, h.asset_id, g.title_vi AS group_title_vi
         FROM project_va_findings f
         JOIN project_hosts h ON h.id = f.host_id
         LEFT JOIN project_va_groups g ON g.id = f.group_id
         WHERE f.project_id = $1
         ORDER BY f.severity DESC, f.cvss3_base DESC NULLS LAST, f.id`,
        [projectId]
      ),
      query(`SELECT * FROM project_master_assets WHERE project_id = $1 ORDER BY stt, id`, [projectId]),
      listProjectAuditResults(projectId),
      reconcileMasterAssets(projectId),
    ]);

  if (pRes.rows.length === 0) throw createHttpError(404, 'Project not found', 'NOT_FOUND');
  const project = pRes.rows[0];
  const masterInfo = { ...(project.master_info_json || {}) };
  if (!masterInfo.customer && project.customer_name) masterInfo.customer = project.customer_name;
  if (!masterInfo.system && project.name) masterInfo.system = project.name;

  const cols =
    Array.isArray(columnConfig) && columnConfig.length > 0
      ? columnConfig
      : DEFAULT_DOCX_COLUMNS;

  return {
    project,
    master_info: masterInfo,
    master_info_fields: MASTER_INFO_FIELDS,
    master_assets: masterAssetsRes.rows,
    reconciliation,
    hosts: hostsRes.rows,
    va_findings: vaFindingsRes.rows,
    va_groups: vaGroupsRes.rows,
    audit_results: auditData.results,
    audit_summary: auditData.summary,
    columns: cols,
  };
}

export async function generateDocxReport(projectId, columnConfig, userId) {
  const payload = await buildReportPayload(projectId, columnConfig);
  const rawDir = path.join(STORAGE_ROOT, 'projects', String(projectId), 'raw');
  await fs.mkdir(rawDir, { recursive: true });
  const fileName = `NCS_Report_${payload.project.code}_${Date.now()}.docx`;
  const relPath = path.posix.join('projects', String(projectId), 'raw', fileName);
  const absOut = path.join(STORAGE_ROOT, relPath);

  const tmpJson = path.join(os.tmpdir(), `ncs_rep_${projectId}_${Date.now()}.json`);
  try {
    await fs.writeFile(tmpJson, JSON.stringify(payload), 'utf8');
    await execFileAsync('python3', [PY_GENERATOR_PATH, 'docx', tmpJson, absOut, SAMPLE_DOCX_PATH], {
      timeout: 60000,
    });
  } finally {
    await fs.rm(tmpJson, { force: true }).catch(() => {});
  }

  const buffer = await fs.readFile(absOut);
  const repRes = await query(
    `INSERT INTO project_reports (project_id, report_type, file_path, column_config_json, created_by)
     VALUES ($1, 'DOCX', $2, $3::jsonb, $4) RETURNING *`,
    [projectId, relPath, JSON.stringify(payload.columns), userId]
  );
  return { report: repRes.rows[0], file_name: fileName, buffer };
}

export async function generateXlsxReport(projectId, userId, columnConfig = []) {
  const payload = await buildReportPayload(projectId, columnConfig);
  const rawDir = path.join(STORAGE_ROOT, 'projects', String(projectId), 'raw');
  await fs.mkdir(rawDir, { recursive: true });
  const fileName = `NCS_Report_${payload.project.code}_${Date.now()}.xlsx`;
  const relPath = path.posix.join('projects', String(projectId), 'raw', fileName);
  const absOut = path.join(STORAGE_ROOT, relPath);

  const tmpJson = path.join(os.tmpdir(), `ncs_xlsx_${projectId}_${Date.now()}.json`);
  try {
    await fs.writeFile(tmpJson, JSON.stringify(payload), 'utf8');
    await execFileAsync('python3', [PY_GENERATOR_PATH, 'xlsx', tmpJson, absOut], {
      timeout: 60000,
    });
  } finally {
    await fs.rm(tmpJson, { force: true }).catch(() => {});
  }

  const buffer = await fs.readFile(absOut);
  const repRes = await query(
    `INSERT INTO project_reports (project_id, report_type, file_path, column_config_json, created_by)
     VALUES ($1, 'XLSX', $2, $3::jsonb, $4) RETURNING *`,
    [projectId, relPath, JSON.stringify(payload.columns), userId]
  );
  return { report: repRes.rows[0], file_name: fileName, buffer };
}

function normalizeStatusFromCell(raw = '') {
  const s = String(raw).trim();
  const codeMatch = s.match(/^(PASSED|FAILED|CAUTION|WARNING|ERROR|N\/A|UNASSESSED)\b/i);
  if (codeMatch) return codeMatch[1].toUpperCase();
  const low = s.toLowerCase();
  for (const [k, v] of Object.entries(REVERSE_STATUS_MAP)) {
    if (low === k || low.includes(`(${k})`)) return v;
  }
  return null;
}

function collectXmlText(node) {
  if (!node) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectXmlText).join('');
  if (typeof node === 'object') {
    if (node['w:t'] !== undefined) return collectXmlText(node['w:t']);
    if (node['#text'] !== undefined) return String(node['#text']);
    return Object.entries(node)
      .filter(([k]) => !k.startsWith('@_') && k !== 'w:tcPr' && k !== 'w:rPr' && k !== 'w:pPr')
      .map(([, v]) => collectXmlText(v))
      .join('');
  }
  return '';
}

export async function reverseSyncReport(projectId, file, userId) {
  if (!file) throw createHttpError(400, 'Edited .docx or .xlsx file is required', 'BAD_REQUEST');
  const ext = path.extname(file.originalname).toLowerCase();
  const updates = [];

  if (ext === '.docx') {
    const zip = await unzipper.Open.buffer(file.buffer);
    const docEntry = zip.files.find((f) => f.path.replace(/\\/g, '/') === 'word/document.xml');
    if (!docEntry) throw createHttpError(400, 'Invalid .docx file (missing word/document.xml)', 'BAD_REQUEST');
    const xmlStr = (await docEntry.buffer()).toString('utf8');
    const parser = new XMLParser({
      ignoreAttributes: false,
      isArray: (tag) => ['w:tbl', 'w:tr', 'w:tc', 'w:p', 'w:r'].includes(tag),
    });
    const parsed = parser.parse(xmlStr);
    const tables = parsed?.['w:document']?.['w:body']?.['w:tbl'] || [];

    for (const tbl of tables) {
      const rows = tbl['w:tr'] || [];
      if (rows.length < 2) continue;
      const headerCells = (rows[0]['w:tc'] || []).map((tc) => collectXmlText(tc).trim().toLowerCase());
      const sttIdx = headerCells.findIndex((h) => h.includes('stt') || h.includes('cis'));
      const statusIdx = headerCells.findIndex((h) => h.includes('trạng thái') || h.includes('status'));
      const hostIdx = headerCells.findIndex((h) => h.includes('thiết bị') || h.includes('host'));
      const noteIdx = headerCells.findIndex((h) => h.includes('ghi chú') || h.includes('note'));
      if (sttIdx === -1 || statusIdx === -1) continue;

      for (let i = 1; i < rows.length; i++) {
        const cells = (rows[i]['w:tc'] || []).map((tc) => collectXmlText(tc).trim());
        const stt = cells[sttIdx];
        const status = normalizeStatusFromCell(cells[statusIdx]);
        if (stt && status) {
          updates.push({
            host: hostIdx !== -1 ? cells[hostIdx] : '',
            stt,
            status,
            note: noteIdx !== -1 ? cells[noteIdx] : undefined,
          });
        }
      }
    }
  } else if (ext === '.xlsx') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.buffer);
    const ws =
      wb.getWorksheet('Audit') ||
      wb.getWorksheet('Chi_Tiet_Audit') ||
      wb.worksheets[wb.worksheets.length - 1];
    let hostCol = 1;
    let sttCol = 2;
    let statusCol = 4;
    let noteCol = 6;
    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) {
        row.eachCell((cell, colNumber) => {
          const h = String(cell.value || '').trim().toLowerCase();
          if (h.includes('host') || h.includes('thiết bị')) hostCol = colNumber;
          else if (h === 'stt' || h.includes('cis')) sttCol = colNumber;
          else if (h.includes('trạng thái') || h === 'status') statusCol = colNumber;
          else if (h.includes('ghi chú') || h === 'note') noteCol = colNumber;
        });
        return;
      }
      const host = String(row.getCell(hostCol).value || '').trim();
      const stt = String(row.getCell(sttCol).value || '').trim();
      const status = normalizeStatusFromCell(String(row.getCell(statusCol).value || ''));
      const note = String(row.getCell(noteCol).value || '').trim();
      if (stt && status) {
        updates.push({ host, stt, status, note: note || undefined });
      }
    });
  } else {
    throw createHttpError(400, 'Only .docx and .xlsx are supported for reverse sync', 'BAD_REQUEST');
  }

  let updatedCount = 0;
  const sttOccurrence = new Map();
  await withTransaction(async (client) => {
    for (const u of updates) {
      const occ = sttOccurrence.get(u.stt) || 0;
      sttOccurrence.set(u.stt, occ + 1);

      const matchRes = await client.query(
        `SELECT ar.id, ar.status, ar.note
         FROM project_audit_results ar
         JOIN project_audit_runs r ON r.id = ar.run_id
         JOIN project_hosts h ON h.id = r.host_id
         WHERE r.project_id = $1 AND ar.stt = $2
           AND ($3 = '' OR h.ip = $3 OR h.hostname = $3)
         ORDER BY h.id, ar.id
         OFFSET $4 LIMIT 1`,
        [projectId, u.stt, u.host || '', u.host ? 0 : occ]
      );
      if (matchRes.rows.length > 0) {
        const cur = matchRes.rows[0];
        const finalNote = u.note && u.note.length > 0 ? u.note : cur.note;
        if (cur.status !== u.status || finalNote !== cur.note) {
          await client.query(
            `UPDATE project_audit_results
             SET status = $1, note = $2, is_manual_override = TRUE, updated_by = $3, updated_at = NOW(), version = version + 1
             WHERE id = $4`,
            [u.status, finalNote, userId, cur.id]
          );
          updatedCount++;
        }
      }
    }
  });

  const refreshed = await listProjectAuditResults(projectId);
  return {
    parsed_rows: updates.length,
    updated_rows: updatedCount,
    summary: refreshed.summary,
  };
}

export async function getUserDocxPresets(userId) {
  const res = await query('SELECT docx_column_presets_json FROM user_preferences WHERE user_id = $1', [
    userId,
  ]);
  return res.rows[0]?.docx_column_presets_json || [];
}

export async function saveUserDocxPresets(userId, presets) {
  await query(
    `INSERT INTO user_preferences (user_id, docx_column_presets_json)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET docx_column_presets_json = EXCLUDED.docx_column_presets_json`,
    [userId, JSON.stringify(presets || [])]
  );
  return presets;
}
