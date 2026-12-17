import fs from 'node:fs/promises';
import path from 'node:path';
import { query, withTransaction, createHttpError } from '../models/db.js';
import { parseAuditContent } from '../parsers/auditParser.js';
import { parseCisPdfAppendix, buildTwoLevelHierarchy } from '../parsers/pdfAppendixParser.js';
import { generateSubScriptsForTemplate } from '../script_generators/subScriptGenerator.js';

const STORAGE_ROOT = process.env.STORAGE_ROOT || '/app/storage';

export async function listTemplates() {
  const res = await query(
    `SELECT t.*, u.username AS created_by_name,
            (SELECT COUNT(*)::int FROM template_categories c WHERE c.template_id = t.id) AS category_count,
            (SELECT COUNT(*)::int FROM template_testcases tc WHERE tc.template_id = t.id) AS testcase_count,
            (SELECT COUNT(*)::int FROM template_testcases tc
             JOIN testcase_translations tr ON tr.testcase_id = tc.id AND tr.lang = 'vi'
             WHERE tc.template_id = t.id) AS translated_count
     FROM template_checklists t
     LEFT JOIN users u ON u.id = t.created_by
     ORDER BY t.id DESC`
  );
  return res.rows;
}

export async function getTemplateDetail(templateId, { search = '', page = 1, limit = 100 } = {}) {
  const tRes = await query('SELECT * FROM template_checklists WHERE id = $1', [templateId]);
  if (tRes.rows.length === 0) {
    throw createHttpError(404, 'Template checklist not found', 'NOT_FOUND');
  }
  const template = tRes.rows[0];

  const catRes = await query(
    'SELECT * FROM template_categories WHERE template_id = $1 ORDER BY sort_order, id',
    [templateId]
  );

  const params = [templateId];
  let whereExtra = '';
  if (search && search.trim()) {
    params.push(`%${search.trim()}%`);
    whereExtra = ` AND (tc.stt ILIKE $2 OR tc.title ILIKE $2 OR COALESCE(tr.title_vi,'') ILIKE $2 OR tc.policy_key ILIKE $2 OR tc.tech_key ILIKE $2)`;
  }

  const offset = (Math.max(1, Number(page)) - 1) * Math.max(1, Number(limit));
  const countRes = await query(
    `SELECT COUNT(*)::int AS total
     FROM template_testcases tc
     LEFT JOIN testcase_translations tr ON tr.testcase_id = tc.id AND tr.lang = 'vi'
     WHERE tc.template_id = $1 ${whereExtra}`,
    params
  );

  params.push(Math.max(1, Number(limit)), offset);
  const limitIdx = params.length - 1;
  const offsetIdx = params.length;

  const tcRes = await query(
    `SELECT tc.*, tr.title_vi, tr.description_vi, tr.rationale_vi, tr.impact_vi, tr.solution_vi,
            tr.is_ai_generated, tr.is_verified, tr.version AS translation_version
     FROM template_testcases tc
     LEFT JOIN testcase_translations tr ON tr.testcase_id = tc.id AND tr.lang = 'vi'
     WHERE tc.template_id = $1 ${whereExtra}
     ORDER BY tc.sort_order, tc.id
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    params
  );

  return {
    template,
    categories: catRes.rows,
    testcases: tcRes.rows,
    pagination: {
      total: countRes.rows[0].total,
      page: Number(page),
      limit: Number(limit),
    },
  };
}

export async function createTemplateFromFiles({
  name,
  standard,
  osTypeOverride,
  auditFile,
  pdfFile,
  userId,
}) {
  if (!auditFile) {
    throw createHttpError(400, 'An .audit file is required', 'BAD_REQUEST');
  }

  const auditText = auditFile.buffer.toString('utf8');
  const parsed = parseAuditContent(auditText, auditFile.originalname);
  if (parsed.testcases.length === 0) {
    throw createHttpError(400, 'No valid testcases extracted from .audit file', 'INVALID_AUDIT_FILE');
  }

  const pdfData = pdfFile
    ? await parseCisPdfAppendix(pdfFile.buffer)
    : { categories: {}, enrichments: {} };

  const hierarchy = buildTwoLevelHierarchy(parsed.testcases, pdfData);
  const finalName = (name && name.trim()) || parsed.benchmark_name || auditFile.originalname;
  const osType = osTypeOverride || parsed.os_type || 'Windows';

  const generatedScripts = await generateSubScriptsForTemplate(
    finalName,
    osType,
    parsed.testcases
  );
  const scriptByIdx = new Map(generatedScripts.map((g) => [g.index, g.script_path]));

  const created = await withTransaction(async (client) => {
    const tRes = await client.query(
      `INSERT INTO template_checklists
       (name, file_name, os_type, standard, benchmark_name, benchmark_version, pdf_file_name, is_locked, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, $8)
       RETURNING *`,
      [
        finalName,
        auditFile.originalname,
        osType,
        standard || parsed.standard || 'CIS',
        parsed.benchmark_name,
        parsed.benchmark_version,
        pdfFile ? pdfFile.originalname : null,
        userId,
      ]
    );
    const tpl = tRes.rows[0];

    let flatIdx = 0;
    let totalTestcases = 0;
    for (const cat of hierarchy) {
      const cRes = await client.query(
        `INSERT INTO template_categories (template_id, stt, name, sort_order)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [tpl.id, cat.stt, cat.name, cat.sort_order]
      );
      const categoryId = cRes.rows[0].id;

      for (const tc of cat.testcases) {
        const scriptPath = scriptByIdx.get(flatIdx) || null;
        await client.query(
          `INSERT INTO template_testcases
           (template_id, category_id, stt, title, description, rationale, impact, solution,
            check_type, command_or_condition, command_text, expected_value, reference, is_manual,
            extra_fields, script_path, policy_key, tech_key, cis_mapping_id, standard_ref, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18,$19,$20,$21)`,
          [
            tpl.id,
            categoryId,
            tc.stt,
            tc.title,
            tc.description,
            tc.rationale,
            tc.impact,
            tc.solution,
            tc.check_type,
            tc.command_or_condition,
            tc.command_or_condition || '',
            tc.expected_value,
            tc.reference,
            tc.is_manual,
            JSON.stringify(tc.extra_fields || {}),
            scriptPath,
            tc.policy_key || '',
            tc.tech_key || '',
            tc.stt || '',
            standard || parsed.standard || 'CIS',
            tc.sort_order,
          ]
        );
        flatIdx++;
        totalTestcases++;
      }
    }

    return { ...tpl, category_count: hierarchy.length, testcase_count: totalTestcases };
  });

  return created;
}

