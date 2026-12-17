import { pool, query, createHttpError } from '../models/db.js';

const handlers = new Map();
const activeControllers = new Map();
let timer = null;
let isPolling = false;

export const JOB_TYPE_LABELS = {
  AI_EXEC_SUMMARY: 'AI Tóm tắt điều hành',
  AI_TRANSLATE_VA: 'AI Dịch nhóm VA',
  AI_TRANSLATE_AUDIT: 'AI Tóm tắt Audit',
  AI_TRANSLATE_TEMPLATE: 'AI Việt hóa Template',
  AI_SUGGEST_VA_GROUP: 'AI Gợi ý nhóm VA',
};

class JobControlError extends Error {
  constructor(code) {
    super(code === 'JOB_CANCELLED' ? 'Tác vụ đã bị hủy bởi người dùng' : 'Tác vụ đã tạm dừng');
    this.code = code;
  }
}

export function registerJobHandler(jobType, fn) {
  handlers.set(jobType, fn);
}

export async function enqueueJob({ userId, projectId = null, jobType, payload = {}, label = '' }) {
  const finalLabel = label || JOB_TYPE_LABELS[jobType] || jobType;
  const res = await query(
    `INSERT INTO background_jobs (user_id, project_id, job_type, label, payload_json, status, progress, progress_text)
     VALUES ($1, $2, $3, $4, $5::jsonb, 'QUEUED', 0, 'Đang trong hàng đợi...')
     RETURNING *`,
    [userId || null, projectId, jobType, finalLabel, JSON.stringify(payload)]
  );
  return res.rows[0];
}

export async function updateJobProgress(jobId, progress, progressText = undefined) {
  const pct = Math.max(0, Math.min(100, Math.round(progress)));
  if (progressText !== undefined) {
    await query(
      `UPDATE background_jobs SET progress = $1, progress_text = $2 WHERE id = $3 AND status IN ('QUEUED', 'RUNNING')`,
      [pct, progressText, jobId]
    );
  } else {
    await query(
      `UPDATE background_jobs SET progress = $1 WHERE id = $2 AND status IN ('QUEUED', 'RUNNING')`,
      [pct, jobId]
    );
  }
}

export async function pauseJob(jobId, user) {
  const existing = await query('SELECT * FROM background_jobs WHERE id = $1', [jobId]);
  if (existing.rows.length === 0) throw createHttpError(404, 'Job not found', 'NOT_FOUND');
  const job = existing.rows[0];
  if (user && user.role !== 'ADMIN' && job.user_id && job.user_id !== user.id) {
    throw createHttpError(403, 'Forbidden', 'FORBIDDEN');
  }
  if (!['QUEUED', 'RUNNING'].includes(job.status)) {
    throw createHttpError(400, `Cannot pause job in status ${job.status}`, 'INVALID_STATE');
  }
  const upd = await query(
    `UPDATE background_jobs
     SET status = 'PAUSED', progress_text = 'Đã tạm dừng'
     WHERE id = $1 RETURNING *`,
    [jobId]
  );
  return upd.rows[0];
}

export async function resumeJob(jobId, user) {
  const existing = await query('SELECT * FROM background_jobs WHERE id = $1', [jobId]);
  if (existing.rows.length === 0) throw createHttpError(404, 'Job not found', 'NOT_FOUND');
  const job = existing.rows[0];
  if (user && user.role !== 'ADMIN' && job.user_id && job.user_id !== user.id) {
    throw createHttpError(403, 'Forbidden', 'FORBIDDEN');
  }
  if (job.status !== 'PAUSED') {
    throw createHttpError(400, `Cannot resume job in status ${job.status}`, 'INVALID_STATE');
  }
  const upd = await query(
    `UPDATE background_jobs
     SET status = 'QUEUED', finished_at = NULL, progress_text = 'Đang chờ tiếp tục...'
     WHERE id = $1 RETURNING *`,
    [jobId]
  );
  setImmediate(() => {
    processNextJob().catch((err) => console.error('[JobQueue] Resume wakeup error:', err.message));
  });
  return upd.rows[0];
}

