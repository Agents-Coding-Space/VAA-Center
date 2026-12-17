import crypto from 'node:crypto';
import { Router } from 'express';
import { requireAuth } from '../middlewares/auth.js';
import { query, createHttpError } from '../models/db.js';
import { sha256 } from '../utils/crypto.js';
import { handleMcpJsonRpc, ALL_MCP_TOOLS } from '../mcp/mcpServer.js';

const router = Router();

// JSON-RPC 2.0 MCP Gateway endpoint (/mcp)
router.post('/rpc', async (req, res) => {
  const header = req.headers.authorization || '';
  const rawToken = header.startsWith('Bearer ') ? header.slice(7).trim() : req.headers['x-mcp-token'] || '';
  const response = await handleMcpJsonRpc(rawToken, req.body);
  res.json(response);
});

// Management API for Settings UI (/api/mcp/*)
router.get('/tools', requireAuth, async (_req, res, next) => {
  try {
    const r = await query(`SELECT value_json FROM system_settings WHERE key = 'mcp_tools_enabled'`);
    res.json({ tools: ALL_MCP_TOOLS, enabled: r.rows[0]?.value_json || {} });
  } catch (err) {
    next(err);
  }
});

router.get('/tokens', requireAuth, async (req, res, next) => {
  try {
    const r = await query(
      `SELECT id, user_id, name, allowed_scopes, allowed_project_ids, is_active, created_at, last_used_at
       FROM mcp_tokens
       WHERE user_id = $1 OR $2 = 'ADMIN'
       ORDER BY created_at DESC`,
      [req.user.id, req.user.role]
    );
    res.json({ tokens: r.rows });
  } catch (err) {
    next(err);
  }
});

router.post('/tokens', requireAuth, async (req, res, next) => {
  try {
    const { name, allowed_scopes = ['read'], allowed_project_ids = [] } = req.body;
    if (!name) return next(createHttpError(400, 'Token name required', 'BAD_REQUEST'));
    const rawToken = `ncs_mcp_${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = sha256(rawToken);
    const ins = await query(
      `INSERT INTO mcp_tokens (user_id, name, token_hash, allowed_scopes, allowed_project_ids, is_active)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,TRUE)
       RETURNING id, user_id, name, allowed_scopes, allowed_project_ids, is_active, created_at`,
      [req.user.id, name, tokenHash, JSON.stringify(allowed_scopes), JSON.stringify(allowed_project_ids)]
    );
    res.status(201).json({ token: ins.rows[0], raw_token: rawToken });
  } catch (err) {
    next(err);
  }
});

router.delete('/tokens/:id', requireAuth, async (req, res, next) => {
  try {
    await query('DELETE FROM mcp_tokens WHERE id = $1 AND (user_id = $2 OR $3 = \'ADMIN\')', [
      req.params.id,
      req.user.id,
      req.user.role,
    ]);
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

router.get('/logs', requireAuth, async (req, res, next) => {
  try {
    const r = await query(
      `SELECT l.*, t.name AS token_name
       FROM mcp_access_logs l
       LEFT JOIN mcp_tokens t ON t.id = l.token_id
       WHERE l.user_id = $1 OR $2 = 'ADMIN'
       ORDER BY l.created_at DESC LIMIT 100`,
      [req.user.id, req.user.role]
    );
    res.json({ logs: r.rows });
  } catch (err) {
    next(err);
  }
});

export default router;
