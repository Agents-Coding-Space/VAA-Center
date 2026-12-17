import unzipper from 'unzipper';
import archiver from 'archiver';
import { PassThrough } from 'node:stream';
import { query, createHttpError } from '../models/db.js';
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
  'githubusercontent.com',
  'w3.org',
  'schemas.openxmlformats.org',
  'schemas.microsoft.com',
  'purl.org',
  'xmlsoap.org',
  'openrouter.ai',
  'openai.com',
  'anthropic.com',
  'googleapis.com',
  'example.com',
  'example.org',
  'example.net',
  'localhost',
]);

const WHITELIST_SPAN_RE = /\b(?:CVE-\d{4}-\d{4,}|CWE-\d+|KB\d{5,}|USN-\d{1,6}-\d{1,3}|(?:RHSA|DSA|CESA|ALAS|APSB|VMSA|ELSA|MSRC)-[A-Za-z0-9:\-]+|CVSS:3\.[01]\/[A-Za-z0-9:/._\-]+|cpe:\/[A-Za-z0-9:._+\-~\\/%]+)\b/gi;
const IPV4_RE = /(?<![\d.])(\d{1,3}(?:\.\d{1,3}){3})(?![\d.])/g;
const IPV6_RE = /(?<![0-9A-Fa-f:])((?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4})(?![0-9A-Fa-f:])/g;
const MAC_RE = /(?<![0-9A-Fa-f:])((?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2})(?![0-9A-Fa-f:])/g;
const EMAIL_RE = /(?<![A-Za-z0-9._%+\-])([A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,})(?![A-Za-z0-9.\-])/g;

