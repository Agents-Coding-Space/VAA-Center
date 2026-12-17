/**
 * Universal Tenable .audit parser aligned with ncs-report-toolkit (src/audit_src.py).
 * Handles <ui_metadata>, <check_type>, <group_policy>, nested <if>/<condition>/<then>/<else>,
 * <custom_item>, <report>, multi-line quoted strings, escaped quotes, preamble/UUID noise,
 * and automatic Manual check detection.
 */

const UUID_REGEX = /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi;
const PREAMBLE_RE = /(\.audit\s+from\s+CIS|\.audit\s*[-–]\s*Checklist|\bis installed\s*$|^Check if server is\b|^Server is Domain Controller|^Check distribution release|^Platform Check Warning$)/i;

function extractUiMetadata(rawContent) {
  const meta = {};
  const uiMatch = rawContent.match(/<ui_metadata>([\s\S]*?)<\/ui_metadata>/i);
  if (uiMatch) {
    const block = uiMatch[1];
    for (const tag of ['type', 'name', 'version', 'display_name']) {
      const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      if (m) meta[tag] = m[1].trim();
    }
  }
  return meta;
}

function stripPreambleAndNoise(content) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const headerComments = [];
  const cleanLines = [];
  let seenFirstTag = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!seenFirstTag && (trimmed === '' || trimmed.startsWith('#'))) {
      if (!/^#TRUSTED/i.test(trimmed)) {
        headerComments.push(trimmed.replace(/^#\s?/, ''));
      }
      continue;
    }
    if (trimmed.startsWith('<')) {
      seenFirstTag = true;
    }
    if (trimmed.startsWith('#')) {
      if (UUID_REGEX.test(trimmed) || /Copyright|Tenable|^#TRUSTED/i.test(trimmed)) {
        UUID_REGEX.lastIndex = 0;
        continue;
      }
    }
    cleanLines.push(line);
  }
  return {
    headerComments: headerComments.join('\n'),
    body: cleanLines.join('\n'),
  };
}

function parseAttributes(attrStr) {
  const attrs = {};
  const rx = /(\w+)\s*:\s*"((?:\\.|[^"\\])*)"/g;
  let m;
  while ((m = rx.exec(attrStr)) !== null) {
    attrs[m[1].toLowerCase()] = m[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return attrs;
}

function parseKeyValues(blockText) {
  const fields = {};
  const lines = blockText.split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      i++;
      continue;
    }

    const kvMatch = line.match(/^\s*([A-Za-z0-9_]+)\s*:\s*(.*)$/);
    if (!kvMatch) {
      i++;
      continue;
    }

    const key = kvMatch[1].toLowerCase();
    const rest = kvMatch[2].trim();
    let value = '';

    if (rest.startsWith('"')) {
      const buf = rest.slice(1);
      let closed = false;
      let parsed = '';

      const consumeFragment = (frag) => {
        let out = '';
        let escaped = false;
        for (let idx = 0; idx < frag.length; idx++) {
          const ch = frag[idx];
          if (escaped) {
            if (ch === '"' || ch === '\\') out += ch;
            else if (ch === 'n') out += '\n';
            else out += '\\' + ch;
            escaped = false;
            continue;
          }
          if (ch === '\\') {
            escaped = true;
            continue;
          }
          if (ch === '"') {
            closed = true;
            break;
          }
          out += ch;
        }
        if (escaped) out += '\\';
        return out;
      };

      parsed += consumeFragment(buf);
      while (!closed && i + 1 < lines.length) {
        i++;
        parsed += '\n' + consumeFragment(lines[i]);
      }
      value = parsed.trim();
    } else {
      value = rest.replace(/\s+#.*$/, '').trim();
    }

    if (fields[key] !== undefined) {
      if (Array.isArray(fields[key])) fields[key].push(value);
      else fields[key] = [fields[key], value];
    } else {
      fields[key] = value;
    }
    i++;
  }

  return fields;
}

