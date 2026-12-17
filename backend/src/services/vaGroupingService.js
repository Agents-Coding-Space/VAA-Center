import { query, withTransaction } from '../models/db.js';

const CPE_PRODUCT_LABELS = {
  openssl: 'OpenSSL',
  openssh: 'OpenSSH',
  nginx: 'Nginx',
  http_server: 'Apache HTTP Server',
  tomcat: 'Apache Tomcat',
  php: 'PHP',
  ubuntu_linux: 'Ubuntu Linux',
  windows_server_2019: 'Windows Server 2019',
  windows_server_2022: 'Windows Server 2022',
  windows_server_2016: 'Windows Server 2016',
  windows_server_2012_r2: 'Windows Server 2012 R2',
  enterprise_linux: 'Red Hat Enterprise Linux',
};

const SVC_PRODUCT_MAP = {
  ssh: 'SSH',
  cifs: 'SMB',
  smb: 'SMB',
  msrdp: 'RDP',
  snmp: 'SNMP',
};

function cleanProductName(raw) {
  return String(raw || '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

export function extractProduct(finding) {
  const cpes = Array.isArray(finding.cpes) ? finding.cpes : [];
  // 1. Application CPE (cpe:/a:...) preferred over OS CPE (cpe:/o:...)
  const appCpe = cpes.find((c) => /^cpe:(?:\/a:|2\.3:a:)/i.test(c));
  const osCpe = cpes.find((c) => /^cpe:(?:\/o:|2\.3:o:)/i.test(c));
  const targetCpe = appCpe || osCpe;

  if (targetCpe) {
    const parts = targetCpe.split(':');
    const rawProd = targetCpe.startsWith('cpe:/') ? parts[3] : parts[4];
    if (rawProd) {
      const key = rawProd.toLowerCase();
      return CPE_PRODUCT_LABELS[key] || cleanProductName(rawProd);
    }
  }

  // 2. Plugin name prefix before <, :, Multiple, Unsupported, or Security Updates
  const pname = String(finding.plugin_name || '');
  if (/SSL|TLS|Sweet32|Cipher/i.test(pname)) return 'SSL/TLS';
  if (/SMB\s+Signing|SMBv[123]/i.test(pname)) return 'SMB';
  if (/SSH\s+/i.test(pname) && !/Ubuntu|RHEL|Debian/i.test(pname)) return 'OpenSSH';
  if (/ICMP\s+/i.test(pname)) return 'ICMP';

  const prefixMatch = pname.match(/^([A-Za-z0-9.\s_-]{3,50}?)(?:\s*(?:<|:|Multiple|Unsupported|Security Updates|vulnerability))/i);
  if (prefixMatch) {
    const candidate = prefixMatch[1].trim();
    if (!/^Custom\b/i.test(candidate)) {
      return candidate;
    }
  }

  // 3. Protocol svc_name
  const svc = String(finding.svc_name || '').toLowerCase();
  if (SVC_PRODUCT_MAP[svc]) return SVC_PRODUCT_MAP[svc];

  return 'Khác';
}

export function extractActionType(finding, product) {
  const text = `${finding.plugin_name || ''} ${finding.raw_description || ''} ${finding.raw_solution || ''} ${finding.plugin_family || ''}`;
  if (product === 'Khác') return 'Specific';
  if (
    finding.is_eol ||
    (finding.cves && finding.cves.length > 0) ||
    finding.mskb ||
    /update|upgrade|patch|KB\d{5,}|USN-\d+|missing a security|Local Security Checks|Microsoft Bulletins/i.test(text)
  ) {
    if (/Cipher|CBC|Signing|banner|server_tokens|ICMP/i.test(text) && !(finding.cves?.length > 0)) {
      return 'Config';
    }
    return 'Patch';
  }
  if (/cipher|signing|disable|reconfigure|configuration|sshd_config|nginx\.conf|ICMP|banner|header|protocol/i.test(text)) {
    return 'Config';
  }
  return 'Specific';
}

function buildDefaultViTitle(product, actionType, pluginName) {
  if (actionType === 'Patch') return `${product} — Thiếu bản vá / phiên bản lỗi thời`;
  if (actionType === 'Config') return `${product} — Cấu hình bảo mật chưa an toàn`;
  return pluginName;
}

/**
 * Groups VA findings for a project with 3 Safety Gates:
 * 1) Group key = [Product] + [ActionType]
 * 2) Group severity = MAX, separate Crit/High/Med/Low counts
 * 3) Zero-Miss Check: SUM(Crit) == raw_Crit && SUM(High) == raw_High
 */
export async function regroupProjectVaFindings(projectId, userId = null) {
  const [fRes, cacheRes] = await Promise.all([
    query('SELECT * FROM project_va_findings WHERE project_id = $1 ORDER BY id', [projectId]),
    query('SELECT * FROM knowledge_va_cache'),
  ]);

  const findings = fRes.rows;
  const cacheRows = cacheRes.rows;
  const cacheByKey = new Map();
  for (const c of cacheRows) {
    cacheByKey.set(`${c.product}::${c.action_type}::${c.variant_key}`.toLowerCase(), c);
    cacheByKey.set(`PLUGIN::${c.variant_key}`.toLowerCase(), c);
  }

  const groupBuckets = new Map();

  for (const f of findings) {
    let product = extractProduct(f);
    let actionType = extractActionType(f, product);

    // Check VA knowledge cache (exact plugin_id or plugin_name variant)
    const cacheHit =
      cacheByKey.get(`PLUGIN::${f.plugin_id}`.toLowerCase()) ||
      cacheByKey.get(`PLUGIN::${f.plugin_name}`.toLowerCase()) ||
      cacheByKey.get(`${product}::${actionType}::${f.plugin_name}`.toLowerCase());

    if (cacheHit) {
      product = cacheHit.product;
      actionType = cacheHit.action_type;
    }

    const groupKey =
      product === 'Khác' || actionType === 'Specific'
        ? `${product}::${actionType}::${f.plugin_id}`
        : `${product}::${actionType}`;

    if (!groupBuckets.has(groupKey)) {
      groupBuckets.set(groupKey, {
        group_key: groupKey,
        product,
        action_type: actionType,
        title_vi: cacheHit ? cacheHit.title_vi : buildDefaultViTitle(product, actionType, f.plugin_name),
        description_vi: cacheHit?.description_vi || f.raw_description || '',
        impact_vi: cacheHit?.impact_vi || '',
        solution_vi: cacheHit?.solution_vi || f.raw_solution || '',
        is_verified: Boolean(cacheHit),
        max_severity: 0,
        max_cvss: 0,
        count_crit: 0,
        count_high: 0,
        count_med: 0,
        count_low: 0,
        finding_ids: [],
      });
    }

    const bucket = groupBuckets.get(groupKey);
    bucket.finding_ids.push(f.id);
    const sev = Number(f.severity || 0);
    const cvss = Number(f.cvss3_base || 0);
    if (sev > bucket.max_severity) bucket.max_severity = sev;
    if (cvss > bucket.max_cvss) bucket.max_cvss = cvss;
    if (sev === 4) bucket.count_crit++;
    else if (sev === 3) bucket.count_high++;
    else if (sev === 2) bucket.count_med++;
    else if (sev === 1) bucket.count_low++;
  }

  const groups = Array.from(groupBuckets.values());

  // Safety Gate 3: Zero-Miss Check BEFORE persisting
  const rawCrit = findings.filter((f) => Number(f.severity) === 4).length;
  const rawHigh = findings.filter((f) => Number(f.severity) === 3).length;
  const sumCrit = groups.reduce((acc, g) => acc + g.count_crit, 0);
  const sumHigh = groups.reduce((acc, g) => acc + g.count_high, 0);
  const assignedCount = groups.reduce((acc, g) => acc + g.finding_ids.length, 0);

  if (sumCrit !== rawCrit || sumHigh !== rawHigh || assignedCount !== findings.length) {
    throw new Error(
      `[ZERO-MISS CHECK FAILED] rawCrit=${rawCrit} sumCrit=${sumCrit}, rawHigh=${rawHigh} sumHigh=${sumHigh}`
    );
  }

  const savedGroups = await withTransaction(async (client) => {
    await client.query('UPDATE project_va_findings SET group_id = NULL WHERE project_id = $1', [
      projectId,
    ]);
    await client.query('DELETE FROM project_va_groups WHERE project_id = $1', [projectId]);

    const inserted = [];
    for (const g of groups) {
      const gRes = await client.query(
        `INSERT INTO project_va_groups
         (project_id, group_key, product, action_type, title_vi, description_vi, impact_vi, solution_vi,
          max_severity, max_cvss, count_crit, count_high, count_med, count_low, is_verified, updated_by, version)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,1)
         RETURNING *`,
        [
          projectId,
          g.group_key,
          g.product,
          g.action_type,
          g.title_vi,
          g.description_vi,
          g.impact_vi,
          g.solution_vi,
          g.max_severity,
          g.max_cvss,
          g.count_crit,
          g.count_high,
          g.count_med,
          g.count_low,
          g.is_verified,
          userId,
        ]
      );
      const groupRow = gRes.rows[0];
      if (g.finding_ids.length > 0) {
        await client.query(
          `UPDATE project_va_findings SET group_id = $1 WHERE id = ANY($2::int[])`,
          [groupRow.id, g.finding_ids]
        );
      }
      inserted.push(groupRow);
    }
    return inserted;
  });

  return {
    groups: savedGroups,
    zero_miss_check: {
      ok: true,
      raw_crit: rawCrit,
      sum_crit: sumCrit,
      raw_high: rawHigh,
      sum_high: sumHigh,
      total_findings: findings.length,
    },
  };
}
