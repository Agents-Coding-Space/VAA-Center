import fs from 'node:fs/promises';
import path from 'node:path';
import { query, withTransaction, createHttpError } from '../models/db.js';
import { slugify } from '../script_generators/subScriptGenerator.js';
import {
  renderMergedPsSubScript,
  renderMergedBashSubScript,
  packageCustomChecklistBundle,
} from '../script_generators/masterScriptGenerator.js';

const STORAGE_ROOT = process.env.STORAGE_ROOT || '/app/storage';

export async function listCustomChecklists(user) {
  const res = await query(
    `SELECT cc.*, u.username AS owner_name,
            (SELECT COUNT(*)::int FROM custom_testcases tc WHERE tc.custom_checklist_id = cc.id) AS testcase_count
     FROM custom_checklists cc
     JOIN users u ON u.id = cc.owner_id
     WHERE cc.visibility = 'TEAM' OR cc.owner_id = $1 OR $2 = 'ADMIN'
     ORDER BY cc.id DESC`,
    [user.id, user.role]
  );
  return res.rows;
}

export async function getCustomChecklistDetail(id, user) {
  const ccRes = await query('SELECT * FROM custom_checklists WHERE id = $1', [id]);
  if (ccRes.rows.length === 0) {
    throw createHttpError(404, 'Custom checklist not found', 'NOT_FOUND');
  }
  const cc = ccRes.rows[0];
  if (cc.visibility === 'PRIVATE' && cc.owner_id !== user.id && user.role !== 'ADMIN') {
    throw createHttpError(403, 'Private custom checklist', 'FORBIDDEN');
  }
  const cats = await query(
    'SELECT * FROM custom_categories WHERE custom_checklist_id = $1 ORDER BY sort_order, id',
    [id]
  );
  const tcs = await query(
    'SELECT * FROM custom_testcases WHERE custom_checklist_id = $1 ORDER BY sort_order, id',
    [id]
  );
  return { checklist: cc, categories: cats.rows, testcases: tcs.rows };
}

export async function createCustomChecklist({ template_id, code, name, description, os_type, visibility = 'TEAM' }, userId) {
  if (!name || !code) {
    throw createHttpError(400, 'code and name are required', 'BAD_REQUEST');
  }
  if (!['PRIVATE', 'TEAM'].includes(visibility)) {
    throw createHttpError(400, 'visibility must be PRIVATE or TEAM', 'BAD_REQUEST');
  }

  return withTransaction(async (client) => {
    let resolvedOs = os_type || 'Windows';
    if (template_id) {
      const tpl = await client.query('SELECT * FROM template_checklists WHERE id = $1', [template_id]);
      if (tpl.rows.length === 0) {
        throw createHttpError(404, 'Source template not found', 'NOT_FOUND');
      }
      resolvedOs = os_type || tpl.rows[0].os_type;
    }

    const ccRes = await client.query(
      `INSERT INTO custom_checklists (template_id, code, name, description, os_type, visibility, owner_id, updated_by, version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$7,1) RETURNING *`,
      [template_id || null, code.trim(), name.trim(), description || '', resolvedOs, visibility, userId]
    );
    const cc = ccRes.rows[0];

    if (template_id) {
      const cats = await client.query(
        'SELECT * FROM template_categories WHERE template_id = $1 ORDER BY sort_order, id',
        [template_id]
      );
      const tcs = await client.query(
        'SELECT * FROM template_testcases WHERE template_id = $1 ORDER BY sort_order, id',
        [template_id]
      );

      const catIdMap = new Map();
      let catIdx = 1;
      for (const cat of cats.rows) {
        const cIns = await client.query(
          `INSERT INTO custom_categories (custom_checklist_id, stt, name, sort_order)
           VALUES ($1,$2,$3,$4) RETURNING id`,
          [cc.id, String(catIdx), cat.name, catIdx]
        );
        catIdMap.set(cat.id, cIns.rows[0].id);
        catIdx++;
      }

      // Auto-renumber custom testcases sequentially from 1 while retaining mapped_template_stts
      let tcIdx = 1;
      for (const tc of tcs.rows) {
        const customCatId = catIdMap.get(tc.category_id);
        await client.query(
          `INSERT INTO custom_testcases
           (custom_checklist_id, custom_category_id, stt, code, title, description, rationale, impact, solution,
            is_manual, mapped_template_stts, script_path, sort_order, version, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,1,$14)`,
          [
            cc.id,
            customCatId,
            String(tcIdx),
            `${cc.code}-${tcIdx}`,
            tc.title,
            tc.description,
            tc.rationale,
            tc.impact,
            tc.solution,
            tc.is_manual,
            JSON.stringify([tc.stt]),
            tc.script_path,
            tcIdx,
            userId,
          ]
        );
        tcIdx++;
      }
    } else {
      await client.query(
        `INSERT INTO custom_categories (custom_checklist_id, stt, name, sort_order)
         VALUES ($1, '1', 'General Controls', 1)`,
        [cc.id]
      );
    }

    return cc;
  });
}