export async function updateTemplateMeta(templateId, updates) {
  const existing = await query('SELECT * FROM template_checklists WHERE id = $1', [templateId]);
  if (existing.rows.length === 0) {
    throw createHttpError(404, 'Template not found', 'NOT_FOUND');
  }
  const cur = existing.rows[0];
  const res = await query(
    `UPDATE template_checklists
     SET name = $1, os_type = $2, standard = $3, is_locked = $4
     WHERE id = $5 RETURNING *`,
    [
      updates.name ?? cur.name,
      updates.os_type ?? cur.os_type,
      updates.standard ?? cur.standard,
      updates.is_locked !== undefined ? Boolean(updates.is_locked) : cur.is_locked,
      templateId,
    ]
  );
  return res.rows[0];
}

export async function deleteTemplate(templateId) {
  const res = await query('DELETE FROM template_checklists WHERE id = $1 RETURNING id', [templateId]);
  if (res.rows.length === 0) {
    throw createHttpError(404, 'Template not found', 'NOT_FOUND');
  }
  return { deleted: true, id: Number(templateId) };
}

export async function updateTemplateTestcase(templateId, testcaseId, payload, userId) {
  const existing = await query(
    'SELECT * FROM template_testcases WHERE id = $1 AND template_id = $2',
    [testcaseId, templateId]
  );
  if (existing.rows.length === 0) {
    throw createHttpError(404, 'Template testcase not found', 'NOT_FOUND');
  }
  const cur = existing.rows[0];
  const nextCmd = payload.command_text ?? payload.command_or_condition ?? cur.command_text ?? cur.command_or_condition;

  await query(
    `UPDATE template_testcases
     SET stt = $1, category_id = $2, title = $3, description = $4, rationale = $5,
         impact = $6, solution = $7, check_type = $8, command_or_condition = $9,
         command_text = $10, expected_value = $11, reference = $12, is_manual = $13,
         cis_mapping_id = $14, standard_ref = $15, note = $16
     WHERE id = $17 AND template_id = $18`,
    [
      payload.stt ?? cur.stt,
      payload.category_id !== undefined ? Number(payload.category_id) : cur.category_id,
      payload.title ?? cur.title,
      payload.description ?? cur.description,
      payload.rationale ?? cur.rationale,
      payload.impact ?? cur.impact,
      payload.solution ?? cur.solution,
      payload.check_type ?? cur.check_type,
      nextCmd,
      nextCmd,
      payload.expected_value ?? cur.expected_value,
      payload.reference ?? cur.reference,
      payload.is_manual !== undefined ? Boolean(payload.is_manual) : cur.is_manual,
      payload.cis_mapping_id ?? cur.cis_mapping_id,
      payload.standard_ref ?? cur.standard_ref,
      payload.note ?? cur.note,
      testcaseId,
      templateId,
    ]
  );

  if (
    payload.title_vi !== undefined ||
    payload.description_vi !== undefined ||
    payload.impact_vi !== undefined ||
    payload.solution_vi !== undefined ||
    payload.rationale_vi !== undefined
  ) {
    await upsertTestcaseTranslation(testcaseId, payload, userId);
  }

  const refreshed = await query(
    `SELECT tc.*, tr.title_vi, tr.description_vi, tr.rationale_vi, tr.impact_vi, tr.solution_vi,
            tr.is_ai_generated, tr.is_verified, tr.version AS translation_version
     FROM template_testcases tc
     LEFT JOIN testcase_translations tr ON tr.testcase_id = tc.id AND tr.lang = 'vi'
     WHERE tc.id = $1`,
    [testcaseId]
  );
  return refreshed.rows[0];
}

