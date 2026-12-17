import { Router } from 'express';
import multer from 'multer';
import * as tplCtrl from '../controllers/templateController.js';
import * as checklistService from '../services/checklistService.js';
import { crossMapTemplates } from '../services/cisMapService.js';
import { enqueueAiJob, executeMaskedAiCall, parseJsonSafely } from '../services/aiService.js';
import { requireAuth, requireRole } from '../middlewares/auth.js';
import { query } from '../models/db.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

router.use(requireAuth);

router.get('/parsers', tplCtrl.listParsers);
router.post('/parsers', requireRole('ADMIN'), upload.single('script'), async (req, res, next) => {
  try {
    const parser = await checklistService.createParserScript(
      { name: req.body.name, description: req.body.description, file_path: req.body.file_path, file: req.file },
      req.user.id
    );
    res.status(201).json({ parser });
  } catch (err) {
    next(err);
  }
});
router.get('/parsers/:id/download', async (req, res, next) => {
  try {
    const { parser, content } = await checklistService.getParserScriptContent(req.params.id);
    res.json({ parser, content });
  } catch (err) {
    next(err);
  }
});
router.delete('/parsers/:id', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const out = await checklistService.deleteParserScript(req.params.id);
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.get('/', tplCtrl.listTemplates);
router.get('/:id', tplCtrl.getTemplate);
router.post(
  '/upload',
  requireRole('ADMIN'),
  upload.fields([
    { name: 'audit', maxCount: 1 },
    { name: 'pdf', maxCount: 1 },
  ]),
  tplCtrl.uploadTemplate
);
router.patch('/:id/pdf', requireRole('ADMIN'), upload.single('pdf'), async (req, res, next) => {
  try {
    const out = await checklistService.attachPdfToTemplate(req.params.id, req.file);
    res.json(out);
  } catch (err) {
    next(err);
  }
});
router.patch('/:id', requireRole('ADMIN'), tplCtrl.updateTemplate);
router.delete('/:id', requireRole('ADMIN'), tplCtrl.deleteTemplate);
router.post('/:id/cross-map', tplCtrl.crossMap);

router.post('/:id/ai/translate', async (req, res, next) => {
  try {
    const job = await enqueueAiJob(req.user.id, null, 'AI_TRANSLATE_TEMPLATE', {
      templateId: Number(req.params.id),
      force: Boolean(req.body?.force),
      providerPref: req.body?.provider_pref || 'shared',
    });
    res.status(202).json({ job });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/ai/cross-map-fallback', async (req, res, next) => {
  try {
    const targetId = Number(req.body.target_template_id);
    const baseMap = await crossMapTemplates(req.params.id, targetId);
    const unmapped = baseMap.mappings.filter((m) => m.target_id === null);
    if (unmapped.length === 0) {
      return res.json({ ...baseMap, ai_suggestions: [] });
    }
    const tgtRes = await query('SELECT id, stt, title FROM template_testcases WHERE template_id = $1', [targetId]);
    const aiOut = await executeMaskedAiCall({
      projectId: null,
      userId: req.user.id,
      promptKey: 'translate_audit',
      systemOverride:
        'Map cac testcase nguon chua khop sang danh sach testcase dich CIS. Tra ve JSON array: [{"source_stt":"...","target_stt":"...","reason":"..."}].',
      payloadObj: { unmapped: unmapped.slice(0, 15), targets: tgtRes.rows.slice(0, 60) },
    });
    res.json({
      ...baseMap,
      ai_suggestions: parseJsonSafely(aiOut.unmasked_response) || aiOut.unmasked_response,
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/testcases/:tcId', requireRole('ADMIN'), tplCtrl.updateTemplateTestcase);
router.delete('/:id/testcases/:tcId', requireRole('ADMIN'), tplCtrl.deleteTemplateTestcase);
router.patch('/testcases/:tcId/translation', tplCtrl.updateTranslation);
router.get('/testcases/:tcId/script', tplCtrl.getScript);

export default router;
