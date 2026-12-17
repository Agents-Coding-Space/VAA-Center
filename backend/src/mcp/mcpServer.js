import { query, createHttpError } from '../models/db.js';
import { sha256 } from '../utils/crypto.js';
import { maskPayloadForProject, runLeakCheck } from '../services/maskService.js';
import { getProjectOverview } from '../services/projectService.js';

const READ_TOOLS = [
  'list_allowed_projects',
  'get_project_overview',
  'list_va_groups',
  'list_audit_results',
  'search_checklist_library',
  'list_pending_review_items',
];

const DRAFT_TOOLS = [
  'submit_translation_draft',
  'submit_va_group_draft',
  'submit_summary_draft',
];

export const ALL_MCP_TOOLS = [
  {
    name: 'list_allowed_projects',
    description: 'List projects accessible by this MCP token (customer names masked).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_project_overview',
    description: 'Get masked VA & Audit summary statistics for a project.',
    inputSchema: { type: 'object', properties: { project_id: { type: 'integer' } }, required: ['project_id'] },
  },
  {
    name: 'list_va_groups',
    description: 'List grouped VA findings with Crit/High/Med/Low counts (masked).',
    inputSchema: { type: 'object', properties: { project_id: { type: 'integer' } }, required: ['project_id'] },
  },
  {
    name: 'list_audit_results',
    description: 'List Audit results filtered by status (masked).',
    inputSchema: {
      type: 'object',
      properties: { project_id: { type: 'integer' }, status: { type: 'string' } },
      required: ['project_id'],
    },
  },
  {
    name: 'search_checklist_library',
    description: 'Search Template/Custom Checklist and Vietnamese translations.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
  },
  {
    name: 'list_pending_review_items',
    description: 'List Specific/Other VA groups or untranslated testcases (masked).',
    inputSchema: { type: 'object', properties: { project_id: { type: 'integer' } }, required: ['project_id'] },
  },
  {
    name: 'submit_translation_draft',
    description: 'Submit a Vietnamese translation draft to the approval queue.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'integer' },
        testcase_id: { type: 'integer' },
        title_vi: { type: 'string' },
        description_vi: { type: 'string' },
        solution_vi: { type: 'string' },
      },
      required: ['testcase_id', 'title_vi'],
    },
  },
  {
    name: 'submit_va_group_draft',
    description: 'Submit a VA group classification/translation draft to the approval queue.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'integer' },
        group_id: { type: 'integer' },
        product: { type: 'string' },
        action_type: { type: 'string' },
        title_vi: { type: 'string' },
      },
      required: ['project_id', 'group_id', 'title_vi'],
    },
  },
  {
    name: 'submit_summary_draft',
    description: 'Submit an Executive Summary draft to the project approval queue.',
    inputSchema: {
      type: 'object',
      properties: { project_id: { type: 'integer' }, summary: { type: 'string' } },
      required: ['project_id', 'summary'],
    },
  },
];

