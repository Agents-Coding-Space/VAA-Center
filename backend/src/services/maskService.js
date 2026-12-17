import { query } from '../models/db.js';
import { encryptJson, decryptJson } from '../utils/crypto.js';

const PUBLIC_DOMAINS = new Set([
  'first.org',
  'nvd.nist.gov',
  'nist.gov',
  'cve.mitre.org',
  'mitre.org',
  'tenable.com',
  'nessus.org',
  'cisecurity.org',
  'ubuntu.com',
  'canonical.com',
  'microsoft.com',
  'oracle.com',
  'redhat.com',
  'debian.org',
  'apache.org',
  'nginx.org',
  'openssl.org',
  'github.com',
  'w3.org',
  'localhost',
]);

const WHITELIST_SPAN_RE = /\b(?:CVE-\d{4}-\d{4,}|CWE-\d+|KB\d{5,}|USN-\d{1,6}-\d{1,3}|(?:RHSA|DSA|CESA|ALAS|APSB|VMSA|ELSA|MSRC)-[A-Za-z0-9:\-]+|CVSS:3\.[01]\/[A-Za-z0-9:/._\-]+|cpe:\/[A-Za-z0-9:._+\-~\\/%]+)\b/gi;
const IPV4_RE = /(?<![\d.])(\d{1,3}(?:\.\d{1,3}){3})(?![\d.])/g;
const IPV6_RE = /(?<![0-9A-Fa-f:])((?:[0-9A-Fa-f]{1,4}:){2,7}[0-9A-Fa-f]{1,4})(?![0-9A-Fa-f:])/g;
const MAC_RE = /(?<![0-9A-Fa-f:])((?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2})(?![0-9A-Fa-f:])/g;
const EMAIL_RE = /(?<![A-Za-z0-9._%+\-])([A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,})(?![A-Za-z0-9.\-])/g;
const INTERNAL_DOMAIN_RE = /(?<![A-Za-z0-9.\-@])([A-Za-z0-9](?:[A-Za-z0-9\-]{0,62}\.)+(?:gov\.vn|edu\.vn|org\.vn|com\.vn|net\.vn|vn|local|corp|internal|lan|intra|intranet|priv|localdomain|ad|office))(?![A-Za-z0-9\-])/gi;
const UNC_RE = /(?<![\\A-Za-z0-9])(\\\\[A-Za-z0-9._\-]{2,63}\\[^\s\\/:*?"<>|]+)/g;
const X509_O_RE = /(?<![A-Za-z])O=([^,/\r\n;<>"]+)/g;
const VER_CTX_RE = /(?:version|ver|v|build|release|rel|rev|patch|sp|openssl|openssh|windows|ubuntu|nginx|apache|tomcat|iis|php|python|java)\s*[:\/=_-]*$/i;

const PUBLIC_CA_ORGS = [
  'digicert',
  "let's encrypt",
  'sectigo',
  'comodo',
  'globalsign',
  'entrust',
  'godaddy',
  'verisign',
  'symantec',
  'microsoft',
  'google trust',
  'amazon',
  'cloudflare',
  'tenable',
  'nessus',
  'openssl',
];

function isValidIpv4(ip) {
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts.every((n) => n >= 0 && n <= 255);
}

async function loadProjectMaskState(projectId) {
  const [mapRes, projRes, hostsRes] = await Promise.all([
    query('SELECT * FROM project_mask_maps WHERE project_id = $1', [projectId]),
    query('SELECT id, code, name, customer_name FROM projects WHERE id = $1', [projectId]),
    query('SELECT hostname, ip, mac FROM project_hosts WHERE project_id = $1', [projectId]),
  ]);

  let state = {
    forward: {}, // original -> placeholder
    reverse: {}, // placeholder -> original
    counters: { IP: 0, IPV6: 0, MAC: 0, EMAIL: 0, DOMAIN: 0, HOST: 0, UNC: 0, ORG: 0, KW: 0 },
  };
  let customKeywords = [];

  if (mapRes.rows.length > 0) {
    try {
      const dec = decryptJson(mapRes.rows[0].encrypted_mapping_json);
      if (dec && dec.forward && dec.reverse) state = dec;
    } catch {
      // reset corrupt state
    }
    customKeywords = Array.isArray(mapRes.rows[0].custom_keywords_json)
      ? mapRes.rows[0].custom_keywords_json
      : [];
  }

  const projectSeeds = {
    customer_name: projRes.rows[0]?.customer_name || '',
    hostnames: hostsRes.rows.map((h) => h.hostname).filter(Boolean),
    ips: hostsRes.rows.map((h) => h.ip).filter(Boolean),
    macs: hostsRes.rows.map((h) => h.mac).filter(Boolean),
    customKeywords,
  };

  return { state, customKeywords, projectSeeds };
}

async function saveProjectMaskState(projectId, state, customKeywords) {
  const encrypted = encryptJson(state);
  await query(
    `INSERT INTO project_mask_maps (project_id, encrypted_mapping_json, custom_keywords_json, updated_at)
     VALUES ($1, $2, $3::jsonb, NOW())
     ON CONFLICT (project_id) DO UPDATE SET
       encrypted_mapping_json = EXCLUDED.encrypted_mapping_json,
       custom_keywords_json = EXCLUDED.custom_keywords_json,
       updated_at = NOW()`,
    [projectId, encrypted, JSON.stringify(customKeywords)]
  );
}

function getOrAssignToken(state, prefix, original) {
  if (state.forward[original]) return state.forward[original];
  const nextNum = (state.counters[prefix] || 0) + 1;
  state.counters[prefix] = nextNum;
  const token = `[${prefix}_${String(nextNum).padStart(3, '0')}]`;
  state.forward[original] = token;
  state.reverse[token] = original;
  return token;
}

export function maskTextWithState(inputText, state, seeds) {
  if (!inputText || typeof inputText !== 'string') return inputText;

  // Step 1: Protect whitelist spans (CVE, KB, CPE, CVSS vectors) with temporary markers
  const protectedSpans = [];
  let text = inputText.replace(WHITELIST_SPAN_RE, (m) => {
    const idx = protectedSpans.length;
    protectedSpans.push(m);
    return `\uE000WL_${idx}\uE001`;
  });

  // Step 2: Explicit keywords & project customer_name + known hostnames (longest first)
  const literals = new Set([
    ...(seeds.customKeywords || []),
    seeds.customer_name,
    ...(seeds.hostnames || []),
  ]);
  const sortedLiterals = Array.from(literals)
    .filter((s) => s && String(s).trim().length >= 3)
    .sort((a, b) => b.length - a.length);

  // Order: UNC paths first (they often contain hostnames)
  text = text.replace(UNC_RE, (m) => getOrAssignToken(state, 'UNC', m));

  // Emails
  text = text.replace(EMAIL_RE, (m) => getOrAssignToken(state, 'EMAIL', m));

  // MAC addresses
  text = text.replace(MAC_RE, (m) => getOrAssignToken(state, 'MAC', m));

  // X.509 O=
  text = text.replace(X509_O_RE, (full, orgVal) => {
    const low = orgVal.trim().toLowerCase();
    if (PUBLIC_CA_ORGS.some((p) => low.includes(p))) return full;
    return `O=${getOrAssignToken(state, 'ORG', orgVal.trim())}`;
  });

  // Internal domains
  text = text.replace(INTERNAL_DOMAIN_RE, (m) => {
    const low = m.toLowerCase();
    if (PUBLIC_DOMAINS.has(low)) return m;
    return getOrAssignToken(state, 'DOMAIN', m);
  });

  // IPv6
  text = text.replace(IPV6_RE, (m) => getOrAssignToken(state, 'IPV6', m));

  // IPv4 (preserve version strings preceded by version context)
  text = text.replace(IPV4_RE, (m, _g, offset, fullStr) => {
    if (!isValidIpv4(m)) return m;
    const prefix = fullStr.slice(Math.max(0, offset - 32), offset);
    if (VER_CTX_RE.test(prefix)) return m;
    return getOrAssignToken(state, 'IP', m);
  });

  // Custom keywords, customer name, and project hostnames
  for (const lit of sortedLiterals) {
    const escaped = String(lit).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'gi');
    const isHost = (seeds.hostnames || []).includes(lit);
    text = text.replace(rx, (m) => getOrAssignToken(state, isHost ? 'HOST' : 'KW', m));
  }

  // Restore whitelist spans verbatim
  text = text.replace(/\uE000WL_(\d+)\uE001/g, (_, idx) => protectedSpans[Number(idx)]);
  return text;
}

export function unmaskTextWithState(maskedText, state) {
  if (!maskedText || typeof maskedText !== 'string') return maskedText;
  return maskedText.replace(/\[(?:IP|IPV6|MAC|EMAIL|DOMAIN|HOST|UNC|ORG|KW)_\d{3,}\]/g, (tok) => {
    return state.reverse[tok] !== undefined ? state.reverse[tok] : tok;
  });
}

export async function maskPayloadForProject(projectId, data) {
  const { state, customKeywords, projectSeeds } = await loadProjectMaskState(projectId);

  const walk = (val) => {
    if (typeof val === 'string') return maskTextWithState(val, state, projectSeeds);
    if (Array.isArray(val)) return val.map(walk);
    if (val && typeof val === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        out[k] = walk(v);
      }
      return out;
    }
    return val;
  };

  const masked = walk(data);
  await saveProjectMaskState(projectId, state, customKeywords);
  return masked;
}

export async function unmaskPayloadForProject(projectId, data) {
  const { state } = await loadProjectMaskState(projectId);
  const walk = (val) => {
    if (typeof val === 'string') return unmaskTextWithState(val, state);
    if (Array.isArray(val)) return val.map(walk);
    if (val && typeof val === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        out[k] = walk(v);
      }
      return out;
    }
    return val;
  };
  return walk(data);
}

export async function runLeakCheck(projectId, dataOrText) {
  const { projectSeeds } = await loadProjectMaskState(projectId);
  const text = typeof dataOrText === 'string' ? dataOrText : JSON.stringify(dataOrText || '');
  const clean = text.replace(WHITELIST_SPAN_RE, ' ');

  const findings = [];
  const check = (rx, type, filterFn = null) => {
    let m;
    const copy = new RegExp(rx.source, rx.flags);
    while ((m = copy.exec(clean)) !== null) {
      const val = m[1] || m[0];
      if (filterFn && !filterFn(val, m.index, clean)) continue;
      findings.push({ type, value: val });
    }
  };

  check(EMAIL_RE, 'EMAIL');
  check(MAC_RE, 'MAC');
  check(UNC_RE, 'UNC');
  check(INTERNAL_DOMAIN_RE, 'INTERNAL_DOMAIN', (v) => !PUBLIC_DOMAINS.has(v.toLowerCase()));
  check(IPV4_RE, 'IPV4', (v, off, str) => {
    if (!isValidIpv4(v)) return false;
    const prefix = str.slice(Math.max(0, off - 32), off);
    return !VER_CTX_RE.test(prefix);
  });

  const sensitiveLiterals = [
    projectSeeds.customer_name,
    ...(projectSeeds.hostnames || []),
    ...(projectSeeds.customKeywords || []),
  ].filter((s) => s && String(s).trim().length >= 3);

  for (const lit of sensitiveLiterals) {
    const rx = new RegExp(`(?<![A-Za-z0-9_])${String(lit).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_])`, 'i');
    if (rx.test(clean)) {
      findings.push({ type: 'KEYWORD_OR_HOST', value: lit });
    }
  }

  return {
    passed: findings.length === 0,
    leak_count: findings.length,
    leaks: findings.slice(0, 50),
  };
}

export async function updateProjectMaskKeywords(projectId, keywords) {
  const { state } = await loadProjectMaskState(projectId);
  const cleaned = Array.isArray(keywords)
    ? Array.from(new Set(keywords.map((k) => String(k).trim()).filter(Boolean)))
    : [];
  await saveProjectMaskState(projectId, state, cleaned);
  return { custom_keywords: cleaned };
}

export async function getMaskPreview(projectId) {
  const { state, customKeywords, projectSeeds } = await loadProjectMaskState(projectId);
  const sampleText = `Customer: ${projectSeeds.customer_name}; Hosts: ${projectSeeds.hostnames.join(', ')}; IPs: ${projectSeeds.ips.join(', ')}`;
  const maskedSample = maskTextWithState(sampleText, state, projectSeeds);
  await saveProjectMaskState(projectId, state, customKeywords);
  return {
    custom_keywords: customKeywords,
    mapping_count: Object.keys(state.forward).length,
    sample_original: sampleText,
    sample_masked: maskedSample,
    // Expose anonymized placeholder types only, never raw secret map to unauthorized channels
    tokens_preview: Object.entries(state.forward).map(([orig, tok]) => ({
      token: tok,
      length: orig.length,
      preview: orig.slice(0, 2) + '***',
    })),
  };
}
