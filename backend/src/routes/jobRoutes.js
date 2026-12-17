import { Router } from 'express';
import { query, createHttpError } from '../models/db.js';
import { requireAuth } from '../middlewares/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const limit = Math.min(100, Number(req.query.limit || 30));
    const r = await query(
      `SELECT id, user_id, project_id, job_type, status, progress, result_json, error_message, created_at, finished_at
       FROM background_jobs
       WHERE user_id = $1 OR $2 = 'ADMIN'
       ORDER BY created_at DESC LIMIT $3`,
      [req.user.id, req.user.role, limit]
    );
    res.json({ jobs: r.rows });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const r = await query('SELECT * FROM background_jobs WHERE id = $1', [req.params.id]);
    if (r.rows.length === 0) {
      return next(createHttpError(404, 'Job not found', 'NOT_FOUND'));
    }
    res.json({ job: r.rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
