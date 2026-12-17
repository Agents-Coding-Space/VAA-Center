import { Router } from 'express';
import multer from 'multer';
import * as tplCtrl from '../controllers/templateController.js';
import { requireAuth, requireRole } from '../middlewares/auth.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

router.use(requireAuth);

router.get('/parsers', tplCtrl.listParsers);
router.post('/parsers', requireRole('ADMIN'), tplCtrl.createParser);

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
router.patch('/:id', requireRole('ADMIN'), tplCtrl.updateTemplate);
router.delete('/:id', requireRole('ADMIN'), tplCtrl.deleteTemplate);
router.post('/:id/cross-map', tplCtrl.crossMap);

router.patch('/testcases/:tcId/translation', tplCtrl.updateTranslation);
router.get('/testcases/:tcId/script', tplCtrl.getScript);

export default router;