const DOMAIN_TLD_GROUP = '(?:gov\\.vn|edu\\.vn|org\\.vn|com\\.vn|net\\.vn|vn|com|net|org|io|edu|info|biz|co|local|corp|internal|lan|intra|intranet|priv|localdomain|ad|office)';
const INTERNAL_DOMAIN_RE = new RegExp(
  `(?<![A-Za-z0-9.\\-@])([A-Za-z0-9](?:[A-Za-z0-9\\-]{0,62}\\.)+${DOMAIN_TLD_GROUP})(?![A-Za-z0-9\\-])`,
  'gi'
);
const UNC_RE = /(?<![\\A-Za-z0-9])(\\\\[A-Za-z0-9._\-]{2,63}\\[^\s\\/:*?"<>|]+)/g;
const X509_O_RE = /(?<![A-Za-z])(O|CN)=([^,/\r\n;<>"]+)/g;
const VER_CTX_RE = /(?:version|ver|v|build|release|rel|rev|patch|sp|openssl|openssh|windows|ubuntu|nginx|apache|tomcat|iis|php|python|java)\s*[:\/=_-]*$/i;
const SOFTWARE_DOT_NAMES = /\.(?:exe|dll|sys|conf|cfg|json|xml|txt|log|ps1|sh|py|js|ts|docx|xlsx|pdf|zip|audit|nessus|so|ko|rpm|deb|msi)$/i;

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

function isValidIpv6(val) {
  if (!val || !val.includes(':')) return false;
  // Ignore time strings (12:34:56) or short hex tokens without double colon/enough groups
  if (/^\d{1,2}:\d{2}:\d{2}$/.test(val)) return false;
  const parts = val.split(':');
  if (parts.length < 3) return false;
  return parts.every((p) => p === '' || /^[0-9A-Fa-f]{1,4}$/.test(p));
}

function isPublicDomain(domain) {
  const low = String(domain || '').toLowerCase();
  if (SOFTWARE_DOT_NAMES.test(low)) return true;
  if (PUBLIC_DOMAINS.has(low)) return true;
  for (const pub of PUBLIC_DOMAINS) {
    if (low.endsWith('.' + pub)) return true;
  }
  return false;
}

function createEmptyState() {
  return {
    forward: {},   // canonical_lower -> placeholder
    reverse: {},   // placeholder -> preferred original
    counters: { IP: 0, IPV6: 0, MAC: 0, EMAIL: 0, DOMAIN: 0, HOST: 0, UNC: 0, ORG: 0, KW: 0 },
  };
}

function migrateStateCaseInsensitive(rawState) {
  const state = createEmptyState();
  if (rawState?.counters) state.counters = { ...state.counters, ...rawState.counters };
  for (const [orig, tok] of Object.entries(rawState?.forward || {})) {
    const canon = orig.toLowerCase();
    state.forward[canon] = tok;
    if (!state.reverse[tok]) {
      state.reverse[tok] = rawState?.reverse?.[tok] || orig;
    }
  }
  return state;
}

async function loadProjectMaskState(projectId) {
  const [mapRes, projRes, hostsRes] = await Promise.all([
    query('SELECT * FROM project_mask_maps WHERE project_id = $1', [projectId]),
    query('SELECT id, code, name, customer_name FROM projects WHERE id = $1', [projectId]),
    query('SELECT hostname, ip, mac FROM project_hosts WHERE project_id = $1', [projectId]),
  ]);

  let state = createEmptyState();
  let customKeywords = [];

  if (mapRes.rows.length > 0) {
    try {
      const dec = decryptJson(mapRes.rows[0].encrypted_mapping_json);
      if (dec && dec.forward && dec.reverse) {
        state = migrateStateCaseInsensitive(dec);
      }
    } catch {
      // reset corrupt state
    }
    customKeywords = Array.isArray(mapRes.rows[0].custom_keywords_json)
      ? mapRes.rows[0].custom_keywords_json
      : [];
  }

  const hostnames = hostsRes.rows.map((h) => h.hostname).filter(Boolean);
  const extractedDomains = new Set();
  for (const h of hostnames) {
    const parts = String(h).split('.');
    if (parts.length >= 2) {
      const apex = parts.slice(-2).join('.');
      if (!isPublicDomain(apex)) extractedDomains.add(apex);
    }
  }

  const projectSeeds = {
    customer_name: projRes.rows[0]?.customer_name || '',
    hostnames,
    ips: hostsRes.rows.map((h) => h.ip).filter(Boolean),
    macs: hostsRes.rows.map((h) => h.mac).filter(Boolean),
    customKeywords: Array.from(new Set([...customKeywords, ...extractedDomains])),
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

export function getOrAssignToken(state, prefix, original) {
  const canonical = String(original).trim().toLowerCase();
  if (!canonical) return original;
  if (state.forward[canonical]) return state.forward[canonical];
  const nextNum = (state.counters[prefix] || 0) + 1;
  state.counters[prefix] = nextNum;
  const token = `[${prefix}_${String(nextNum).padStart(3, '0')}]`;
  state.forward[canonical] = token;
  state.reverse[token] = String(original).trim();
  return token;
}

export function maskTextWithState(inputText, state, seeds) {
  if (!inputText || typeof inputText !== 'string') return inputText;

  const protectedSpans = [];
  let text = inputText.replace(WHITELIST_SPAN_RE, (m) => {
    const idx = protectedSpans.length;
    protectedSpans.push(m);
    return `\uE000WL_${idx}\uE001`;
  });

  const literals = new Set([
    ...(seeds.customKeywords || []),
    seeds.customer_name,
    ...(seeds.hostnames || []),
  ]);
  const sortedLiterals = Array.from(literals)
    .filter((s) => s && String(s).trim().length >= 3)
    .sort((a, b) => b.length - a.length);

  // 1. UNC paths
  text = text.replace(UNC_RE, (m) => getOrAssignToken(state, 'UNC', m));

  // 2. Emails
  text = text.replace(EMAIL_RE, (m) => {
    const dom = m.split('@')[1] || '';
    if (dom.toLowerCase() === 'example.com') return m;
    return getOrAssignToken(state, 'EMAIL', m);
  });

  // 3. MAC addresses
  text = text.replace(MAC_RE, (m) => getOrAssignToken(state, 'MAC', m));

  // 4. X.509 O= and CN=
  text = text.replace(X509_O_RE, (full, attr, val) => {
    const trimmed = val.trim();
    const low = trimmed.toLowerCase();
    if (PUBLIC_CA_ORGS.some((p) => low.includes(p)) || isPublicDomain(trimmed)) return full;
    if (['none', 'n/a', 'unknown', 'default', 'localhost'].includes(low)) return full;
    return `${attr}=${getOrAssignToken(state, 'ORG', trimmed)}`;
  });

  // 5. Customer / Internal Domains (including .com/.net/.org/.io/.edu/.vn/.local/.corp/.internal)
  text = text.replace(INTERNAL_DOMAIN_RE, (m) => {
    if (isPublicDomain(m)) return m;
    return getOrAssignToken(state, 'DOMAIN', m);
  });

  // 6. IPv6
  text = text.replace(IPV6_RE, (m) => {
    if (!isValidIpv6(m)) return m;
    return getOrAssignToken(state, 'IPV6', m);
  });

  // 7. IPv4 (preserve software version strings)
  text = text.replace(IPV4_RE, (m, _g, offset, fullStr) => {
    if (!isValidIpv4(m)) return m;
    const prefix = fullStr.slice(Math.max(0, offset - 32), offset);
    if (VER_CTX_RE.test(prefix)) return m;
    return getOrAssignToken(state, 'IP', m);
  });

  // 8. Custom keywords, customer name, and project hostnames (case-insensitive)
  for (const lit of sortedLiterals) {
    if (isPublicDomain(lit)) continue;
    const escaped = String(lit).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'gi');
    const isHost = (seeds.hostnames || []).some((h) => h.toLowerCase() === String(lit).toLowerCase());
    text = text.replace(rx, (m) => getOrAssignToken(state, isHost ? 'HOST' : 'KW', m));
  }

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
      const val = m[2] || m[1] || m[0];
      if (filterFn && !filterFn(val, m.index, clean, m)) continue;
      findings.push({ type, value: val });
    }
  };

  check(EMAIL_RE, 'EMAIL', (v) => !v.toLowerCase().endsWith('@example.com'));
  check(MAC_RE, 'MAC');
  check(UNC_RE, 'UNC');
  check(X509_O_RE, 'X509_ORG_CN', (val) => {
    const low = val.trim().toLowerCase();
    if (PUBLIC_CA_ORGS.some((p) => low.includes(p)) || isPublicDomain(val)) return false;
    return !['none', 'n/a', 'unknown', 'default', 'localhost'].includes(low);
  });
  check(INTERNAL_DOMAIN_RE, 'DOMAIN', (v) => !isPublicDomain(v));
  check(IPV6_RE, 'IPV6', (v) => isValidIpv6(v));
  check(IPV4_RE, 'IPV4', (v, off, str) => {
    if (!isValidIpv4(v)) return false;
    const prefix = str.slice(Math.max(0, off - 32), off);
    return !VER_CTX_RE.test(prefix);
  });

  const sensitiveLiterals = [
    projectSeeds.customer_name,
    ...(projectSeeds.hostnames || []),
    ...(projectSeeds.customKeywords || []),
  ].filter((s) => s && String(s).trim().length >= 3 && !isPublicDomain(s));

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

/**
 * Strictly READ-ONLY preview: clones state in memory without persisting to DB.
 */
export async function getMaskPreview(projectId) {
  const { state, customKeywords, projectSeeds } = await loadProjectMaskState(projectId);
  const memState = structuredClone(state);
  const sampleText = `Customer: ${projectSeeds.customer_name}; Hosts: ${projectSeeds.hostnames.join(', ')}; IPs: ${projectSeeds.ips.join(', ')}`;
  const maskedSample = maskTextWithState(sampleText, memState, projectSeeds);
  return {
    custom_keywords: customKeywords,
    mapping_count: Object.keys(state.forward).length,
    sample_original: sampleText,
    sample_masked: maskedSample,
    tokens_preview: Object.entries(memState.forward).map(([orig, tok]) => ({
      token: tok,
      length: orig.length,
      preview: orig.slice(0, 2) + '***',
    })),
  };
}

function decodeXmlEntities(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function encodeXmlEntities(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function transformDocxBuffer(projectId, docxBuffer, mode) {
  if (!docxBuffer) throw createHttpError(400, '.docx file is required', 'BAD_REQUEST');
  const { state, customKeywords, projectSeeds } = await loadProjectMaskState(projectId);
  const zip = await unzipper.Open.buffer(docxBuffer);
  const hasDocXml = zip.files.some((f) => f.path.replace(/\\/g, '/') === 'word/document.xml');
  if (!hasDocXml) throw createHttpError(400, 'Invalid .docx archive', 'BAD_REQUEST');

  const outStream = new PassThrough();
  const chunks = [];
  outStream.on('data', (c) => chunks.push(c));
  const donePromise = new Promise((resolve, reject) => {
    outStream.on('end', () => resolve(Buffer.concat(chunks)));
    outStream.on('error', reject);
  });

  const archive = archiver('zip', { zlib: { level: 9 } });
  archive.on('error', (e) => outStream.destroy(e));
  archive.pipe(outStream);

  let combinedText = '';
  for (const entry of zip.files) {
    if (entry.type === 'Directory') continue;
    const normPath = entry.path.replace(/\\/g, '/');
    let buf = await entry.buffer();
    if (/^word\/(document|header\d+|footer\d+)\.xml$/i.test(normPath)) {
      let xmlStr = buf.toString('utf8');
      xmlStr = xmlStr.replace(/(<w:t\b[^>]*>)([\s\S]*?)(<\/w:t>)/g, (_full, open, inner, close) => {
        const plain = decodeXmlEntities(inner);
        const transformed =
          mode === 'mask'
            ? maskTextWithState(plain, state, projectSeeds)
            : unmaskTextWithState(plain, state);
        combinedText += ' ' + transformed;
        return `${open}${encodeXmlEntities(transformed)}${close}`;
      });
      buf = Buffer.from(xmlStr, 'utf8');
    }
    archive.append(buf, { name: normPath });
  }
  await archive.finalize();
  const finalBuffer = await donePromise;

  if (mode === 'mask') {
    await saveProjectMaskState(projectId, state, customKeywords);
  }
  const leak = await runLeakCheck(projectId, combinedText);
  return { buffer: finalBuffer, leak_check: leak };
}

export async function maskDocxBuffer(projectId, docxBuffer) {
  return transformDocxBuffer(projectId, docxBuffer, 'mask');
}

export async function unmaskDocxBuffer(projectId, docxBuffer) {
  return transformDocxBuffer(projectId, docxBuffer, 'unmask');
}
