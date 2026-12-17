import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs/promises';
import path from 'node:path';
import { requireAuth, ensureProjectAccess } from '../middlewares/auth.js';
import * as reportService from '../services/reportService.js';
import { query, createHttpError } from '../models/db.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
const STORAGE_ROOT = process.env.STORAGE_ROOT || '/app/storage';

router.use(requireAuth);

router.get('/:id/reports', ensureProjectAccess, async (req, res, next) => {
  try {
    const r = await query(
      'SELECT * FROM project_reports WHERE project_id = $1 ORDER BY created_at DESC',
      [req.params.id]
    );
    res.json({ reports: r.rows });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/reports/presets', ensureProjectAccess, async (req, res, next) => {
  try {
    const presets = await reportService.getUserDocxPresets(req.user.id);
    res.json({ presets, default_columns: reportService.DEFAULT_DOCX_COLUMNS });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/reports/presets', ensureProjectAccess, async (req, res, next) => {
  try {
    const presets = await reportService.saveUserDocxPresets(req.user.id, req.body.presets);
    res.json({ presets });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/reports/export-docx', ensureProjectAccess, async (req, res, next) => {
  try {
    const { file_name, buffer } = await reportService.generateDocxReport(
      Number(req.params.id),
      req.body.columns,
      req.user.id
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${file_name}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/reports/export-xlsx', ensureProjectAccess, async (req, res, next) => {
  try {
    const { file_name, buffer } = await reportService.generateXlsxReport(
      Number(req.params.id),
      req.user.id,
      req.body?.columns
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${file_name}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/reports/sync', ensureProjectAccess, upload.single('report'), async (req, res, next) => {
  try {
    const out = await reportService.reverseSyncReport(Number(req.params.id), req.file, req.user.id);
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/reports/:reportId/download', ensureProjectAccess, async (req, res, next) => {
  try {
    const r = await query(
      'SELECT * FROM project_reports WHERE id = $1 AND project_id = $2',
      [req.params.reportId, req.params.id]
    );
    if (r.rows.length === 0) return next(createHttpError(404, 'Report not found', 'NOT_FOUND'));
    const abs = path.join(STORAGE_ROOT, r.rows[0].file_path);
    const buf = await fs.readFile(abs);
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(abs)}"`);
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

export default router;