async function logMcpCall({ tokenId, userId, toolName, projectId, status, leakedBlocked = false, details = '' }) {
  await query(
    `INSERT INTO mcp_access_logs (token_id, user_id, tool_name, project_id, status, leaked_blocked, details)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [tokenId || null, userId || null, toolName, projectId || null, status, leakedBlocked, details]
  ).catch(() => {});
}

async function authenticateMcpToken(rawToken) {
  if (!rawToken) throw createHttpError(401, 'MCP Bearer token required', 'UNAUTHORIZED');
  const hash = sha256(rawToken);
  const res = await query(
    `SELECT t.*, u.role FROM mcp_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = $1`,
    [hash]
  );
  if (res.rows.length === 0 || !res.rows[0].is_active) {
    throw createHttpError(401, 'Invalid or inactive MCP token', 'UNAUTHORIZED');
  }
  await query('UPDATE mcp_tokens SET last_used_at = NOW() WHERE id = $1', [res.rows[0].id]);
  return res.rows[0];
}

function assertProjectInScope(tokenRow, projectId) {
  const allowed = Array.isArray(tokenRow.allowed_project_ids) ? tokenRow.allowed_project_ids : [];
  if (allowed.length > 0 && !allowed.map(Number).includes(Number(projectId))) {
    throw createHttpError(403, `Project ${projectId} is outside MCP token scope`, 'FORBIDDEN');
  }
}

async function getEnabledToolsMap() {
  const r = await query(`SELECT value_json FROM system_settings WHERE key = 'mcp_tools_enabled'`);
  return r.rows[0]?.value_json || {};
}

async function maskAndVerifyForMcp(tokenRow, toolName, projectId, payload) {
  if (!projectId) return payload;
  const masked = await maskPayloadForProject(projectId, payload);
  const leak = await runLeakCheck(projectId, masked);
  if (!leak.passed) {
    await logMcpCall({
      tokenId: tokenRow.id,
      userId: tokenRow.user_id,
      toolName,
      projectId,
      status: 'LEAK_BLOCKED',
      leakedBlocked: true,
      details: JSON.stringify(leak.leaks),
    });
    throw createHttpError(403, 'MCP Gateway blocked response due to unmasked leak check failure', 'LEAK_BLOCKED');
  }
  return masked;
}

export async function handleMcpJsonRpc(rawToken, rpcBody) {
  const { id = null, method, params = {} } = rpcBody || {};
  let tokenRow = null;
  try {
    tokenRow = await authenticateMcpToken(rawToken);
  } catch (err) {
    await logMcpCall({ toolName: method || 'auth', status: 'DENIED_AUTH', details: err.message });
    return { jsonrpc: '2.0', id, error: { code: -32001, message: err.message } };
  }

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'va-audit-center-mcp', version: '1.0.0' },
      },
    };
  }

  if (method === 'tools/list') {
    const enabledMap = await getEnabledToolsMap();
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: ALL_MCP_TOOLS.filter((t) => enabledMap[t.name] !== false),
      },
    };
  }

  if (method !== 'tools/call') {
    await logMcpCall({ tokenId: tokenRow.id, userId: tokenRow.user_id, toolName: String(method), status: 'DENIED_METHOD' });
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not allowed: ${method}` } };
  }

  const toolName = params.name;
  const args = params.arguments || {};
  const projectId = args.project_id ? Number(args.project_id) : null;

  // Hard-deny unknown or forbidden tools (raw files, secrets, delete, overwrite)
  if (!READ_TOOLS.includes(toolName) && !DRAFT_TOOLS.includes(toolName)) {
    await logMcpCall({
      tokenId: tokenRow.id,
      userId: tokenRow.user_id,
      toolName: String(toolName),
      projectId,
      status: 'DENIED_FORBIDDEN',
      details: 'Tool is outside the 9 sanctioned MCP tools',
    });
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Forbidden or unknown MCP tool: ${toolName}` } };
  }

  const enabledMap = await getEnabledToolsMap();
  if (enabledMap[toolName] === false) {
    await logMcpCall({
      tokenId: tokenRow.id,
      userId: tokenRow.user_id,
      toolName,
      projectId,
      status: 'DENIED_DISABLED',
      details: 'Tool is disabled in system settings',
    });
    return { jsonrpc: '2.0', id, error: { code: -32003, message: `MCP tool '${toolName}' is disabled` } };
  }

  const scopes = Array.isArray(tokenRow.allowed_scopes) ? tokenRow.allowed_scopes : ['read'];
  if (DRAFT_TOOLS.includes(toolName) && !scopes.includes('draft')) {
    await logMcpCall({
      tokenId: tokenRow.id,
      userId: tokenRow.user_id,
      toolName,
      projectId,
      status: 'DENIED_SCOPE',
      details: 'Token lacks draft scope',
    });
    return { jsonrpc: '2.0', id, error: { code: -32003, message: 'Token lacks draft scope' } };
  }

  try {
    let resultData;

    if (toolName === 'list_allowed_projects') {
      const allowedIds = Array.isArray(tokenRow.allowed_project_ids) ? tokenRow.allowed_project_ids : [];
      const pRes = await query(
        allowedIds.length > 0
          ? `SELECT id, code, name, customer_name, visibility FROM projects WHERE id = ANY($1::int[]) ORDER BY id DESC`
          : `SELECT id, code, name, customer_name, visibility FROM projects WHERE visibility = 'TEAM' OR created_by = $1 ORDER BY id DESC`,
        allowedIds.length > 0 ? [allowedIds.map(Number)] : [tokenRow.user_id]
      );
      const maskedProjects = [];
      for (const p of pRes.rows) {
        maskedProjects.push(await maskAndVerifyForMcp(tokenRow, toolName, p.id, p));
      }
      resultData = { projects: maskedProjects };
    } else if (toolName === 'get_project_overview') {
      assertProjectInScope(tokenRow, projectId);
      const ov = await getProjectOverview(projectId);
      // Never expose file paths or raw host details unmasked
      const safeOv = {
        project: { id: ov.project.id, code: ov.project.code, name: ov.project.name, customer_name: ov.project.customer_name },
        host_count: ov.hosts.length,
        hosts: ov.hosts.map((h) => ({ id: h.id, hostname: h.hostname, ip: h.ip, os_family: h.os_family, virt_platform: h.virt_platform })),
        audit_summary: ov.audit_summary,
        va_group_count: ov.va_groups.length,
      };
      resultData = await maskAndVerifyForMcp(tokenRow, toolName, projectId, safeOv);
    } else if (toolName === 'list_va_groups') {
      assertProjectInScope(tokenRow, projectId);
      const gRes = await query(
        `SELECT id, group_key, product, action_type, title_vi, max_severity, max_cvss, count_crit, count_high, count_med, count_low, is_verified
         FROM project_va_groups WHERE project_id = $1 ORDER BY max_severity DESC`,
        [projectId]
      );
      resultData = await maskAndVerifyForMcp(tokenRow, toolName, projectId, { groups: gRes.rows });
    } else if (toolName === 'list_audit_results') {
      assertProjectInScope(tokenRow, projectId);
      const paramsArr = [projectId];
      let filter = '';
      if (args.status) {
        paramsArr.push(args.status);
        filter = 'AND ar.status = $2';
      }
      const rRes = await query(
        `SELECT ar.id, ar.stt, ar.title, ar.status, ar.actual_value, h.hostname, h.ip
         FROM project_audit_results ar
         JOIN project_audit_runs r ON r.id = ar.run_id
         JOIN project_hosts h ON h.id = r.host_id
         WHERE r.project_id = $1 ${filter}
         ORDER BY ar.id LIMIT 100`,
        paramsArr
      );
      resultData = await maskAndVerifyForMcp(tokenRow, toolName, projectId, { results: rRes.rows });
    } else if (toolName === 'search_checklist_library') {
      const qStr = `%${String(args.query || '').trim()}%`;
      const libRes = await query(
        `SELECT tc.id, tc.stt, tc.title, tc.check_type, tc.is_manual, tr.title_vi, tr.solution_vi
         FROM template_testcases tc
         LEFT JOIN testcase_translations tr ON tr.testcase_id = tc.id AND tr.lang = 'vi'
         WHERE tc.stt ILIKE $1 OR tc.title ILIKE $1 OR COALESCE(tr.title_vi,'') ILIKE $1
         LIMIT 30`,
        [qStr]
      );
      resultData = { items: libRes.rows };
    } else if (toolName === 'list_pending_review_items') {
      assertProjectInScope(tokenRow, projectId);
      const [vaPending, tcPending] = await Promise.all([
        query(
          `SELECT id, product, action_type, title_vi FROM project_va_groups
           WHERE project_id = $1 AND (product = 'Khác' OR action_type = 'Specific' OR is_verified = FALSE)`,
          [projectId]
        ),
        query(
          `SELECT tc.id, tc.stt, tc.title FROM template_testcases tc
           LEFT JOIN testcase_translations tr ON tr.testcase_id = tc.id AND tr.lang = 'vi'
           WHERE tr.id IS NULL LIMIT 25`
        ),
      ]);
      resultData = await maskAndVerifyForMcp(tokenRow, toolName, projectId, {
        pending_va_groups: vaPending.rows,
        untranslated_testcases: tcPending.rows,
      });
    } else if (toolName === 'submit_translation_draft') {
      if (projectId) assertProjectInScope(tokenRow, projectId);
      const ins = await query(
        `INSERT INTO mcp_drafts (project_id, draft_type, target_id, payload_json, status, submitted_by_token_id)
         VALUES ($1, 'TRANSLATION', $2, $3::jsonb, 'PENDING', $4) RETURNING id, status, draft_type`,
        [
          projectId,
          Number(args.testcase_id),
          JSON.stringify({
            title_vi: args.title_vi,
            description_vi: args.description_vi || '',
            solution_vi: args.solution_vi || '',
          }),
          tokenRow.id,
        ]
      );
      resultData = { draft: ins.rows[0], message: 'Queued for web approval' };
    } else if (toolName === 'submit_va_group_draft') {
      assertProjectInScope(tokenRow, projectId);
      const ins = await query(
        `INSERT INTO mcp_drafts (project_id, draft_type, target_id, payload_json, status, submitted_by_token_id)
         VALUES ($1, 'VA_GROUP', $2, $3::jsonb, 'PENDING', $4) RETURNING id, status, draft_type`,
        [
          projectId,
          Number(args.group_id),
          JSON.stringify({
            product: args.product || null,
            action_type: args.action_type || null,
            title_vi: args.title_vi,
          }),
          tokenRow.id,
        ]
      );
      resultData = { draft: ins.rows[0], message: 'Queued for web approval' };
    } else if (toolName === 'submit_summary_draft') {
      assertProjectInScope(tokenRow, projectId);
      const ins = await query(
        `INSERT INTO mcp_drafts (project_id, draft_type, target_id, payload_json, status, submitted_by_token_id)
         VALUES ($1, 'EXEC_SUMMARY', $1, $2::jsonb, 'PENDING', $3) RETURNING id, status, draft_type`,
        [projectId, JSON.stringify({ summary: args.summary }), tokenRow.id]
      );
      resultData = { draft: ins.rows[0], message: 'Queued for web approval' };
    }

    await logMcpCall({
      tokenId: tokenRow.id,
      userId: tokenRow.user_id,
      toolName,
      projectId,
      status: 'ALLOWED',
    });

    return {
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify(resultData) }],
        structuredContent: resultData,
      },
    };
  } catch (err) {
    await logMcpCall({
      tokenId: tokenRow.id,
      userId: tokenRow.user_id,
      toolName,
      projectId,
      status: err.code || 'ERROR',
      details: err.message,
    });
    return {
      jsonrpc: '2.0',
      id,
      error: { code: err.status === 403 ? -32003 : -32000, message: err.message },
    };
  }
}
