import { pool, query } from '../models/db.js';

const handlers = new Map();
let timer = null;
let isPolling = false;

export function registerJobHandler(jobType, fn) {
  handlers.set(jobType, fn);
}

export async function enqueueJob({ userId, projectId = null, jobType, payload = {} }) {
  const res = await query(
    `INSERT INTO background_jobs (user_id, project_id, job_type, payload_json, status, progress)
     VALUES ($1, $2, $3, $4::jsonb, 'QUEUED', 0)
     RETURNING *`,
    [userId || null, projectId, jobType, JSON.stringify(payload)]
  );
  return res.rows[0];
}

export async function updateJobProgress(jobId, progress) {
  await query('UPDATE background_jobs SET progress = $1 WHERE id = $2', [
    Math.max(0, Math.min(100, Math.round(progress))),
    jobId,
  ]);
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
        `UPDATE background_jobs SET status = 'RUNNING', progress = 5 WHERE id = $1`,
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
    try {
      if (!handler) {
        throw new Error(`No handler registered for job type: ${job.job_type}`);
      }
      const result = await handler(job, (p) => updateJobProgress(job.id, p));
      await query(
        `UPDATE background_jobs
         SET status = 'DONE', progress = 100, result_json = $1::jsonb, finished_at = NOW()
         WHERE id = $2`,
        [JSON.stringify(result ?? {}), job.id]
      );
    } catch (err) {
      await query(
        `UPDATE background_jobs
         SET status = 'FAILED', error_message = $1, finished_at = NOW()
         WHERE id = $2`,
        [err.message || 'Job failed', job.id]
      );
    }
  }
  isPolling = false;
}

export function startJobWorker() {
  if (timer) return;
  const interval = Number(process.env.JOB_POLL_INTERVAL_MS || 1000);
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
