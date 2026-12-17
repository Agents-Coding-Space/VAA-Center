import { XMLParser, XMLBuilder } from 'fast-xml-parser';

const UUID_ONLY_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const PREAMBLE_RE = /(\.audit\s+from\s+CIS|\.audit\s*[-–]\s*Checklist|\bis installed\s*$|^Check if server is\b)/i;

const MAC_OUI_VIRT = [
  { prefix: '00:50:56', platform: 'VMware' },
  { prefix: '00:0C:29', platform: 'VMware' },
  { prefix: '00:05:69', platform: 'VMware' },
  { prefix: '00:1C:14', platform: 'VMware' },
  { prefix: '00:15:5D', platform: 'Hyper-V' },
  { prefix: '08:00:27', platform: 'VirtualBox' },
  { prefix: '0A:00:27', platform: 'VirtualBox' },
  { prefix: '52:54:00', platform: 'KVM/QEMU' },
  { prefix: '00:16:3E', platform: 'Xen' },
];

export function detectVirtPlatform(mac = '') {
  const norm = String(mac).trim().toUpperCase().replace(/-/g, ':');
  for (const entry of MAC_OUI_VIRT) {
    if (norm.startsWith(entry.prefix)) return entry.platform;
  }
  return 'Physical / Unknown';
}

export function classifyOsFamily(osRaw = '') {
  const s = String(osRaw).toLowerCase();
  if (/windows/.test(s)) return 'Windows';
  if (/ubuntu|debian|red hat|rhel|centos|rocky|alma|linux|suse|oracle linux/.test(s)) return 'Linux';
  if (/vmware|esxi/.test(s)) return 'VMware';
  if (/cisco|fortinet|fortios|junos|palo alto|ios-xe/.test(s)) return 'Network';
  return 'Other';
}

function asArray(val) {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function extractText(node) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'object') return String(node['#text'] ?? '');
  return String(node);
}

function extractSttFromComplianceName(name = '') {
  const m = String(name).trim().match(/^(\d+(?:\.\d+)+|[A-Z]{2,6}-[A-Z0-9]+-\d+|(?:V|SV)-\d+)/i);
  return m ? m[1] : '';
}

