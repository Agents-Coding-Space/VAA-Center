import express from 'express';
import cors from 'cors';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import authRoutes from './routes/authRoutes.js';
import templateRoutes from './routes/templateRoutes.js';
import customRoutes from './routes/customRoutes.js';
import projectRoutes from './routes/projectRoutes.js';
import maskRoutes from './routes/maskRoutes.js';
import aiRoutes from './routes/aiRoutes.js';
import settingsRoutes from './routes/settingsRoutes.js';
import knowledgeRoutes from './routes/knowledgeRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import masterRoutes from './routes/masterRoutes.js';
import scriptRoutes from './routes/scriptRoutes.js';
import mcpRoutes from './routes/mcpRoutes.js';
import jobRoutes from './routes/jobRoutes.js';
import { handleMcpJsonRpc } from './mcp/mcpServer.js';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORAGE_ROOT = process.env.STORAGE_ROOT || '/app/storage';

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '25mb' }));
  app.use(express.urlencoded({ extended: true, limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'va-audit-center-backend' });
  });

  app.get('/api/settings/logo/:theme', async (req, res, next) => {
    try {
      const theme = req.params.theme === 'dark' ? 'dark' : 'light';
      const customPath = path.join(STORAGE_ROOT, 'logos', `logo_${theme}.svg`);
      try {
        const customBuf = await fs.readFile(customPath);
        res.setHeader('Content-Type', 'image/svg+xml');
        return res.send(customBuf);
      } catch {
        const defaultName = theme === 'dark' ? 'Logo_NCS_NEN_DEN.svg' : 'NCS_Logo_NEN_TRANG.svg';
        const defaultPath = path.join(__dirname, 'assets', defaultName);
        const buf = await fs.readFile(defaultPath);
        res.setHeader('Content-Type', 'image/svg+xml');
        return res.send(buf);
      }
    } catch (err) {
      next(err);
    }
  });

  // Direct MCP JSON-RPC endpoint
  app.post('/mcp', async (req, res) => {
    const header = req.headers.authorization || '';
    const rawToken = header.startsWith('Bearer ') ? header.slice(7).trim() : req.headers['x-mcp-token'] || '';
    const response = await handleMcpJsonRpc(rawToken, req.body);
    res.json(response);
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/templates', templateRoutes);
  app.use('/api/custom-checklists', customRoutes);
  app.use('/api/scripts', scriptRoutes);
  app.use('/api/projects', projectRoutes);
  app.use('/api/projects', masterRoutes);
  app.use('/api/projects', maskRoutes);
  app.use('/api/projects', aiRoutes);
  app.use('/api/projects', reportRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use('/api/knowledge', knowledgeRoutes);
  app.use('/api/mcp', mcpRoutes);
  app.use('/api/jobs', jobRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