export async function cancelJob(jobId, user) {
  const existing = await query('SELECT * FROM background_jobs WHERE id = $1', [jobId]);
  if (existing.rows.length === 0) throw createHttpError(404, 'Job not found', 'NOT_FOUND');
  const job = existing.rows[0];
  if (user && user.role !== 'ADMIN' && job.user_id && job.user_id !== user.id) {
    throw createHttpError(403, 'Forbidden', 'FORBIDDEN');
  }
  if (!['QUEUED', 'RUNNING', 'PAUSED'].includes(job.status)) {
    throw createHttpError(400, `Cannot cancel job in status ${job.status}`, 'INVALID_STATE');
  }
  const upd = await query(
    `UPDATE background_jobs
     SET status = 'CANCELLED', progress_text = 'Đã hủy bởi người dùng', finished_at = NOW()
     WHERE id = $1 RETURNING *`,
    [jobId]
  );
  const ctrl = activeControllers.get(Number(jobId));
  if (ctrl) {
    ctrl.abort(new JobControlError('JOB_CANCELLED'));
  }
  return upd.rows[0];
}

async function checkJobControl(jobId, signal) {
  if (signal?.aborted) {
    throw new JobControlError('JOB_CANCELLED');
  }
  const r = await query('SELECT status FROM background_jobs WHERE id = $1', [jobId]);
  const st = r.rows[0]?.status;
  if (st === 'CANCELLED') {
    throw new JobControlError('JOB_CANCELLED');
  }
  if (st === 'PAUSED') {
    throw new JobControlError('JOB_PAUSED');
  }
}

async function processNextJob() {
  if (isPolling) return;
  isPolling = true;
  const client = await pool.connect();
  let job = null;
  try {
    await client.query('BEGIN');
    const pick = await client.query(
      `SELECT * FROM background_jobs
       WHERE status = 'QUEUED'
       ORDER BY created_at ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`
    );
    if (pick.rows.length > 0) {
      job = pick.rows[0];
      await client.query(
        `UPDATE background_jobs
         SET status = 'RUNNING',
             started_at = COALESCE(started_at, NOW()),
             progress = GREATEST(progress, 5),
             progress_text = COALESCE(NULLIF(progress_text, 'Đang trong hàng đợi...'), 'Đang xử lý...')
         WHERE id = $1`,
        [job.id]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[JobQueue] Claim failed:', err.message);
  } finally {
    client.release();
  }

  if (job) {
    const handler = handlers.get(job.job_type);
    const controller = new AbortController();
    activeControllers.set(job.id, controller);
    const ctx = {
      signal: controller.signal,
      checkControl: () => checkJobControl(job.id, controller.signal),
    };

    try {
      if (!handler) {
        throw new Error(`No handler registered for job type: ${job.job_type}`);
      }
      await ctx.checkControl();
      const result = await handler(
        job,
        (p, text) => updateJobProgress(job.id, p, text),
        ctx
      );
      await ctx.checkControl();
      await query(
        `UPDATE background_jobs
         SET status = 'DONE', progress = 100, progress_text = 'Hoàn thành', result_json = $1::jsonb, finished_at = NOW()
         WHERE id = $2 AND status = 'RUNNING'`,
        [JSON.stringify(result ?? {}), job.id]
      );
    } catch (err) {
      const cur = await query('SELECT status FROM background_jobs WHERE id = $1', [job.id]);
      const curStatus = cur.rows[0]?.status;
      if (err?.code === 'JOB_CANCELLED' || controller.signal.aborted || curStatus === 'CANCELLED') {
        await query(
          `UPDATE background_jobs
           SET status = 'CANCELLED', progress_text = 'Đã hủy bởi người dùng', finished_at = COALESCE(finished_at, NOW())
           WHERE id = $1`,
          [job.id]
        );
      } else if (err?.code === 'JOB_PAUSED' || curStatus === 'PAUSED') {
        await query(
          `UPDATE background_jobs
           SET status = 'PAUSED', progress_text = 'Đã tạm dừng'
           WHERE id = $1`,
          [job.id]
        );
      } else {
        await query(
          `UPDATE background_jobs
           SET status = 'FAILED', error_message = $1, progress_text = 'Lỗi thực thi', finished_at = NOW()
           WHERE id = $2`,
          [err?.message || 'Job failed', job.id]
        );
      }
    } finally {
      activeControllers.delete(job.id);
    }
  }
  isPolling = false;
}

export function startJobWorker() {
  if (timer) return;
  const interval = Number(process.env.JOB_POLL_INTERVAL_MS || 800);
  timer = setInterval(() => {
    processNextJob().catch((err) => console.error('[JobQueue] Worker loop error:', err.message));
  }, interval);
}

export function stopJobWorker() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
