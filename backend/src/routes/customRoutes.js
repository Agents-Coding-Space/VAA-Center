import { Router } from 'express';
import * as customCtrl from '../controllers/customController.js';
import * as customService from '../services/customChecklistService.js';
import { requireAuth } from '../middlewares/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', customCtrl.listCustom);
router.post('/', customCtrl.createCustom);
router.get('/:id', customCtrl.getCustom);
router.put('/:id/reorder', customCtrl.reorderCustom);
router.post('/:id/merge', customCtrl.mergeCustom);
router.get('/:id/bundle', customCtrl.downloadBundle);

router.post('/:id/categories', async (req, res, next) => {
  try {
    const detail = await customService.createCustomCategory(req.params.id, req.body, req.user);
    res.status(201).json(detail);
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/categories/:catId', async (req, res, next) => {
  try {
    const detail = await customService.updateCustomCategory(req.params.id, req.params.catId, req.body, req.user);
    res.json(detail);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/categories/:catId', async (req, res, next) => {
  try {
    const detail = await customService.deleteCustomCategory(req.params.id, req.params.catId, req.user);
    res.json(detail);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/items', async (req, res, next) => {
  try {
    const detail = await customService.addItemsToCustomChecklist(req.params.id, req.body, req.user);
    res.json(detail);
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/items/:tcId', async (req, res, next) => {
  try {
    const detail = await customService.updateCustomTestcaseItem(
      req.params.id,
      req.params.tcId,
      req.body,
      req.user
    );
    res.json(detail);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/items/:tcId', async (req, res, next) => {
  try {
    const detail = await customService.deleteCustomTestcaseItem(
      req.params.id,
      req.params.tcId,
      req.user
    );
    res.json(detail);
  } catch (err) {
    next(err);
  }
});

export default router;
