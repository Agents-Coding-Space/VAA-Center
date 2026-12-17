import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.js';
import { query, createHttpError } from '../models/db.js';

const router = Router();
router.use(requireAuth);

router.get('/va-cache', async (_req, res, next) => {
  try {
    const r = await query('SELECT * FROM knowledge_va_cache ORDER BY updated_at DESC');
    res.json({ items: r.rows });
  } catch (err) {
    next(err);
  }
});

router.patch('/va-cache/:id', async (req, res, next) => {
  try {
    const { product, action_type, title_vi, description_vi, impact_vi, solution_vi } = req.body;
    const r = await query(
      `UPDATE knowledge_va_cache
       SET product = COALESCE($1, product),
           action_type = COALESCE($2, action_type),
           title_vi = COALESCE($3, title_vi),
           description_vi = COALESCE($4, description_vi),
           impact_vi = COALESCE($5, impact_vi),
           solution_vi = COALESCE($6, solution_vi),
           approved_by = $7,
           updated_at = NOW()
       WHERE id = $8 RETURNING *`,
      [product, action_type, title_vi, description_vi, impact_vi, solution_vi, req.user.id, req.params.id]
    );
    if (r.rows.length === 0) return next(createHttpError(404, 'VA cache item not found', 'NOT_FOUND'));
    res.json({ item: r.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.delete('/va-cache/:id', async (req, res, next) => {
  try {
    await query('DELETE FROM knowledge_va_cache WHERE id = $1', [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

router.get('/cis-cache', async (_req, res, next) => {
  try {
    const r = await query('SELECT * FROM knowledge_cis_map_cache ORDER BY updated_at DESC');
    res.json({ items: r.rows });
  } catch (err) {
    next(err);
  }
});

router.post('/cis-cache', async (req, res, next) => {
  try {
    const { source_key, target_cis_id, target_title } = req.body;
    const r = await query(
      `INSERT INTO knowledge_cis_map_cache (source_key, target_cis_id, target_title, approved_by, updated_at)
       VALUES ($1,$2,$3,$4,NOW())
       ON CONFLICT (source_key, target_cis_id) DO UPDATE SET target_title = EXCLUDED.target_title, updated_at = NOW()
       RETURNING *`,
      [source_key, target_cis_id, target_title, req.user.id]
    );
    res.status(201).json({ item: r.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.patch('/cis-cache/:id', async (req, res, next) => {
  try {
    const { source_key, target_cis_id, target_title } = req.body;
    const r = await query(
      `UPDATE knowledge_cis_map_cache
       SET source_key = COALESCE($1, source_key),
           target_cis_id = COALESCE($2, target_cis_id),
           target_title = COALESCE($3, target_title),
           approved_by = $4,
           updated_at = NOW()
       WHERE id = $5 RETURNING *`,
      [source_key, target_cis_id, target_title, req.user.id, req.params.id]
    );
    if (r.rows.length === 0) return next(createHttpError(404, 'CIS cache item not found', 'NOT_FOUND'));
    res.json({ item: r.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.delete('/cis-cache/:id', async (req, res, next) => {
  try {
    await query('DELETE FROM knowledge_cis_map_cache WHERE id = $1', [req.params.id]);
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

router.get('/mcp-drafts', async (_req, res, next) => {
  try {
    const r = await query('SELECT * FROM mcp_drafts ORDER BY created_at DESC');
    res.json({ drafts: r.rows });
  } catch (err) {
    next(err);
  }
});

router.post('/mcp-drafts/:id/approve', async (req, res, next) => {
  try {
    const dRes = await query('SELECT * FROM mcp_drafts WHERE id = $1', [req.params.id]);
    if (dRes.rows.length === 0) return next(createHttpError(404, 'Draft not found', 'NOT_FOUND'));
    const d = dRes.rows[0];
    const p = d.payload_json || {};

    if (d.draft_type === 'EXEC_SUMMARY' && d.project_id) {
      await query(
        `UPDATE projects SET executive_summary_vi = $1, summary_synced_at = NOW(), updated_by = $2 WHERE id = $3`,
        [p.summary || p.text || '', req.user.id, d.project_id]
      );
    } else if (d.draft_type === 'VA_GROUP' && d.target_id) {
      await query(
        `UPDATE project_va_groups SET product = COALESCE($1, product), action_type = COALESCE($2, action_type), title_vi = COALESCE($3, title_vi), is_verified = TRUE, updated_by = $4 WHERE id = $5`,
        [p.product, p.action_type, p.title_vi, req.user.id, d.target_id]
      );
    } else if (d.draft_type === 'TRANSLATION' && d.target_id) {
      await query(
        `INSERT INTO testcase_translations (testcase_id, lang, title_vi, description_vi, solution_vi, is_ai_generated, is_verified, updated_by)
         VALUES ($1, 'vi', $2, $3, $4, TRUE, TRUE, $5)
         ON CONFLICT (testcase_id, lang) DO UPDATE SET title_vi = EXCLUDED.title_vi, description_vi = EXCLUDED.description_vi, solution_vi = EXCLUDED.solution_vi, is_verified = TRUE`,
        [d.target_id, p.title_vi || '', p.description_vi || '', p.solution_vi || '', req.user.id]
      );
    }

    const upd = await query(
      `UPDATE mcp_drafts SET status = 'APPROVED', reviewed_by = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [req.user.id, req.params.id]
    );
    res.json({ draft: upd.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/mcp-drafts/:id/reject', async (req, res, next) => {
  try {
    const upd = await query(
      `UPDATE mcp_drafts SET status = 'REJECTED', reviewed_by = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [req.user.id, req.params.id]
    );
    res.json({ draft: upd.rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
