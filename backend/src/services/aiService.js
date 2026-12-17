import { query, createHttpError } from '../models/db.js';
import { maskPayloadForProject, unmaskPayloadForProject, runLeakCheck } from './maskService.js';
import { resolveAiConfigForUser, getEnvAiConfig } from './settingsService.js';
import { registerJobHandler, enqueueJob } from '../workers/jobQueue.js';

async function getPromptTemplate(key) {
  const res = await query(`SELECT value_json FROM system_settings WHERE key = 'prompts'`);
  const prompts = res.rows[0]?.value_json || {};
  return prompts[key] || '';
}

function normalizeOpenAiUrl(rawUrl) {
  const u = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!u) return 'https://api.openai.com/v1/chat/completions';
  if (u.endsWith('/chat/completions')) return u;
  if (u.endsWith('/v1')) return `${u}/chat/completions`;
  return u;
}

export function parseJsonSafely(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  try {
    return JSON.parse(candidate);
  } catch {
    const objMatch = candidate.match(/\{[\s\S]*\}/);
    if (objMatch) {
      try {
        return JSON.parse(objMatch[0]);
      } catch {
        // ignore
      }
    }
    return null;
  }
}

async function callAiProvider(config, systemPrompt, userPrompt, signal = null) {
  const { provider, endpoint_url, model_name, api_key } = config;
  const prov = String(provider || 'openai_compatible').toLowerCase();
  const makeSignal = (ms) =>
    signal ? AbortSignal.any([AbortSignal.timeout(ms), signal]) : AbortSignal.timeout(ms);

  if (prov === 'gemini') {
    const baseUrl =
      endpoint_url ||
      `https://generativelanguage.googleapis.com/v1beta/models/${model_name || 'gemini-2.0-flash'}:generateContent`;
    const url = baseUrl.includes('key=') ? baseUrl : `${baseUrl}?key=${encodeURIComponent(api_key)}`;
    const res = await fetch(url, {
      method: 'POST',
      signal: makeSignal(35000),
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
      signal: makeSignal(35000),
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

  // openai_compatible, openai, custom
  const url = normalizeOpenAiUrl(endpoint_url);
  const headers = { 'Content-Type': 'application/json' };
  if (api_key) headers.Authorization = `Bearer ${api_key}`;

  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) throw signal.reason || new Error('Aborted');
    try {
      const res = await fetch(url, {
        method: 'POST',
        signal: makeSignal(30000),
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
      if (!res.ok) {
        const errTxt = await res.text();
        if (attempt === 0 && !signal?.aborted && (res.status === 429 || res.status >= 500)) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        throw new Error(`AI Endpoint HTTP ${res.status}: ${errTxt}`);
      }
      const json = await res.json();
      return json.choices?.[0]?.message?.content || '';
    } catch (err) {
      lastErr = err;
      if (signal?.aborted) throw err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
    }
  }
  throw lastErr;
}

export async function testAiConnection(userId, override = {}) {
  const baseCfg = await resolveAiConfigForUser(userId, override.provider_pref || 'shared');
  const envCfg = getEnvAiConfig();
  const useEnvOverride = override.use_env === true;
  const cfg = useEnvOverride
    ? { source: 'env', ...envCfg }
    : {
        source: baseCfg.source,
        provider: override.provider || baseCfg.provider,
        endpoint_url: override.endpoint_url || baseCfg.endpoint_url,
        model_name: override.model_name || baseCfg.model_name,
        api_key: override.api_key || baseCfg.api_key,
      };

  const t0 = Date.now();
  try {
    if (!cfg.endpoint_url || !cfg.model_name) {
      throw new Error('Missing AI endpoint_url or model_name');
    }
    const reply = await callAiProvider(cfg, 'You are a connectivity test.', 'Reply strictly with: OK');
    return {
      ok: true,
      source: cfg.source,
      provider: cfg.provider,
      model: cfg.model_name,
      latency_ms: Date.now() - t0,
      reply_preview: String(reply).slice(0, 120),
    };
  } catch (err) {
    return {
      ok: false,
      source: cfg.source,
      provider: cfg.provider,
      model: cfg.model_name,
      latency_ms: Date.now() - t0,
      error: err.message || 'Connection failed',
    };
  }
}

export async function executeMaskedAiCall({ projectId, userId, promptKey, systemOverride = '', payloadObj, providerPref = 'shared', signal = null }) {
  const aiCfg = await resolveAiConfigForUser(userId, providerPref);
  const sysPrompt = systemOverride || (await getPromptTemplate(promptKey));

  const maskedPayload = projectId ? await maskPayloadForProject(projectId, payloadObj) : payloadObj;
  const serialized = typeof maskedPayload === 'string' ? maskedPayload : JSON.stringify(maskedPayload);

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

  const rawAiText = await callAiProvider(aiCfg, sysPrompt, serialized, signal);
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

export async function runTranslateVaJob({ projectId, userId, groupIds = [], force = false, providerPref = 'shared' }, setProgress = async () => {}, ctx = {}) {
  const gRes = await query(
    `SELECT * FROM project_va_groups WHERE project_id = $1 ${
      Array.isArray(groupIds) && groupIds.length > 0 ? 'AND id = ANY($2::int[])' : ''
    } ORDER BY id`,
    Array.isArray(groupIds) && groupIds.length > 0 ? [projectId, groupIds] : [projectId]
  );
  const groups = gRes.rows;
  let updated = 0;
  let skipped = 0;

  const basePrompt = await getPromptTemplate('translate_va');
  const structuredPrompt = `${basePrompt}\nBAT BUOC tra ve JSON hop le (khong them van ban ngoai JSON) voi dung 4 khoa: {"title_vi": "...", "description_vi": "...", "impact_vi": "...", "solution_vi": "..."}.`;

  for (let i = 0; i < groups.length; i++) {
    await ctx?.checkControl?.();
    const g = groups[i];
    const alreadyTranslated =
      g.is_verified || (g.impact_vi && g.impact_vi.trim().length > 0 && g.description_vi && g.description_vi.trim().length > 0 && /[\u00C0-\u1EF9]/.test(g.description_vi));
    if (!force && alreadyTranslated) {
      skipped++;
      await setProgress(((i + 1) / Math.max(1, groups.length)) * 100, `Đã xử lý ${i + 1}/${groups.length} nhóm VA`);
      continue;
    }

    const out = await executeMaskedAiCall({
      projectId,
      userId,
      promptKey: 'translate_va',
      systemOverride: structuredPrompt,
      payloadObj: {
        product: g.product,
        action_type: g.action_type,
        title: g.title_vi,
        description: g.description_vi,
        solution: g.solution_vi,
      },
      providerPref,
      signal: ctx?.signal || null,
    });
    await ctx?.checkControl?.();

    const parsed = parseJsonSafely(out.unmasked_response);
    const titleVi = parsed?.title_vi || g.title_vi;
    const descVi = parsed?.description_vi || out.unmasked_response;
    const impactVi = parsed?.impact_vi || g.impact_vi || '';
    const solVi = parsed?.solution_vi || g.solution_vi || '';

    await query(
      `UPDATE project_va_groups
       SET title_vi = $1, description_vi = $2, impact_vi = $3, solution_vi = $4,
           updated_by = $5, updated_at = NOW(), version = version + 1
       WHERE id = $6`,
      [titleVi, descVi, impactVi, solVi, userId, g.id]
    );
    updated++;
    await setProgress(((i + 1) / Math.max(1, groups.length)) * 100, `Đã dịch ${i + 1}/${groups.length} nhóm VA`);
  }
  return { translated_groups: updated, skipped_groups: skipped, total: groups.length };
}

export async function runTranslateAuditJob({ projectId, userId, resultIds = [], force = false, providerPref = 'shared' }, setProgress = async () => {}, ctx = {}) {
  const res = await query(
    `SELECT ar.id, ar.stt, ar.title, ar.status, ar.actual_value, ar.actual_summary_vi
     FROM project_audit_results ar
     JOIN project_audit_runs r ON r.id = ar.run_id
     WHERE r.project_id = $1 ${
       Array.isArray(resultIds) && resultIds.length > 0 ? 'AND ar.id = ANY($2::int[])' : ''
     }
     ORDER BY ar.id`,
    Array.isArray(resultIds) && resultIds.length > 0 ? [projectId, resultIds] : [projectId]
  );

  const targets = res.rows.filter(
    (r) => force || !r.actual_summary_vi || r.actual_summary_vi.trim().length === 0
  );
  const skipped = res.rows.length - targets.length;
  let updated = 0;

  const batchSize = 5;
  for (let i = 0; i < targets.length; i += batchSize) {
    await ctx?.checkControl?.();
    const batch = targets.slice(i, i + batchSize);
    const out = await executeMaskedAiCall({
      projectId,
      userId,
      promptKey: 'translate_audit',
      systemOverride:
        (await getPromptTemplate('translate_audit')) +
        '\nTra ve JSON array theo dung thu tu, moi phan tu: {"id": <number>, "summary_vi": "..."}.',
      payloadObj: batch.map((b) => ({
        id: b.id,
        stt: b.stt,
        title: b.title,
        status: b.status,
        actual_value: b.actual_value,
      })),
      providerPref,
      signal: ctx?.signal || null,
    });
    await ctx?.checkControl?.();

    const parsed = parseJsonSafely(out.unmasked_response);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (!item?.id || !item?.summary_vi) continue;
        await query(
          `UPDATE project_audit_results SET actual_summary_vi = $1, updated_by = $2, updated_at = NOW() WHERE id = $3`,
          [String(item.summary_vi), userId, Number(item.id)]
        );
        updated++;
      }
    } else {
      for (const b of batch) {
        await query(
          `UPDATE project_audit_results SET actual_summary_vi = $1, updated_by = $2, updated_at = NOW() WHERE id = $3`,
          [out.unmasked_response, userId, b.id]
        );
        updated++;
      }
    }
    await setProgress(
      (Math.min(targets.length, i + batchSize) / Math.max(1, targets.length)) * 100,
      `Đã dịch ${Math.min(targets.length, i + batchSize)}/${targets.length} dòng Audit`
    );
  }
  return { translated_results: updated, skipped_results: skipped, total: res.rows.length };
}

export function registerAiJobHandlers() {
  registerJobHandler('AI_EXEC_SUMMARY', async (job, setProgress, ctx) => {
    const { projectId, userId, providerPref } = job.payload_json;
    await ctx?.checkControl?.();
    await setProgress(20, 'Đang tổng hợp số liệu...');
    const statsPayload = await buildAggregatedExecSummaryPayload(projectId);
    await ctx?.checkControl?.();
    await setProgress(50, 'Đang gọi AI tóm tắt...');
    const aiOut = await executeMaskedAiCall({
      projectId,
      userId,
      promptKey: 'exec_summary',
      payloadObj: statsPayload,
      providerPref,
      signal: ctx?.signal || null,
    });
    await ctx?.checkControl?.();
    await setProgress(90, 'Đang lưu kết quả...');
    await query(
      `UPDATE projects
       SET executive_summary_vi = $1, summary_synced_at = NOW(), updated_by = $2, updated_at = NOW(), version = version + 1
       WHERE id = $3`,
      [aiOut.unmasked_response, userId, projectId]
    );
    return { summary: aiOut.unmasked_response };
  });

  registerJobHandler('AI_TRANSLATE_VA', async (job, setProgress, ctx) => {
    return runTranslateVaJob(job.payload_json, setProgress, ctx);
  });

  registerJobHandler('AI_TRANSLATE_AUDIT', async (job, setProgress, ctx) => {
    return runTranslateAuditJob(job.payload_json, setProgress, ctx);
  });

  registerJobHandler('AI_TRANSLATE_TEMPLATE', async (job, setProgress, ctx) => {
    const { templateId, userId, force = false, providerPref = 'shared' } = job.payload_json;
    const tcRes = await query(
      `SELECT tc.*, tr.id AS tr_id
       FROM template_testcases tc
       LEFT JOIN testcase_translations tr ON tr.testcase_id = tc.id AND tr.lang = 'vi'
       WHERE tc.template_id = $1 ORDER BY tc.sort_order`,
      [templateId]
    );
    const rows = tcRes.rows.filter((r) => force || !r.tr_id);
    let translated = 0;
    for (let i = 0; i < rows.length; i++) {
      await ctx?.checkControl?.();
      const tc = rows[i];
      const out = await executeMaskedAiCall({
        projectId: null,
        userId,
        promptKey: 'translate_audit',
        systemOverride:
          'Dich testcase CIS sang tieng Viet. Tra ve JSON: {"title_vi":"...","description_vi":"...","rationale_vi":"...","impact_vi":"...","solution_vi":"..."}.',
        payloadObj: {
          stt: tc.stt,
          title: tc.title,
          description: tc.description,
          rationale: tc.rationale,
          impact: tc.impact,
          solution: tc.solution,
        },
        providerPref,
        signal: ctx?.signal || null,
      });
      await ctx?.checkControl?.();
      const parsed = parseJsonSafely(out.unmasked_response);
      await query(
        `INSERT INTO testcase_translations (testcase_id, lang, title_vi, description_vi, rationale_vi, impact_vi, solution_vi, is_ai_generated, updated_by)
         VALUES ($1,'vi',$2,$3,$4,$5,$6,TRUE,$7)
         ON CONFLICT (testcase_id, lang) DO UPDATE SET
           title_vi = EXCLUDED.title_vi, description_vi = EXCLUDED.description_vi,
           rationale_vi = EXCLUDED.rationale_vi, impact_vi = EXCLUDED.impact_vi,
           solution_vi = EXCLUDED.solution_vi, is_ai_generated = TRUE, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [
          tc.id,
          parsed?.title_vi || out.unmasked_response,
          parsed?.description_vi || '',
          parsed?.rationale_vi || '',
          parsed?.impact_vi || '',
          parsed?.solution_vi || '',
          userId,
        ]
      );
      translated++;
      await setProgress(((i + 1) / Math.max(1, rows.length)) * 100, `Đã Việt hóa ${i + 1}/${rows.length} tiêu chí`);
    }
    return { translated_testcases: translated };
  });

  registerJobHandler('AI_SUGGEST_VA_GROUP', async (job, setProgress, ctx) => {
    const { projectId, userId, providerPref = 'shared' } = job.payload_json;
    const gRes = await query(
      `SELECT * FROM project_va_groups WHERE project_id = $1 AND (product = 'Khác' OR action_type = 'Specific')`,
      [projectId]
    );
    const suggestions = [];
    for (let i = 0; i < gRes.rows.length; i++) {
      await ctx?.checkControl?.();
      const g = gRes.rows[i];
      const out = await executeMaskedAiCall({
        projectId,
        userId,
        promptKey: 'suggest_va_group',
        systemOverride:
          'Phan loai nhom VA va tra ve JSON: {"product":"...","action_type":"Patch|Config|Specific","title_vi":"..."}.',
        payloadObj: { product: g.product, action_type: g.action_type, title: g.title_vi, desc: g.description_vi },
        providerPref,
        signal: ctx?.signal || null,
      });
      await ctx?.checkControl?.();
      const parsed = parseJsonSafely(out.unmasked_response);
      suggestions.push({ group_id: g.id, ...(parsed || { title_vi: out.unmasked_response }) });
      await setProgress(((i + 1) / Math.max(1, gRes.rows.length)) * 100, `Đã phân loại ${i + 1}/${gRes.rows.length} nhóm`);
    }
    return { suggestions };
  });
}

export async function enqueueAiJob(userId, projectId, jobType, payload) {
  return enqueueJob({ userId, projectId, jobType, payload: { ...payload, userId, projectId } });
}
