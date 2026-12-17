import { Router } from 'express';
import { requireAuth, ensureProjectAccess } from '../middlewares/auth.js';
import {
  enqueueAiJob,
  executeMaskedAiCall,
  buildAggregatedExecSummaryPayload,
  runTranslateVaJob,
  runTranslateAuditJob,
  parseJsonSafely,
} from '../services/aiService.js';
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
    if (req.body.sync === true) {
      const result = await runTranslateVaJob({
        projectId: Number(req.params.id),
        userId: req.user.id,
        groupIds: req.body.groupIds || [],
        force: Boolean(req.body.force),
        providerPref: req.body.provider_pref || 'shared',
      });
      return res.json(result);
    }
    const job = await enqueueAiJob(req.user.id, Number(req.params.id), 'AI_TRANSLATE_VA', req.body || {});
    res.status(202).json({ job });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/ai/translate-audit', ensureProjectAccess, async (req, res, next) => {
  try {
    if (req.body.sync === true) {
      const result = await runTranslateAuditJob({
        projectId: Number(req.params.id),
        userId: req.user.id,
        resultIds: req.body.resultIds || [],
        force: Boolean(req.body.force),
        providerPref: req.body.provider_pref || 'shared',
      });
      return res.json(result);
    }
    const job = await enqueueAiJob(req.user.id, Number(req.params.id), 'AI_TRANSLATE_AUDIT', req.body || {});
    res.status(202).json({ job });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/ai/suggest-va-group', ensureProjectAccess, async (req, res, next) => {
  try {
    if (req.body.async === true) {
      const job = await enqueueAiJob(req.user.id, Number(req.params.id), 'AI_SUGGEST_VA_GROUP', req.body || {});
      return res.status(202).json({ job });
    }
    const out = await executeMaskedAiCall({
      projectId: Number(req.params.id),
      userId: req.user.id,
      promptKey: 'suggest_va_group',
      systemOverride:
        'Phan loai nhom VA va tra ve JSON: {"product":"...","action_type":"Patch|Config|Specific","title_vi":"..."}.',
      payloadObj: req.body.finding || req.body,
      providerPref: req.body.provider_pref || 'shared',
    });
    res.json({ ...out, parsed: parseJsonSafely(out.unmasked_response) });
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

router.post('/:id/ai/draft-testcase', ensureProjectAccess, async (req, res, next) => {
  try {
    const out = await executeMaskedAiCall({
      projectId: Number(req.params.id),
      userId: req.user.id,
      promptKey: 'draft_testcase',
      systemOverride:
        'De xuat nhap testcase Audit theo JSON: {"stt":"...","title":"...","description":"...","expected_value":"...","check_type":"CMD_EXEC|REGISTRY_SETTING|GENERIC","command_or_condition":"..."}.',
      payloadObj: req.body,
      providerPref: req.body.provider_pref || 'shared',
    });
    res.json({ ...out, parsed: parseJsonSafely(out.unmasked_response) });
  } catch (err) {
    next(err);
  }
});

export default router;
