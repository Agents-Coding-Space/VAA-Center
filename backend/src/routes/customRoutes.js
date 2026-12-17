import { Router } from 'express';
import * as customCtrl from '../controllers/customController.js';
import { requireAuth } from '../middlewares/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', customCtrl.listCustom);
router.post('/', customCtrl.createCustom);
router.get('/:id', customCtrl.getCustom);
router.put('/:id/reorder', customCtrl.reorderCustom);
router.post('/:id/merge', customCtrl.mergeCustom);
router.get('/:id/bundle', customCtrl.downloadBundle);

export default router;