export async function reorderCustomTestcases(customChecklistId, orderedIds, user) {
  const detail = await getCustomChecklistDetail(customChecklistId, user);
  if (detail.checklist.visibility === 'PRIVATE' && detail.checklist.owner_id !== user.id && user.role !== 'ADMIN') {
    throw createHttpError(403, 'Forbidden', 'FORBIDDEN');
  }
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    throw createHttpError(400, 'ordered_ids array required', 'BAD_REQUEST');
  }

  return withTransaction(async (client) => {
    let idx = 1;
    for (const tcId of orderedIds) {
      await client.query(
        `UPDATE custom_testcases
         SET sort_order = $1, stt = $2, updated_by = $3, updated_at = NOW(), version = version + 1
         WHERE id = $4 AND custom_checklist_id = $5`,
        [idx, String(idx), user.id, tcId, customChecklistId]
      );
      idx++;
    }
    await client.query(
      `UPDATE custom_checklists SET version = version + 1, updated_by = $1, updated_at = NOW() WHERE id = $2`,
      [user.id, customChecklistId]
    );
    return getCustomChecklistDetail(customChecklistId, user);
  });
}

export async function mergeCustomTestcases(customChecklistId, { testcase_ids, new_title }, user) {
  const detail = await getCustomChecklistDetail(customChecklistId, user);
  if (!Array.isArray(testcase_ids) || testcase_ids.length < 2) {
    throw createHttpError(400, 'Select at least 2 testcases to merge', 'BAD_REQUEST');
  }
  const selected = detail.testcases.filter((t) => testcase_ids.includes(t.id));
  if (selected.length < 2) {
    throw createHttpError(404, 'Selected testcases not found in checklist', 'NOT_FOUND');
  }

  const primary = selected[0];
  const mergedMappedStts = Array.from(
    new Set(selected.flatMap((t) => (Array.isArray(t.mapped_template_stts) ? t.mapped_template_stts : [t.stt])))
  );
  const mergedTitle = (new_title && new_title.trim()) || selected.map((s) => s.title).join(' + ');
  const mergedDesc = selected.map((s) => `[${s.stt}] ${s.description || s.title}`).join('\n');
  const mergedSol = selected.map((s) => s.solution).filter(Boolean).join('\n');
  const isManual = selected.some((s) => s.is_manual);

  // Merge sub-scripts into a combined script module on disk
  const isWin = /win/i.test(detail.checklist.os_type || 'Windows');
  const ext = isWin ? 'ps1' : 'sh';
  const dirSlug = slugify(detail.checklist.code || detail.checklist.name);
  const mergedDir = path.join(STORAGE_ROOT, 'scripts', `custom_${dirSlug}`);
  await fs.mkdir(mergedDir, { recursive: true });
  const mergedFileName = `merged_${primary.id}.${ext}`;
  const relScriptPath = path.posix.join('scripts', `custom_${dirSlug}`, mergedFileName);

  const memberScripts = selected
    .filter((s) => s.script_path)
    .map((s) => ({ relPath: s.script_path }));

  // Copy member scripts alongside merged script so bundle packaging finds everything cleanly
  for (const ms of memberScripts) {
    try {
      const srcAbs = path.join(STORAGE_ROOT, ms.relPath);
      const dstAbs = path.join(mergedDir, path.basename(ms.relPath));
      if (srcAbs !== dstAbs) {
        const buf = await fs.readFile(srcAbs);
        await fs.writeFile(dstAbs, buf, { mode: 0o755 });
      }
    } catch {
      // ignore missing member script
    }
  }

  const fakeTc = {
    stt: primary.stt,
    title: mergedTitle,
    is_manual: isManual,
    mapped_template_stts: mergedMappedStts,
  };
  const mergedScriptContent = isWin
    ? renderMergedPsSubScript(fakeTc, memberScripts)
    : renderMergedBashSubScript(fakeTc, memberScripts);

  await fs.writeFile(path.join(STORAGE_ROOT, relScriptPath), mergedScriptContent, {
    encoding: 'utf8',
    mode: 0o755,
  });

  const removeIds = selected.slice(1).map((s) => s.id);

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE custom_testcases
       SET title = $1, description = $2, solution = $3, is_manual = $4,
           mapped_template_stts = $5::jsonb, script_path = $6,
           updated_by = $7, updated_at = NOW(), version = version + 1
       WHERE id = $8`,
      [
        mergedTitle,
        mergedDesc,
        mergedSol,
        isManual,
        JSON.stringify(mergedMappedStts),
        relScriptPath,
        user.id,
        primary.id,
      ]
    );
    await client.query(`DELETE FROM custom_testcases WHERE id = ANY($1::int[])`, [removeIds]);

    // Auto-renumber from 1
    const rem = await client.query(
      `SELECT id FROM custom_testcases WHERE custom_checklist_id = $1 ORDER BY sort_order, id`,
      [customChecklistId]
    );
    let idx = 1;
    for (const row of rem.rows) {
      await client.query(
        `UPDATE custom_testcases SET stt = $1, sort_order = $2 WHERE id = $3`,
        [String(idx), idx, row.id]
      );
      idx++;
    }
    await client.query(
      `UPDATE custom_checklists SET version = version + 1, updated_by = $1, updated_at = NOW() WHERE id = $2`,
      [user.id, customChecklistId]
    );
  });

  return getCustomChecklistDetail(customChecklistId, user);
}

export async function generateBundle(customChecklistId, user) {
  const detail = await getCustomChecklistDetail(customChecklistId, user);
  const relBundlePath = await packageCustomChecklistBundle(
    detail.checklist,
    detail.categories,
    detail.testcases
  );
  await query(
    `UPDATE custom_checklists SET bundle_path = $1, updated_by = $2, updated_at = NOW() WHERE id = $3`,
    [relBundlePath, user.id, customChecklistId]
  );
  return {
    bundle_path: relBundlePath,
    abs_path: path.join(STORAGE_ROOT, relBundlePath),
  };
}

async function renumberCustomTestcases(client, customChecklistId) {
  const rem = await client.query(
    `SELECT id FROM custom_testcases WHERE custom_checklist_id = $1 ORDER BY sort_order, id`,
    [customChecklistId]
  );
  let idx = 1;
  for (const row of rem.rows) {
    await client.query(`UPDATE custom_testcases SET stt = $1, sort_order = $2 WHERE id = $3`, [
      String(idx),
      idx,
      row.id,
    ]);
    idx++;
  }
}

export async function addItemsToCustomChecklist(customChecklistId, { template_testcase_ids = [], manual_item = null }, user) {
  const detail = await getCustomChecklistDetail(customChecklistId, user);
  if (detail.checklist.visibility === 'PRIVATE' && detail.checklist.owner_id !== user.id && user.role !== 'ADMIN') {
    throw createHttpError(403, 'Forbidden', 'FORBIDDEN');
  }

  return withTransaction(async (client) => {
    let catId = detail.categories[0]?.id;
    if (!catId) {
      const cIns = await client.query(
        `INSERT INTO custom_categories (custom_checklist_id, stt, name, sort_order) VALUES ($1, '1', 'General Controls', 1) RETURNING id`,
        [customChecklistId]
      );
      catId = cIns.rows[0].id;
    }

    let nextOrder = detail.testcases.length + 1;

    if (Array.isArray(template_testcase_ids) && template_testcase_ids.length > 0) {
      const tcsRes = await client.query(
        `SELECT * FROM template_testcases WHERE id = ANY($1::int[]) ORDER BY sort_order, id`,
        [template_testcase_ids]
      );
      for (const tc of tcsRes.rows) {
        await client.query(
          `INSERT INTO custom_testcases
           (custom_checklist_id, custom_category_id, stt, code, title, description, rationale, impact, solution,
            is_manual, mapped_template_stts, script_path, sort_order, version, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,1,$14)`,
          [
            customChecklistId,
            catId,
            String(nextOrder),
            `${detail.checklist.code}-${nextOrder}`,
            tc.title,
            tc.description,
            tc.rationale,
            tc.impact,
            tc.solution,
            tc.is_manual,
            JSON.stringify([tc.stt]),
            tc.script_path,
            nextOrder,
            user.id,
          ]
        );
        nextOrder++;
      }
    }

    if (manual_item && manual_item.title) {
      await client.query(
        `INSERT INTO custom_testcases
         (custom_checklist_id, custom_category_id, stt, code, title, description, rationale, impact, solution,
          is_manual, mapped_template_stts, script_path, sort_order, version, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,'','',$7,$8,$9::jsonb,NULL,$10,1,$11)`,
        [
          customChecklistId,
          catId,
          String(nextOrder),
          `${detail.checklist.code}-${nextOrder}`,
          manual_item.title,
          manual_item.description || '',
          manual_item.solution || '',
          Boolean(manual_item.is_manual ?? true),
          JSON.stringify(manual_item.mapped_template_stts || []),
          nextOrder,
          user.id,
        ]
      );
    }

    await renumberCustomTestcases(client, customChecklistId);
    await client.query(
      `UPDATE custom_checklists SET version = version + 1, updated_by = $1, updated_at = NOW() WHERE id = $2`,
      [user.id, customChecklistId]
    );
    return getCustomChecklistDetail(customChecklistId, user);
  });
}

export async function updateCustomTestcaseItem(customChecklistId, tcId, payload, user) {
  const detail = await getCustomChecklistDetail(customChecklistId, user);
  const target = detail.testcases.find((t) => t.id === Number(tcId));
  if (!target) throw createHttpError(404, 'Custom testcase not found', 'NOT_FOUND');

  let scriptPath = target.script_path;
  if (typeof payload.script_content === 'string') {
    const isWin = /win/i.test(detail.checklist.os_type || 'Windows');
    const ext = isWin ? 'ps1' : 'sh';
    const dirSlug = slugify(detail.checklist.code || detail.checklist.name);
    const dirAbs = path.join(STORAGE_ROOT, 'scripts', `custom_${dirSlug}`);
    await fs.mkdir(dirAbs, { recursive: true });
    const fileName = `item_${target.id}.${ext}`;
    scriptPath = path.posix.join('scripts', `custom_${dirSlug}`, fileName);
    await fs.writeFile(path.join(STORAGE_ROOT, scriptPath), payload.script_content, { encoding: 'utf8', mode: 0o755 });
  }

  await query(
    `UPDATE custom_testcases
     SET title = $1, description = $2, rationale = $3, impact = $4, solution = $5,
         is_manual = $6, script_path = $7, updated_by = $8, updated_at = NOW(), version = version + 1
     WHERE id = $9 AND custom_checklist_id = $10`,
    [
      payload.title ?? target.title,
      payload.description ?? target.description,
      payload.rationale ?? target.rationale,
      payload.impact ?? target.impact,
      payload.solution ?? target.solution,
      payload.is_manual !== undefined ? Boolean(payload.is_manual) : target.is_manual,
      scriptPath,
      user.id,
      tcId,
      customChecklistId,
    ]
  );

  return getCustomChecklistDetail(customChecklistId, user);
}

export async function deleteCustomTestcaseItem(customChecklistId, tcId, user) {
  await getCustomChecklistDetail(customChecklistId, user);
  return withTransaction(async (client) => {
    await client.query(`DELETE FROM custom_testcases WHERE id = $1 AND custom_checklist_id = $2`, [
      tcId,
      customChecklistId,
    ]);
    await renumberCustomTestcases(client, customChecklistId);
    await client.query(
      `UPDATE custom_checklists SET version = version + 1, updated_by = $1, updated_at = NOW() WHERE id = $2`,
      [user.id, customChecklistId]
    );
    return getCustomChecklistDetail(customChecklistId, user);
  });
}
