import { Router } from 'express';
import { requireAuth, ensureProjectAccess } from '../middlewares/auth.js';
import { enqueueAiJob, executeMaskedAiCall, buildAggregatedExecSummaryPayload } from '../services/aiService.js';
import { query } from '../models/db.js';

const router = Router();
router.use(requireAuth);

router.post('/:id/ai/exec-summary', ensureProjectAccess, async (req, res, next) => {
  try {
    if (req.body.sync === true) {
      const stats = await buildAggregatedExecSummaryPayload(req.params.id);
      const out = await executeMaskedAiCall({
        projectId: Number(req.params.id),
        userId: req.user.id,
        promptKey: 'exec_summary',
        payloadObj: stats,
        providerPref: req.body.provider_pref || 'shared',
      });
      await query(
        `UPDATE projects SET executive_summary_vi = $1, summary_synced_at = NOW(), updated_by = $2, updated_at = NOW() WHERE id = $3`,
        [out.unmasked_response, req.user.id, req.params.id]
      );
      return res.json({ summary: out.unmasked_response, masked_request: out.masked_request });
    }
    const job = await enqueueAiJob(req.user.id, Number(req.params.id), 'AI_EXEC_SUMMARY', req.body || {});
    res.status(202).json({ job });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/ai/exec-summary', ensureProjectAccess, async (req, res, next) => {
  try {
    const r = await query(
      `UPDATE projects SET executive_summary_vi = $1, summary_synced_at = NOW(), updated_by = $2, updated_at = NOW(), version = version + 1
       WHERE id = $3 RETURNING id, executive_summary_vi, summary_synced_at, version`,
      [req.body.executive_summary_vi || '', req.user.id, req.params.id]
    );
    res.json({ project: r.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/ai/translate-va', ensureProjectAccess, async (req, res, next) => {
  try {
    const job = await enqueueAiJob(req.user.id, Number(req.params.id), 'AI_TRANSLATE_VA', req.body || {});
    res.status(202).json({ job });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/ai/translate-audit', ensureProjectAccess, async (req, res, next) => {
  try {
    const job = await enqueueAiJob(req.user.id, Number(req.params.id), 'AI_TRANSLATE_AUDIT', req.body || {});
    res.status(202).json({ job });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/ai/suggest-va-group', ensureProjectAccess, async (req, res, next) => {
  try {
    const out = await executeMaskedAiCall({
      projectId: Number(req.params.id),
      userId: req.user.id,
      promptKey: 'suggest_va_group',
      payloadObj: req.body.finding || req.body,
      providerPref: req.body.provider_pref || 'shared',
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/ai/script-assist', ensureProjectAccess, async (req, res, next) => {
  try {
    const out = await executeMaskedAiCall({
      projectId: Number(req.params.id),
      userId: req.user.id,
      promptKey: 'script_assist',
      payloadObj: req.body,
      providerPref: req.body.provider_pref || 'shared',
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

export default router;
