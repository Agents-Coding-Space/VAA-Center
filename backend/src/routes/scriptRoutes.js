import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.js';
import * as scriptStudio from '../services/scriptStudioService.js';

const router = Router();
router.use(requireAuth);

router.post('/preview', async (req, res, next) => {
  try {
    const result = await scriptStudio.previewChecklistScripts(req.body, req.user);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/download', async (req, res, next) => {
  try {
    const { contentType, fileName, buffer } = await scriptStudio.createDownloadArchive(req.body);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

router.post('/ai-assist', async (req, res, next) => {
  try {
    const out = await scriptStudio.aiAssistGenerateScript({
      os_type: req.body.os_type,
      testcase: req.body.testcase,
      userId: req.user.id,
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

export default router;
