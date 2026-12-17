import { query } from '../models/db.js';

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/^\d+(?:\.\d+)+\s*/, '')
    .replace(/\((?:l1|l2|bl|ng)\)/gi, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function jaccardSimilarity(a, b) {
  const setA = new Set(normalizeText(a).split(' ').filter((w) => w.length > 2));
  const setB = new Set(normalizeText(b).split(' ').filter((w) => w.length > 2));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersect = 0;
  for (const w of setA) {
    if (setB.has(w)) intersect++;
  }
  return intersect / (setA.size + setB.size - intersect);
}

/**
 * Multi-tier cross-version CIS mapping:
 * Tier 0: Approved knowledge_cis_map_cache
 * Tier 1: Exact technical key (policy_key or tech_key)
 * Tier 2: Exact STT + similar title
 * Tier 3: High token Jaccard similarity (>= 0.45)
 */
export async function crossMapTemplates(sourceTemplateId, targetTemplateId) {
  const [srcRes, tgtRes, cacheRes] = await Promise.all([
    query('SELECT * FROM template_testcases WHERE template_id = $1 ORDER BY sort_order', [sourceTemplateId]),
    query('SELECT * FROM template_testcases WHERE template_id = $1 ORDER BY sort_order', [targetTemplateId]),
    query('SELECT * FROM knowledge_cis_map_cache'),
  ]);

  const srcList = srcRes.rows;
  const tgtList = tgtRes.rows;
  const cacheMap = new Map();
  for (const row of cacheRes.rows) {
    cacheMap.set(row.source_key, row);
  }

  const mappings = [];
  for (const src of srcList) {
    const srcCacheKey = `${src.stt}::${normalizeText(src.title)}`;
    let bestTarget = null;
    let matchReason = 'UNMAPPED';
    let confidence = 0;

    // Tier 0: Knowledge Cache
    const cached = cacheMap.get(srcCacheKey) || cacheMap.get(src.policy_key) || cacheMap.get(src.tech_key);
    if (cached) {
      const found = tgtList.find((t) => t.stt === cached.target_cis_id);
      if (found) {
        bestTarget = found;
        matchReason = 'KNOWLEDGE_CACHE';
        confidence = 1.0;
      }
    }

    // Tier 1: Exact policy_key or tech_key match
    if (!bestTarget && (src.policy_key || src.tech_key)) {
      const found = tgtList.find(
        (t) =>
          (src.policy_key && t.policy_key && src.policy_key.toLowerCase() === t.policy_key.toLowerCase()) ||
          (src.tech_key && t.tech_key && src.tech_key.toLowerCase() === t.tech_key.toLowerCase())
      );
      if (found) {
        bestTarget = found;
        matchReason = src.policy_key === found.policy_key ? 'EXACT_POLICY_KEY' : 'EXACT_TECH_KEY';
        confidence = 0.96;
      }
    }

    // Tier 2: Exact STT + normalized title overlap
    if (!bestTarget) {
      const sameStt = tgtList.find((t) => t.stt === src.stt);
      if (sameStt && jaccardSimilarity(src.title, sameStt.title) >= 0.4) {
        bestTarget = sameStt;
        matchReason = 'EXACT_STT_AND_TITLE';
        confidence = 0.9;
      }
    }

    // Tier 3: Title similarity across shifted STTs
    if (!bestTarget) {
      let maxSim = 0;
      let candidate = null;
      for (const t of tgtList) {
        const sim = jaccardSimilarity(src.title, t.title);
        if (sim > maxSim) {
          maxSim = sim;
          candidate = t;
        }
      }
      if (candidate && maxSim >= 0.45) {
        bestTarget = candidate;
        matchReason = 'TITLE_SIMILARITY';
        confidence = Number(maxSim.toFixed(2));
      }
    }

    mappings.push({
      source_id: src.id,
      source_stt: src.stt,
      source_title: src.title,
      target_id: bestTarget ? bestTarget.id : null,
      target_stt: bestTarget ? bestTarget.stt : null,
      target_title: bestTarget ? bestTarget.title : null,
      match_reason: matchReason,
      confidence,
    });
  }

  return {
    source_template_id: Number(sourceTemplateId),
    target_template_id: Number(targetTemplateId),
    total_source: srcList.length,
    matched_count: mappings.filter((m) => m.target_id !== null).length,
    mappings,
  };
}