export async function deleteTemplateTestcase(templateId, testcaseId) {
  const res = await query(
    'DELETE FROM template_testcases WHERE id = $1 AND template_id = $2 RETURNING id',
    [testcaseId, templateId]
  );
  if (res.rows.length === 0) {
    throw createHttpError(404, 'Template testcase not found', 'NOT_FOUND');
  }
  return { deleted: true, id: Number(testcaseId) };
}

export async function upsertTestcaseTranslation(testcaseId, payload, userId) {
  const tcRes = await query('SELECT id FROM template_testcases WHERE id = $1', [testcaseId]);
  if (tcRes.rows.length === 0) {
    throw createHttpError(404, 'Testcase not found', 'NOT_FOUND');
  }

  const existing = await query(
    `SELECT * FROM testcase_translations WHERE testcase_id = $1 AND lang = 'vi'`,
    [testcaseId]
  );

  if (existing.rows.length === 0) {
    const ins = await query(
      `INSERT INTO testcase_translations
       (testcase_id, lang, title_vi, description_vi, rationale_vi, impact_vi, solution_vi, is_ai_generated, is_verified, updated_by, version)
       VALUES ($1, 'vi', $2, $3, $4, $5, $6, $7, $8, $9, 1)
       RETURNING *`,
      [
        testcaseId,
        payload.title_vi || '',
        payload.description_vi || '',
        payload.rationale_vi || '',
        payload.impact_vi || '',
        payload.solution_vi || '',
        Boolean(payload.is_ai_generated),
        Boolean(payload.is_verified),
        userId,
      ]
    );
    return ins.rows[0];
  }

  const cur = existing.rows[0];
  if (payload.version !== undefined && Number(payload.version) !== cur.version) {
    throw createHttpError(
      409,
      'Optimistic lock conflict on testcase translation',
      'VERSION_CONFLICT',
      { current_version: cur.version }
    );
  }

  const upd = await query(
    `UPDATE testcase_translations
     SET title_vi = $1, description_vi = $2, rationale_vi = $3, impact_vi = $4, solution_vi = $5,
         is_ai_generated = $6, is_verified = $7, updated_by = $8, updated_at = NOW(), version = version + 1
     WHERE id = $9 RETURNING *`,
    [
      payload.title_vi ?? cur.title_vi,
      payload.description_vi ?? cur.description_vi,
      payload.rationale_vi ?? cur.rationale_vi,
      payload.impact_vi ?? cur.impact_vi,
      payload.solution_vi ?? cur.solution_vi,
      payload.is_ai_generated !== undefined ? Boolean(payload.is_ai_generated) : cur.is_ai_generated,
      payload.is_verified !== undefined ? Boolean(payload.is_verified) : cur.is_verified,
      userId,
      cur.id,
    ]
  );
  return upd.rows[0];
}

