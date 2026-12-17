import { query, createHttpError } from '../models/db.js';
import { maskPayloadForProject, unmaskPayloadForProject, runLeakCheck } from './maskService.js';
import { resolveAiConfigForUser } from './settingsService.js';
import { registerJobHandler, enqueueJob } from '../workers/jobQueue.js';

async function getPromptTemplate(key) {
  const res = await query(`SELECT value_json FROM system_settings WHERE key = 'prompts'`);
  const prompts = res.rows[0]?.value_json || {};
  return prompts[key] || '';
}

async function callAiProvider(config, systemPrompt, userPrompt) {
  const { provider, endpoint_url, model_name, api_key } = config;
  const prov = String(provider || 'openai').toLowerCase();

  if (prov === 'gemini') {
    const baseUrl =
      endpoint_url ||
      `https://generativelanguage.googleapis.com/v1beta/models/${model_name || 'gemini-2.0-flash'}:generateContent`;
    const url = baseUrl.includes('key=') ? baseUrl : `${baseUrl}?key=${encodeURIComponent(api_key)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      }),
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${await res.text()}`);
    const json = await res.json();
    return json.candidates?.[0]?.content?.parts?.[0]?.text || '';
  }

  if (prov === 'anthropic') {
    const url = endpoint_url || 'https://api.anthropic.com/v1/messages';
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': api_key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: model_name || 'claude-3-5-sonnet-latest',
        max_tokens: 2048,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    });
    if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}: ${await res.text()}`);
    const json = await res.json();
    return json.content?.[0]?.text || '';
  }

  // OpenAI & Custom OpenAI-compatible internal endpoint
  const url = endpoint_url || 'https://api.openai.com/v1/chat/completions';
  const headers = { 'Content-Type': 'application/json' };
  if (api_key) headers.Authorization = `Bearer ${api_key}`;

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: model_name || 'gpt-4o-mini',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.2,
    }),
  });
  if (!res.ok) throw new Error(`AI Endpoint HTTP ${res.status}: ${await res.text()}`);
  const json = await res.json();
  return json.choices?.[0]?.message?.content || '';
}

/**
 * Mandatory secure AI gateway:
 * 1) Auto Mask payload using project_mask_maps
 * 2) Leak Check (aborts if leak_count > 0)
 * 3) Call AI Provider
 * 4) Auto Unmask AI response
 */
export async function executeMaskedAiCall({ projectId, userId, promptKey, payloadObj, providerPref = 'shared' }) {
  const aiCfg = await resolveAiConfigForUser(userId, providerPref);
  const sysPrompt = await getPromptTemplate(promptKey);

  const maskedPayload = projectId ? await maskPayloadForProject(projectId, payloadObj) : payloadObj;
  const serialized = JSON.stringify(maskedPayload);

  if (projectId) {
    const leak = await runLeakCheck(projectId, serialized);
    if (!leak.passed) {
      throw createHttpError(
        422,
        `Leak Check aborted AI call: ${leak.leak_count} unmasked sensitive item(s) detected`,
        'LEAK_DETECTED',
        leak.leaks
      );
    }
  }

  const rawAiText = await callAiProvider(aiCfg, sysPrompt, serialized);
  const unmaskedText = projectId ? await unmaskPayloadForProject(projectId, rawAiText) : rawAiText;

  return {
    masked_request: maskedPayload,
    raw_ai_response: rawAiText,
    unmasked_response: unmaskedText,
  };
}

export async function buildAggregatedExecSummaryPayload(projectId) {
  const [pRes, hostsRes, vaGroupsRes, auditStatsRes, failedRes] = await Promise.all([
    query('SELECT id, code, name, customer_name FROM projects WHERE id = $1', [projectId]),
    query('SELECT os_family, COUNT(*)::int AS cnt FROM project_hosts WHERE project_id = $1 GROUP BY os_family', [
      projectId,
    ]),
    query(
      `SELECT product, action_type, title_vi, max_severity, max_cvss, count_crit, count_high, count_med, count_low
       FROM project_va_groups WHERE project_id = $1 ORDER BY max_severity DESC, max_cvss DESC LIMIT 10`,
      [projectId]
    ),
    query(
      `SELECT ar.status, COUNT(*)::int AS cnt
       FROM project_audit_results ar
       JOIN project_audit_runs r ON r.id = ar.run_id
       WHERE r.project_id = $1 GROUP BY ar.status`,
      [projectId]
    ),
    query(
      `SELECT ar.stt, ar.title
       FROM project_audit_results ar
       JOIN project_audit_runs r ON r.id = ar.run_id
       WHERE r.project_id = $1 AND ar.status = 'FAILED'
       ORDER BY ar.id LIMIT 10`,
      [projectId]
    ),
  ]);

  const counts = {};
  let total = 0;
  for (const r of auditStatsRes.rows) {
    counts[r.status] = r.cnt;
    total += r.cnt;
  }
  const naCount = counts['N/A'] || 0;
  const denom = total - naCount;
  const passRate = denom > 0 ? Number((((counts.PASSED || 0) / denom) * 100).toFixed(2)) : 0;

  return {
    project: pRes.rows[0],
    hosts_by_os: hostsRes.rows,
    va_summary: {
      total_crit: vaGroupsRes.rows.reduce((a, g) => a + g.count_crit, 0),
      total_high: vaGroupsRes.rows.reduce((a, g) => a + g.count_high, 0),
      total_med: vaGroupsRes.rows.reduce((a, g) => a + g.count_med, 0),
      total_low: vaGroupsRes.rows.reduce((a, g) => a + g.count_low, 0),
      top_groups: vaGroupsRes.rows,
    },
    audit_summary: {
      total_controls: total,
      na_excluded: naCount,
      pass_rate_percent: passRate,
      status_counts: counts,
      top_failed_controls: failedRes.rows,
    },
  };
}

export function registerAiJobHandlers() {
  registerJobHandler('AI_EXEC_SUMMARY', async (job, setProgress) => {
    const { projectId, userId, providerPref } = job.payload_json;
    await setProgress(20);
    // Strictly aggregated stats only — zero raw logs, zero evidence_raw.txt, zero .nessus
    const statsPayload = await buildAggregatedExecSummaryPayload(projectId);
    await setProgress(50);
    const aiOut = await executeMaskedAiCall({
      projectId,
      userId,
      promptKey: 'exec_summary',
      payloadObj: statsPayload,
      providerPref,
    });
    await setProgress(90);
    await query(
      `UPDATE projects
       SET executive_summary_vi = $1, summary_synced_at = NOW(), updated_by = $2, updated_at = NOW(), version = version + 1
       WHERE id = $3`,
      [aiOut.unmasked_response, userId, projectId]
    );
    return { summary: aiOut.unmasked_response };
  });

  registerJobHandler('AI_TRANSLATE_VA', async (job, setProgress) => {
    const { projectId, userId, groupIds, providerPref } = job.payload_json;
    const gRes = await query(
      `SELECT * FROM project_va_groups WHERE project_id = $1 ${
        Array.isArray(groupIds) && groupIds.length > 0 ? 'AND id = ANY($2::int[])' : ''
      }`,
      Array.isArray(groupIds) && groupIds.length > 0 ? [projectId, groupIds] : [projectId]
    );
    const groups = gRes.rows;
    let updated = 0;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const out = await executeMaskedAiCall({
        projectId,
        userId,
        promptKey: 'translate_va',
        payloadObj: {
          product: g.product,
          action_type: g.action_type,
          title: g.title_vi,
          description: g.description_vi,
          solution: g.solution_vi,
        },
        providerPref,
      });
      await query(
        `UPDATE project_va_groups
         SET description_vi = $1, updated_by = $2, updated_at = NOW(), version = version + 1
         WHERE id = $3`,
        [out.unmasked_response, userId, g.id]
      );
      updated++;
      await setProgress(((i + 1) / Math.max(1, groups.length)) * 100);
    }
    return { translated_groups: updated };
  });

  registerJobHandler('AI_TRANSLATE_AUDIT', async (job, setProgress) => {
    const { projectId, userId, resultIds, providerPref } = job.payload_json;
    const res = await query(
      `SELECT ar.id, ar.stt, ar.title, ar.actual_value
       FROM project_audit_results ar
       JOIN project_audit_runs r ON r.id = ar.run_id
       WHERE r.project_id = $1 ${
         Array.isArray(resultIds) && resultIds.length > 0 ? 'AND ar.id = ANY($2::int[])' : 'LIMIT 20'
       }`,
      Array.isArray(resultIds) && resultIds.length > 0 ? [projectId, resultIds] : [projectId]
    );
    let count = 0;
    for (let i = 0; i < res.rows.length; i++) {
      const row = res.rows[i];
      const out = await executeMaskedAiCall({
        projectId,
        userId,
        promptKey: 'translate_audit',
        payloadObj: { stt: row.stt, title: row.title, actual_value: row.actual_value },
        providerPref,
      });
      await query(
        `UPDATE project_audit_results SET actual_summary_vi = $1, updated_by = $2, updated_at = NOW() WHERE id = $3`,
        [out.unmasked_response, userId, row.id]
      );
      count++;
      await setProgress(((i + 1) / Math.max(1, res.rows.length)) * 100);
    }
    return { translated_results: count };
  });
}

export async function enqueueAiJob(userId, projectId, jobType, payload) {
  return enqueueJob({ userId, projectId, jobType, payload: { ...payload, userId, projectId } });
}
