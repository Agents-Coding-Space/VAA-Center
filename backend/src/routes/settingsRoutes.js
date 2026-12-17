import { Router } from 'express';
import multer from 'multer';
import { requireAuth, requireRole } from '../middlewares/auth.js';
import * as settingsService from '../services/settingsService.js';
import { testAiConnection } from '../services/aiService.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

router.use(requireAuth);

router.get('/', async (_req, res, next) => {
  try {
    const settings = await settingsService.getAllSettings();
    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

router.patch('/', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const { key, value } = req.body;
    const settings = await settingsService.updateSystemSetting(key, value, req.user.id);
    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

router.post('/ai/test', async (req, res, next) => {
  try {
    const result = await testAiConnection(req.user.id, req.body || {});
    res.status(result.ok ? 200 : 502).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/prompts/reset', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const settings = await settingsService.resetDefaultPrompts(req.user.id);
    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

router.get('/secrets', async (req, res, next) => {
  try {
    const secrets = await settingsService.listUserSecrets(req.user.id);
    res.json({ secrets });
  } catch (err) {
    next(err);
  }
});

router.post('/secrets', async (req, res, next) => {
  try {
    const secret = await settingsService.upsertUserSecret(req.user.id, req.body);
    res.json({ secret });
  } catch (err) {
    next(err);
  }
});

router.post('/logos/:theme', requireRole('ADMIN'), upload.single('logo'), async (req, res, next) => {
  try {
    const out = await settingsService.saveLogoFile(req.params.theme, req.file.buffer);
    res.json(out);
  } catch (err) {
    next(err);
  }
});

export default router;