function extractSttAndTitle(description = '') {
  const cleanDesc = String(description).replace(UUID_REGEX, '').trim();
  const cisMatch = cleanDesc.match(/^(\d+(?:\.\d+)+)\s*(?:\(([^)]*)\))?\s*(.*)$/);
  if (cisMatch) {
    return {
      stt: cisMatch[1],
      levelTag: cisMatch[2] || '',
      title: cleanDesc,
      cleanTitle: (cisMatch[3] || cleanDesc).trim(),
    };
  }
  const tcvnMatch = cleanDesc.match(/^([A-Z]{2,6}-[A-Z0-9]+-\d+)\s*(?:\(([^)]*)\))?\s*(.*)$/);
  if (tcvnMatch) {
    return {
      stt: tcvnMatch[1],
      levelTag: tcvnMatch[2] || '',
      title: cleanDesc,
      cleanTitle: (tcvnMatch[3] || cleanDesc).trim(),
    };
  }
  const stigMatch = cleanDesc.match(/^((?:V|SV)-\d+(?:\.\d+)*)\s*(.*)$/i);
  if (stigMatch) {
    return {
      stt: stigMatch[1].toUpperCase(),
      levelTag: '',
      title: cleanDesc,
      cleanTitle: (stigMatch[2] || cleanDesc).trim(),
    };
  }
  return {
    stt: '',
    levelTag: '',
    title: cleanDesc,
    cleanTitle: cleanDesc,
  };
}

function splitInfoRationaleImpact(infoText = '') {
  const text = String(infoText || '').trim();
  let rationale = '';
  let impact = '';
  let description = text;

  const ratMatch = text.match(/Rationale\s*:\s*([\s\S]*?)(?=\n\s*(?:Impact|Note|Remediation|References?)\s*:|$)/i);
  if (ratMatch) rationale = ratMatch[1].trim();
  const impMatch = text.match(/Impact\s*:\s*([\s\S]*?)(?=\n\s*(?:Rationale|Note|Remediation|References?)\s*:|$)/i);
  if (impMatch) impact = impMatch[1].trim();
  if (ratMatch || impMatch) {
    description = text
      .replace(/Rationale\s*:\s*[\s\S]*?(?=\n\s*(?:Impact|Note|Remediation|References?)\s*:|$)/i, '')
      .replace(/Impact\s*:\s*[\s\S]*?(?=\n\s*(?:Rationale|Note|Remediation|References?)\s*:|$)/i, '')
      .trim();
  }
  return { description, rationale, impact };
}

function detectManual(tagType, fields) {
  if (tagType === 'report') return true;
  const checkType = String(fields.type || '').toUpperCase();
  const desc = String(fields.description || '');
  const info = String(fields.info || '');
  const hasEvalTarget = Boolean(
    fields.cmd ||
      fields.powershell_args ||
      fields.reg_key ||
      fields.reg_item ||
      fields.file ||
      fields.file_name ||
      fields.password_policy ||
      fields.lockout_policy ||
      fields.audit_policy_subcategory ||
      fields.user_right ||
      fields.right_type ||
      fields.value_data !== undefined ||
      fields.expect ||
      fields.regex
  );
  if (!hasEvalTarget) return true;
  if (/NOTE:\s*Nessus has not performed this check|Manual Verification/i.test(desc + '\n' + info)) {
    return true;
  }
  if (checkType === 'BANNER_CHECK' && !fields.value_data) return true;
  return false;
}

function normPolicy(title) {
  const m = String(title || '').match(/'([^']{3,120})'/);
  if (m) return m[1].toLowerCase().trim();
  return String(title || '')
    .toLowerCase()
    .replace(/^\d+(?:\.\d+)+\s*(?:\([^)]*\))?\s*/, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function buildTechKeys(fields, cleanTitle) {
  const policyKey =
    fields.password_policy ||
    fields.lockout_policy ||
    fields.audit_policy_subcategory ||
    fields.user_right ||
    fields.right_type ||
    fields.svc_name ||
    fields.system ||
    normPolicy(cleanTitle);

  const techKey =
    fields.reg_key && fields.reg_item
      ? `${fields.reg_key}\\${fields.reg_item}`
      : fields.reg_item ||
        fields.reg_key ||
        fields.audit_policy_subcategory ||
        fields.right_type ||
        fields.file ||
        fields.file_name ||
        fields.cmd ||
        fields.powershell_args ||
        fields.key_item ||
        '';
  return {
    policy_key: String(policyKey).trim().slice(0, 250),
    tech_key: String(techKey).trim().slice(0, 250),
  };
}

