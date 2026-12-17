import { Router } from 'express';
import { query, createHttpError } from '../models/db.js';
import { pauseJob, resumeJob, cancelJob, JOB_TYPE_LABELS } from '../workers/jobQueue.js';
import { requireAuth } from '../middlewares/auth.js';

const router = Router();
router.use(requireAuth);

function formatJobRow(r) {
  return {
    ...r,
    label: r.label || JOB_TYPE_LABELS[r.job_type] || r.job_type,
    progress_percent: r.progress ?? 0,
  };
}

router.get('/', async (req, res, next) => {
  try {
    const limit = Math.min(100, Number(req.query.limit || 30));
    const r = await query(
      `SELECT j.id, j.user_id, j.project_id, p.code AS project_code, p.name AS project_name,
              j.job_type, j.label, j.status, j.progress, j.progress_text,
              j.result_json, j.error_message, j.created_at, j.started_at, j.finished_at
       FROM background_jobs j
       LEFT JOIN projects p ON p.id = j.project_id
       WHERE j.user_id = $1 OR $2 = 'ADMIN'
       ORDER BY j.created_at DESC
       LIMIT $3`,
      [req.user.id, req.user.role, limit]
    );
    res.json({ jobs: r.rows.map(formatJobRow) });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const r = await query(
      `SELECT j.*, p.code AS project_code, p.name AS project_name
       FROM background_jobs j
       LEFT JOIN projects p ON p.id = j.project_id
       WHERE j.id = $1`,
      [req.params.id]
    );
    if (r.rows.length === 0) {
      return next(createHttpError(404, 'Job not found', 'NOT_FOUND'));
    }
    res.json({ job: formatJobRow(r.rows[0]) });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/pause', async (req, res, next) => {
  try {
    const job = await pauseJob(req.params.id, req.user);
    res.json({ job: formatJobRow(job) });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/resume', async (req, res, next) => {
  try {
    const job = await resumeJob(req.params.id, req.user);
    res.json({ job: formatJobRow(job) });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/cancel', async (req, res, next) => {
  try {
    const job = await cancelJob(req.params.id, req.user);
    res.json({ job: formatJobRow(job) });
  } catch (err) {
    next(err);
  }
});

export default router;
