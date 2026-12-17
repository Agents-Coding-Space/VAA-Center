import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  HeadingLevel,
  WidthType,
  ShadingType,
  ImageRun,
  AlignmentType,
} from 'docx';
import ExcelJS from 'exceljs';
import unzipper from 'unzipper';
import { XMLParser } from 'fast-xml-parser';
import { query, withTransaction, createHttpError } from '../models/db.js';
import { listProjectAuditResults } from './auditReviewService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORAGE_ROOT = process.env.STORAGE_ROOT || '/app/storage';

// Minimal 120x36 transparent-blue PNG fallback for DOCX ImageRun alongside crisp SVG
const PNG_FALLBACK_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

export const DEFAULT_DOCX_COLUMNS = [
  { key: 'host', label: 'Thiết bị', enabled: true },
  { key: 'stt', label: 'STT / Mã CIS', enabled: true },
  { key: 'title', label: 'Tiêu chí kiểm tra', enabled: true },
  { key: 'status', label: 'Trạng thái', enabled: true },
  { key: 'actual_value', label: 'Giá trị thực tế', enabled: true },
  { key: 'note', label: 'Ghi chú / Nhận xét', enabled: true },
];

const STATUS_LABELS = {
  PASSED: 'Đạt',
  FAILED: 'Không đạt',
  CAUTION: 'Cảnh báo',
  WARNING: 'Cần kiểm tra thủ công',
  ERROR: 'Lỗi thực thi',
  'N/A': 'Không áp dụng',
  UNASSESSED: 'Chưa đánh giá',
};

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

function makeCell(text, { bold = false, fill = null, color = '0F172A' } = {}) {
  return new TableCell({
    shading: fill ? { type: ShadingType.CLEAR, color: 'auto', fill } : undefined,
    children: [
      new Paragraph({
        children: [
          new TextRun({
            text: String(text ?? ''),
            bold,
            size: 20,
            color,
            font: 'Times New Roman',
          }),
        ],
      }),
    ],
  });
}

async function getLogoData() {
  const customSvgPath = path.join(STORAGE_ROOT, 'logos', 'logo_light.svg');
  const defaultSvgPath = path.join(__dirname, '..', 'assets', 'NCS_Logo_NEN_TRANG.svg');
  let svgBuf;
  try {
    svgBuf = await fs.readFile(customSvgPath);
  } catch {
    svgBuf = await fs.readFile(defaultSvgPath);
  }
  return {
    svgBuf,
    pngFallback: Buffer.from(PNG_FALLBACK_B64, 'base64'),
  };
}

export async function generateDocxReport(projectId, columnConfig, userId) {
  const [pRes, hostsRes, vaGroupsRes, auditData] = await Promise.all([
    query('SELECT * FROM projects WHERE id = $1', [projectId]),
    query('SELECT * FROM project_hosts WHERE project_id = $1 ORDER BY id', [projectId]),
    query('SELECT * FROM project_va_groups WHERE project_id = $1 ORDER BY max_severity DESC, max_cvss DESC', [
      projectId,
    ]),
    listProjectAuditResults(projectId),
  ]);
  if (pRes.rows.length === 0) throw createHttpError(404, 'Project not found', 'NOT_FOUND');
  const project = pRes.rows[0];
  const cols =
    Array.isArray(columnConfig) && columnConfig.length > 0
      ? columnConfig.filter((c) => c.enabled !== false)
      : DEFAULT_DOCX_COLUMNS;

  const { svgBuf, pngFallback } = await getLogoData();
  const summary = auditData.summary;

  const children = [
    new Paragraph({
      alignment: AlignmentType.LEFT,
      children: [
        new ImageRun({
          type: 'svg',
          data: svgBuf,
          fallback: { type: 'png', data: pngFallback },
          transformation: { width: 150, height: 42 },
        }),
      ],
    }),
    new Paragraph({
      heading: HeadingLevel.TITLE,
      children: [
        new TextRun({
          text: `BÁO CÁO ĐÁNH GIÁ AN TOÀN THÔNG TIN — ${project.name}`,
          bold: true,
          font: 'Times New Roman',
        }),
      ],
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: `Mã dự án: ${project.code} | Khách hàng: ${project.customer_name} | Số thiết bị: ${hostsRes.rows.length}`,
          font: 'Times New Roman',
          size: 22,
        }),
      ],
    }),
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun({ text: '1. Tóm tắt hiện trạng & Kết luận', bold: true, font: 'Times New Roman' })],
    }),
    new Paragraph({
      children: [
        new TextRun({
          text:
            project.executive_summary_vi ||
            `Hệ thống đạt tỉ lệ tuân thủ ${summary.pass_rate}% (${summary.counts.PASSED}/${summary.denominator} tiêu chí áp dụng).`,
          font: 'Times New Roman',
          size: 22,
        }),
      ],
    }),
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun({ text: '2. Tổng hợp nhóm lỗ hổng VA', bold: true, font: 'Times New Roman' })],
    }),
  ];

  // VA Groups Table
  const vaHeader = new TableRow({
    children: [
      makeCell('Sản phẩm', { bold: true, fill: '1B365D', color: 'FFFFFF' }),
      makeCell('Hành động', { bold: true, fill: '1B365D', color: 'FFFFFF' }),
      makeCell('Tiêu đề nhóm', { bold: true, fill: '1B365D', color: 'FFFFFF' }),
      makeCell('C / H / M / L', { bold: true, fill: '1B365D', color: 'FFFFFF' }),
      makeCell('CVSS Max', { bold: true, fill: '1B365D', color: 'FFFFFF' }),
    ],
  });
  const vaRows = vaGroupsRes.rows.map(
    (g) =>
      new TableRow({
        children: [
          makeCell(g.product),
          makeCell(g.action_type),
          makeCell(g.title_vi),
          makeCell(`${g.count_crit}/${g.count_high}/${g.count_med}/${g.count_low}`),
          makeCell(g.max_cvss),
        ],
      })
  );
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [vaHeader, ...vaRows],
    })
  );

  // Audit Results Table with dynamic column configuration
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [
        new TextRun({
          text: `3. Kết quả đánh giá cấu hình Audit (Tỉ lệ Đạt: ${summary.pass_rate}%)`,
          bold: true,
          font: 'Times New Roman',
        }),
      ],
    })
  );

  const auditHeader = new TableRow({
    children: cols.map((c) => makeCell(c.label, { bold: true, fill: '1B365D', color: 'FFFFFF' })),
  });
  const auditRows = auditData.results.map((r) => {
    const valByKey = {
      host: r.ip || r.hostname || '',
      stt: r.stt || '',
      title: r.title || '',
      status: `${r.status} (${STATUS_LABELS[r.status] || r.status})`,
      actual_value: r.actual_value || '',
      note: r.note || '',
      title_vi: r.actual_summary_vi || r.title || '',
      auto_status: r.auto_status || '',
    };
    return new TableRow({
      children: cols.map((c) => makeCell(valByKey[c.key] ?? c.defaultValue ?? '')),
    });
  });

  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [auditHeader, ...auditRows],
    })
  );

  const doc = new Document({ sections: [{ children }] });
  const buffer = await Packer.toBuffer(doc);

  const rawDir = path.join(STORAGE_ROOT, 'projects', String(projectId), 'raw');
  await fs.mkdir(rawDir, { recursive: true });
  const fileName = `NCS_Report_${project.code}_${Date.now()}.docx`;
  const relPath = path.posix.join('projects', String(projectId), 'raw', fileName);
  await fs.writeFile(path.join(STORAGE_ROOT, relPath), buffer);

  const repRes = await query(
    `INSERT INTO project_reports (project_id, report_type, file_path, column_config_json, created_by)
     VALUES ($1, 'DOCX', $2, $3::jsonb, $4) RETURNING *`,
    [projectId, relPath, JSON.stringify(cols), userId]
  );

  return { report: repRes.rows[0], file_name: fileName, buffer };
}

