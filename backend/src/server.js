import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createApp } from './app.js';
import { runMigrations } from './models/migrate.js';
import { runSeed } from './models/seed.js';
import { startJobWorker } from './workers/jobQueue.js';
import { registerAiJobHandlers } from './services/aiService.js';

const PORT = Number(process.env.PORT || 4000);
const STORAGE_ROOT = process.env.STORAGE_ROOT || '/app/storage';

async function bootstrap() {
  await fs.mkdir(path.join(STORAGE_ROOT, 'scripts'), { recursive: true });
  await fs.mkdir(path.join(STORAGE_ROOT, 'bundles'), { recursive: true });
  await fs.mkdir(path.join(STORAGE_ROOT, 'projects'), { recursive: true });
  await fs.mkdir(path.join(STORAGE_ROOT, 'logos'), { recursive: true });

  await runMigrations();
  await runSeed();
  registerAiJobHandlers();
  startJobWorker();

  const app = createApp();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[VA-Audit Center] Backend listening on port ${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('[VA-Audit Center] Fatal bootstrap error:', err);
  process.exit(1);
});