export function parseAuditContent(rawContent, fileName = 'uploaded.audit') {
  const uiMeta = extractUiMetadata(rawContent);
  const { headerComments, body } = stripPreambleAndNoise(rawContent);

  let osType = 'Windows';
  let benchmarkName = uiMeta.display_name || uiMeta.name || fileName.replace(/\.audit$/i, '');
  let benchmarkVersion = uiMeta.version || '';
  let standard = uiMeta.type || 'CIS';

  const checkTypeTag = body.match(/<check_type\s*:\s*([^>]+)>/i);
  if (checkTypeTag) {
    const firstQuoted = checkTypeTag[1].match(/"([^"]+)"/);
    if (firstQuoted) osType = firstQuoted[1];
  }

  const groupPolicyTag = body.match(/<group_policy\s*:\s*"([^"]+)">/i);
  if (groupPolicyTag && !uiMeta.display_name) {
    benchmarkName = groupPolicyTag[1].trim();
  }

  if (!benchmarkVersion) {
    const benchMeta = (headerComments + ' ' + benchmarkName).match(/v(\d+\.\d+(?:\.\d+)?)/i);
    if (benchMeta) benchmarkVersion = benchMeta[1];
  }
  if (/TCVN/i.test(headerComments + ' ' + fileName)) standard = 'TCVN';
  else if (/STIG/i.test(headerComments + ' ' + fileName)) standard = 'STIG';

  const items = [];
  const seenStts = new Set();
  const stack = [];
  const tagRegex = /<\/?(check_type|group_policy|if|condition|then|else|custom_item|report)(?:\s+[^>]*)?(?:\s*:[^>]*)?>/gi;
  let match;
  let customStart = -1;
  let currentTag = null;
  let currentAttrs = {};

  while ((match = tagRegex.exec(body)) !== null) {
    const fullTag = match[0];
    const tagName = match[1].toLowerCase();
    const isClosing = fullTag.startsWith('</');

    if (tagName === 'if' || tagName === 'condition' || tagName === 'then' || tagName === 'else') {
      if (!isClosing) {
        stack.push(tagName);
      } else {
        while (stack.length > 0) {
          const popped = stack.pop();
          if (popped === tagName) break;
        }
      }
      continue;
    }

    if (tagName === 'custom_item' || tagName === 'report') {
      if (!isClosing) {
        customStart = match.index + fullTag.length;
        currentTag = tagName;
        const colonIdx = fullTag.indexOf(':');
        currentAttrs = colonIdx !== -1 ? parseAttributes(fullTag.slice(colonIdx + 1, -1)) : {};
        if (!currentAttrs.type) {
          currentAttrs = parseAttributes(fullTag.slice(tagName.length + 1, -1));
        }
      } else if (customStart !== -1 && currentTag === tagName) {
        const blockContent = body.slice(customStart, match.index);
        const branchContext = stack[stack.length - 1] || 'root';
        customStart = -1;
        currentTag = null;

        const fields = parseKeyValues(blockContent);
        if (currentAttrs.type && !fields.type) {
          fields.type = currentAttrs.type;
        }

        const parsedTitle = extractSttAndTitle(fields.description || '');
        if (!parsedTitle.title || PREAMBLE_RE.test(parsedTitle.title)) {
          continue;
        }
        // Skip <report> inside <then>/<else> when it echoes an already-parsed <custom_item> STT
        if (tagName === 'report' && (branchContext === 'then' || branchContext === 'else')) {
          if (!parsedTitle.stt || seenStts.has(parsedTitle.stt)) {
            continue;
          }
        }
        if (parsedTitle.stt) {
          seenStts.add(parsedTitle.stt);
        }

        const { description, rationale, impact } = splitInfoRationaleImpact(fields.info || '');
        const isManual = detectManual(tagName, fields);
        const { policy_key, tech_key } = buildTechKeys(fields, parsedTitle.title);

        const knownKeys = new Set(['type', 'description', 'info', 'solution', 'reference', 'value_data']);
        const extraFields = { ...currentAttrs };
        for (const [k, v] of Object.entries(fields)) {
          if (!knownKeys.has(k)) extraFields[k] = v;
        }
        extraFields._tag = tagName;
        extraFields._branch = branchContext;

        const commandOrCondition =
          fields.cmd ||
          fields.powershell_args ||
          (fields.reg_key ? `${fields.reg_key}\\${fields.reg_item || ''}` : '') ||
          fields.audit_policy_subcategory ||
          fields.right_type ||
          fields.user_right ||
          fields.file ||
          fields.file_name ||
          fields.password_policy ||
          fields.lockout_policy ||
          '';

        items.push({
          stt: parsedTitle.stt || String(items.length + 1),
          title: parsedTitle.title || `Item ${items.length + 1}`,
          description: description || fields.info || '',
          rationale,
          impact,
          solution: fields.solution || '',
          check_type: fields.type || (tagName === 'report' ? 'MANUAL_REPORT' : 'GENERIC'),
          command_or_condition: String(commandOrCondition),
          expected_value:
            fields.value_data !== undefined ? String(fields.value_data) : fields.expect || '',
          reference: fields.reference || '',
          is_manual: isManual,
          extra_fields: extraFields,
          policy_key,
          tech_key,
        });
      }
    }
  }

  return {
    os_type: osType,
    standard,
    benchmark_name: benchmarkName,
    benchmark_version: benchmarkVersion,
    testcases: items,
  };
}
