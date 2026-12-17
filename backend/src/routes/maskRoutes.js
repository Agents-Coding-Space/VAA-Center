import { Router } from 'express';
import { requireAuth, ensureProjectAccess } from '../middlewares/auth.js';
import * as maskService from '../services/maskService.js';
import { query } from '../models/db.js';

const router = Router();
router.use(requireAuth);

router.get('/:id/mask/preview', ensureProjectAccess, async (req, res, next) => {
  try {
    const data = await maskService.getMaskPreview(req.params.id);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/mask/run', ensureProjectAccess, async (req, res, next) => {
  try {
    const input = req.body.data ?? req.body.text ?? '';
    const masked = await maskService.maskPayloadForProject(req.params.id, input);
    const leak = await maskService.runLeakCheck(req.params.id, masked);
    res.json({ masked, leak_check: leak });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/mask/unmask', ensureProjectAccess, async (req, res, next) => {
  try {
    const input = req.body.data ?? req.body.text ?? '';
    const unmasked = await maskService.unmaskPayloadForProject(req.params.id, input);
    res.json({ unmasked });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/mask/keywords', ensureProjectAccess, async (req, res, next) => {
  try {
    const out = await maskService.updateProjectMaskKeywords(req.params.id, req.body.keywords);
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/mask/leak-check', ensureProjectAccess, async (req, res, next) => {
  try {
    const leak = await maskService.runLeakCheck(req.params.id, req.body.data ?? req.body.text ?? '');
    res.json(leak);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/mask/workspace-export', ensureProjectAccess, async (req, res, next) => {
  try {
    const [pRes, vaRes, auditRes] = await Promise.all([
      query('SELECT id, code, name, customer_name FROM projects WHERE id = $1', [req.params.id]),
      query('SELECT id, product, action_type, title_vi, description_vi, solution_vi FROM project_va_groups WHERE project_id = $1', [req.params.id]),
      query(
        `SELECT ar.id, ar.stt, ar.title, ar.status, ar.actual_value
         FROM project_audit_results ar
         JOIN project_audit_runs r ON r.id = ar.run_id
         WHERE r.project_id = $1`,
        [req.params.id]
      ),
    ]);
    const pkg = await maskService.maskPayloadForProject(req.params.id, {
      project: pRes.rows[0],
      va_groups: vaRes.rows,
      audit_results: auditRes.rows,
    });
    const leak = await maskService.runLeakCheck(req.params.id, pkg);
    res.json({ package: pkg, leak_check: leak });
  } catch (err) {
    next(err);
  }
});

export default router;