export function parseNessusXml(xmlContent) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    isArray: (tagName) =>
      ['ReportHost', 'ReportItem', 'tag', 'cve', 'cpe', 'xref'].includes(tagName),
  });
  const doc = parser.parse(xmlContent);
  const report = doc?.NessusClientData_v2?.Report;
  const hostsRaw = asArray(report?.ReportHost);

  const hosts = [];
  const complianceItems = [];
  const vaFindings = [];

  for (const rh of hostsRaw) {
    const props = {};
    for (const tag of asArray(rh?.HostProperties?.tag)) {
      props[tag['@_name']] = extractText(tag);
    }
    const ip = props['host-ip'] || rh['@_name'] || '';
    const hostname = props['hostname'] || props['host-fqdn'] || props['netbios-name'] || ip;
    const mac = props['mac-address'] || '';
    const osRaw = props['operating-system'] || '';
    const credStr = String(props['Credentialed_Scan'] ?? 'true').toLowerCase();
    const isCredentialed = credStr !== 'false' && credStr !== '0' && credStr !== 'no';

    hosts.push({
      hostname,
      ip,
      mac,
      os_raw: osRaw,
      os_family: classifyOsFamily(osRaw),
      virt_platform: detectVirtPlatform(mac),
      is_credentialed: isCredentialed,
      cpes: Object.entries(props)
        .filter(([k]) => k.startsWith('cpe'))
        .map(([, v]) => v),
      last_scanned_at: props['HOST_END'] || null,
    });

    for (const item of asArray(rh?.ReportItem)) {
      const pluginId = String(item['@_pluginID'] || '');
      const pluginName = String(item['@_pluginName'] || '');
      const pluginFamily = String(item['@_pluginFamily'] || '');
      const isCompliance =
        extractText(item.compliance).toLowerCase() === 'true' ||
        item['cm:compliance-result'] !== undefined ||
        pluginFamily === 'Policy Compliance';

      if (isCompliance) {
        const checkName = extractText(item['cm:compliance-check-name']) || pluginName;
        if (UUID_ONLY_RE.test(checkName.trim()) || PREAMBLE_RE.test(checkName.trim())) {
          continue;
        }
        const rawStatus = extractText(item['cm:compliance-result']).toUpperCase() || 'UNASSESSED';
        const validStatus = ['PASSED', 'FAILED', 'CAUTION', 'WARNING', 'ERROR', 'N/A', 'UNASSESSED'].includes(
          rawStatus
        )
          ? rawStatus
          : 'UNASSESSED';

        complianceItems.push({
          host_ip: ip,
          hostname,
          plugin_id: pluginId,
          stt: extractSttFromComplianceName(checkName),
          title: checkName,
          status: validStatus,
          actual_value: extractText(item['cm:compliance-actual-value']),
          policy_value: extractText(item['cm:compliance-policy-value']),
          info: extractText(item['cm:compliance-info']),
          solution: extractText(item['cm:compliance-solution']),
          audit_file: extractText(item['cm:compliance-audit-file']),
          benchmark_name: extractText(item['cm:compliance-benchmark-name']),
          benchmark_version: extractText(item['cm:compliance-benchmark-version']),
        });
        continue;
      }

      // Exclude Info (severity 0) from VA Findings
      const severity = Number(item['@_severity'] ?? 0);
      if (severity <= 0) continue;

      const cves = asArray(item.cve).map(extractText).filter(Boolean);
      const cpes = asArray(item.cpe).map(extractText).filter(Boolean);
      const cvss3 = Number(extractText(item.cvss3_base_score) || 0) || null;
      const riskFactor = extractText(item.risk_factor);
      const desc = extractText(item.description);
      const sol = extractText(item.solution);
      const plugOut = extractText(item.plugin_output);
      const hasExploit = extractText(item.exploit_available).toLowerCase() === 'true';
      const isKev = extractText(item['cisa-known-exploited']) !== '';
      const isEol = /unsupported|end of life|eol/i.test(`${pluginName} ${desc}`);

      vaFindings.push({
        host_ip: ip,
        hostname,
        plugin_id: pluginId,
        plugin_name: pluginName,
        plugin_family: pluginFamily,
        port: String(item['@_port'] || '0'),
        protocol: String(item['@_protocol'] || 'tcp'),
        svc_name: String(item['@_svc_name'] || 'general'),
        severity,
        cvss3_base: cvss3,
        risk_level: riskFactor || (severity === 4 ? 'Critical' : severity === 3 ? 'High' : severity === 2 ? 'Medium' : 'Low'),
        cves,
        cpes,
        is_kev: isKev,
        has_exploit: hasExploit,
        is_eol: isEol,
        raw_description: desc,
        raw_solution: sol,
        plugin_output: plugOut,
        mskb: extractText(item.mskb),
      });
    }
  }

  return {
    report_name: report?.['@_name'] || 'Nessus Scan',
    hosts,
    compliance_items: complianceItems,
    va_findings: vaFindings,
  };
}

/**
 * Updates <cm:compliance-result> inside an existing .nessus XML document
 * preserving structure and adding audit-review metadata without breaking XML.
 */
export function buildUpdatedNessusXml(rawXmlContent, overrideRows) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    preserveOrder: false,
    isArray: (tagName) => ['ReportHost', 'ReportItem', 'tag'].includes(tagName),
  });
  const doc = parser.parse(rawXmlContent);
  const byHostAndTitle = new Map();
  for (const row of overrideRows) {
    const key = `${row.host_ip || ''}::${String(row.title || '').trim()}`;
    byHostAndTitle.set(key, row);
    if (row.stt) {
      byHostAndTitle.set(`${row.host_ip || ''}::STT:${row.stt}`, row);
    }
  }

  const hosts = asArray(doc?.NessusClientData_v2?.Report?.ReportHost);
  for (const rh of hosts) {
    let hostIp = rh['@_name'] || '';
    for (const tag of asArray(rh?.HostProperties?.tag)) {
      if (tag['@_name'] === 'host-ip') hostIp = extractText(tag);
    }
    for (const item of asArray(rh?.ReportItem)) {
      const isCompliance =
        extractText(item.compliance).toLowerCase() === 'true' ||
        item['cm:compliance-result'] !== undefined;
      if (!isCompliance) continue;
      const checkName = extractText(item['cm:compliance-check-name']) || item['@_pluginName'] || '';
      const stt = extractSttFromComplianceName(checkName);
      const match =
        byHostAndTitle.get(`${hostIp}::${checkName.trim()}`) ||
        (stt ? byHostAndTitle.get(`${hostIp}::STT:${stt}`) : null);
      if (match) {
        if (typeof item['cm:compliance-result'] === 'object' && item['cm:compliance-result'] !== null) {
          item['cm:compliance-result']['#text'] = match.status;
        } else {
          item['cm:compliance-result'] = match.status;
        }
        if (match.note) {
          item['cm:compliance-auditor-note'] = match.note;
        }
      }
    }
  }

  const builder = new XMLBuilder({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    format: true,
    suppressEmptyNode: false,
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + builder.build(doc);
}