export async function generateXlsxReport(projectId, userId) {
  const [pRes, vaGroupsRes, auditData] = await Promise.all([
    query('SELECT * FROM projects WHERE id = $1', [projectId]),
    query('SELECT * FROM project_va_groups WHERE project_id = $1 ORDER BY max_severity DESC', [projectId]),
    listProjectAuditResults(projectId),
  ]);
  if (pRes.rows.length === 0) throw createHttpError(404, 'Project not found', 'NOT_FOUND');
  const project = pRes.rows[0];

  const wb = new ExcelJS.Workbook();
  const sOverview = wb.addWorksheet('Tong_Quan');
  sOverview.addRow(['Mã dự án', project.code]);
  sOverview.addRow(['Tên dự án', project.name]);
  sOverview.addRow(['Khách hàng', project.customer_name]);
  sOverview.addRow(['Tỉ lệ Đạt Audit (%)', auditData.summary.pass_rate]);
  sOverview.addRow(['Tổng tiêu chí', auditData.summary.total]);
  sOverview.addRow(['Không áp dụng (N/A)', auditData.summary.counts['N/A'] || 0]);

  const sVa = wb.addWorksheet('Nhom_VA');
  sVa.addRow(['Sản phẩm', 'Hành động', 'Tiêu đề', 'Crit', 'High', 'Med', 'Low', 'CVSS Max']);
  for (const g of vaGroupsRes.rows) {
    sVa.addRow([g.product, g.action_type, g.title_vi, g.count_crit, g.count_high, g.count_med, g.count_low, g.max_cvss]);
  }

  const sAudit = wb.addWorksheet('Chi_Tiet_Audit');
  sAudit.addRow(['Host', 'STT', 'Tiêu đề', 'Trạng thái', 'Giá trị thực tế', 'Ghi chú']);
  for (const r of auditData.results) {
    sAudit.addRow([r.ip || r.hostname, r.stt, r.title, r.status, r.actual_value || '', r.note || '']);
  }

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const rawDir = path.join(STORAGE_ROOT, 'projects', String(projectId), 'raw');
  await fs.mkdir(rawDir, { recursive: true });
  const fileName = `NCS_Report_${project.code}_${Date.now()}.xlsx`;
  const relPath = path.posix.join('projects', String(projectId), 'raw', fileName);
  await fs.writeFile(path.join(STORAGE_ROOT, relPath), buffer);

  const repRes = await query(
    `INSERT INTO project_reports (project_id, report_type, file_path, created_by)
     VALUES ($1, 'XLSX', $2, $3) RETURNING *`,
    [projectId, relPath, userId]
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
    return Object.values(node).map(collectXmlText).join('');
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
    const ws = wb.getWorksheet('Chi_Tiet_Audit') || wb.worksheets[wb.worksheets.length - 1];
    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const host = String(row.getCell(1).value || '').trim();
      const stt = String(row.getCell(2).value || '').trim();
      const status = normalizeStatusFromCell(String(row.getCell(4).value || ''));
      const note = String(row.getCell(6).value || '').trim();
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
        // Preserve existing manual note if uploaded cell is empty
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