export async function getTestcaseScriptContent(testcaseId) {
  const res = await query('SELECT id, stt, title, script_path FROM template_testcases WHERE id = $1', [
    testcaseId,
  ]);
  if (res.rows.length === 0) {
    throw createHttpError(404, 'Testcase not found', 'NOT_FOUND');
  }
  const tc = res.rows[0];
  if (!tc.script_path) {
    return { ...tc, content: '' };
  }
  const absPath = path.join(STORAGE_ROOT, tc.script_path);
  try {
    const content = await fs.readFile(absPath, 'utf8');
    return { ...tc, content };
  } catch {
    return { ...tc, content: '// Script file missing on disk' };
  }
}

export async function listParserScripts() {
  const res = await query('SELECT * FROM parser_scripts ORDER BY is_default DESC, id ASC');
  return res.rows;
}

export async function createParserScript({ name, description, file_path, file }, userId) {
  let storedPath = file_path || 'custom_parser.js';
  if (file) {
    const dir = path.join(STORAGE_ROOT, 'parsers');
    await fs.mkdir(dir, { recursive: true });
    const safeName = `${Date.now()}_${file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    storedPath = path.posix.join('parsers', safeName);
    await fs.writeFile(path.join(STORAGE_ROOT, storedPath), file.buffer);
  }
  const res = await query(
    `INSERT INTO parser_scripts (name, description, file_path, is_default, created_by)
     VALUES ($1, $2, $3, FALSE, $4) RETURNING *`,
    [name || file?.originalname || 'Parser', description || '', storedPath, userId]
  );
  return res.rows[0];
}

export async function getParserScriptContent(parserId) {
  const res = await query('SELECT * FROM parser_scripts WHERE id = $1', [parserId]);
  if (res.rows.length === 0) throw createHttpError(404, 'Parser script not found', 'NOT_FOUND');
  const row = res.rows[0];
  let content = '';
  try {
    const p = path.isAbsolute(row.file_path)
      ? row.file_path
      : row.file_path.startsWith('src/')
      ? path.join(process.cwd(), row.file_path)
      : path.join(STORAGE_ROOT, row.file_path);
    content = await fs.readFile(p, 'utf8');
  } catch {
    content = '// File unavailable';
  }
  return { parser: row, content };
}

export async function deleteParserScript(parserId) {
  const res = await query('DELETE FROM parser_scripts WHERE id = $1 AND is_default = FALSE RETURNING id', [
    parserId,
  ]);
  if (res.rows.length === 0) {
    throw createHttpError(400, 'Cannot delete default or missing parser script', 'BAD_REQUEST');
  }
  return { deleted: true, id: Number(parserId) };
}

export async function attachPdfToTemplate(templateId, pdfFile) {
  if (!pdfFile) throw createHttpError(400, '.pdf file is required', 'BAD_REQUEST');
  const tRes = await query('SELECT * FROM template_checklists WHERE id = $1', [templateId]);
  if (tRes.rows.length === 0) throw createHttpError(404, 'Template not found', 'NOT_FOUND');

  const pdfData = await parseCisPdfAppendix(pdfFile.buffer);
  const tcs = await query('SELECT id, stt, rationale, impact FROM template_testcases WHERE template_id = $1', [
    templateId,
  ]);

  let enrichedCount = 0;
  await withTransaction(async (client) => {
    await client.query(`UPDATE template_checklists SET pdf_file_name = $1 WHERE id = $2`, [
      pdfFile.originalname,
      templateId,
    ]);
    for (const tc of tcs.rows) {
      const enr = pdfData.enrichments?.[tc.stt];
      if (enr && (enr.rationale || enr.impact)) {
        await client.query(
          `UPDATE template_testcases
           SET rationale = COALESCE(NULLIF($1,''), rationale),
               impact = COALESCE(NULLIF($2,''), impact)
           WHERE id = $3`,
          [enr.rationale || '', enr.impact || '', tc.id]
        );
        enrichedCount++;
      }
    }
  });
  return { template_id: Number(templateId), pdf_file_name: pdfFile.originalname, enriched_count: enrichedCount };
}
