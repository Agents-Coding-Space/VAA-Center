import { Router } from 'express';
import multer from 'multer';
import * as masterService from '../services/masterService.js';
import { requireAuth } from '../middlewares/auth.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

router.use(requireAuth);

router.get('/:id/master/info', async (req, res, next) => {
  try {
    const out = await masterService.getMasterInfo(req.params.id);
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.put('/:id/master/info', async (req, res, next) => {
  try {
    const out = await masterService.updateMasterInfo(req.params.id, req.body);
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/master/assets', async (req, res, next) => {
  try {
    const assets = await masterService.listMasterAssets(req.params.id);
    res.json({ assets });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/master/assets', async (req, res, next) => {
  try {
    const asset = await masterService.createMasterAsset(req.params.id, req.body);
    res.status(201).json({ asset });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/master/assets/bulk', async (req, res, next) => {
  try {
    const assets = await masterService.bulkAddMasterAssets(req.params.id, req.body.rows);
    res.status(201).json({ assets });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/master/assets/:rowId', async (req, res, next) => {
  try {
    const asset = await masterService.updateMasterAsset(req.params.id, req.params.rowId, req.body);
    res.json({ asset });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/master/assets/:rowId', async (req, res, next) => {
  try {
    const out = await masterService.deleteMasterAsset(req.params.id, req.params.rowId);
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/master/import-xlsx', upload.single('master'), async (req, res, next) => {
  try {
    const file = req.file;
    const out = await masterService.importMasterXlsx(req.params.id, file);
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/master/reconcile', async (req, res, next) => {
  try {
    const out = await masterService.reconcileMasterAssets(req.params.id);
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/master/add-unmatched', async (req, res, next) => {
  try {
    const out = await masterService.addUnmatchedHostsToMaster(req.params.id, req.body);
    res.json(out);
  } catch (err) {
    next(err);
  }
});

export default router;
