import path from 'node:path';
import { PassThrough } from 'node:stream';
import archiver from 'archiver';
import { query, createHttpError } from '../models/db.js';
import {
  renderPowerShellSubScript,
  renderBashSubScript,
  slugify,
} from '../script_generators/subScriptGenerator.js';
import {
  renderPowerShellMasterScript,
  renderBashMasterScript,
} from '../script_generators/masterScriptGenerator.js';
import { executeMaskedAiCall } from './aiService.js';

async function loadSourceChecklist({ source_type = 'TEMPLATE', source_id, testcase_ids = [] }, user) {
  const isCustom = String(source_type).toUpperCase() === 'CUSTOM';
  let checklist;
  let categories = [];
  let testcases = [];

  if (isCustom) {
    const ccRes = await query('SELECT * FROM custom_checklists WHERE id = $1', [source_id]);
    if (ccRes.rows.length === 0) throw createHttpError(404, 'Custom checklist not found', 'NOT_FOUND');
    checklist = ccRes.rows[0];
    if (checklist.visibility === 'PRIVATE' && checklist.owner_id !== user.id && user.role !== 'ADMIN') {
      throw createHttpError(403, 'Forbidden', 'FORBIDDEN');
    }
    const [catsRes, tcsRes] = await Promise.all([
      query('SELECT * FROM custom_categories WHERE custom_checklist_id = $1 ORDER BY sort_order, id', [source_id]),
      query('SELECT * FROM custom_testcases WHERE custom_checklist_id = $1 ORDER BY sort_order, id', [source_id]),
    ]);
    categories = catsRes.rows;
    testcases = tcsRes.rows;
  } else {
    const tRes = await query('SELECT * FROM template_checklists WHERE id = $1', [source_id]);
    if (tRes.rows.length === 0) throw createHttpError(404, 'Template checklist not found', 'NOT_FOUND');
    checklist = {
      ...tRes.rows[0],
      code: slugify(tRes.rows[0].name).toUpperCase().slice(0, 20),
    };
    const [catsRes, tcsRes] = await Promise.all([
      query('SELECT * FROM template_categories WHERE template_id = $1 ORDER BY sort_order, id', [source_id]),
      query('SELECT * FROM template_testcases WHERE template_id = $1 ORDER BY sort_order, id', [source_id]),
    ]);
    categories = catsRes.rows;
    testcases = tcsRes.rows;
  }

  const selectedIds = Array.isArray(testcase_ids) && testcase_ids.length > 0
    ? new Set(testcase_ids.map(Number))
    : null;

  const chosen = selectedIds
    ? testcases.filter((tc) => selectedIds.has(Number(tc.id)))
    : testcases;

  return { checklist, categories, testcases: chosen };
}

function buildSinglePowerShellScript(checklist, subFiles, timeoutSec, includeSha256) {
  const entries = subFiles
    .map((f) => {
      const b64 = Buffer.from(f.content, 'utf8').toString('base64');
      const safeTitle = String(f.title || '').replace(/'/g, "''");
      return `    @{ stt = "${f.stt}"; title = '${safeTitle}'; is_manual = $${Boolean(f.is_manual)}; code_b64 = "${b64}" }`;
    })
    .join('\n');

  const shaBlock = includeSha256
    ? `$EvidenceSha256 = (Get-FileHash -Path $EvidenceTxtPath -Algorithm SHA256).Hash.ToLower()
$ResultSha256 = (Get-FileHash -Path $ResultJsonPath -Algorithm SHA256).Hash.ToLower()
Set-Content -Path (Join-Path $OutputDir "hashes.sha256") -Value "$ResultSha256  result.json\`n$EvidenceSha256  evidence_raw.txt" -Encoding UTF8`
    : `$EvidenceSha256 = ""`;

  return `<#
.SYNOPSIS
  NCS VA-Audit Center - Standalone Single-File Audit Script (Windows)
  Checklist : ${checklist.name} (${checklist.code})
  Checks    : ${subFiles.length}
  Timeout   : ${timeoutSec}s per check
#>
param(
    [int]$TimeoutSeconds = ${timeoutSec},
    [string]$OutputDir = (Join-Path $PSScriptRoot ("output_" + (Get-Date -Format "yyyyMMdd_HHmmss")))
)

$ErrorActionPreference = "Continue"
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$ResultJsonPath = Join-Path $OutputDir "result.json"
$EvidenceTxtPath = Join-Path $OutputDir "evidence_raw.txt"
$StartedAt = (Get-Date).ToUniversalTime().ToString("o")
$Hostname = $env:COMPUTERNAME
$IpAddr = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notmatch '^127\\.' } | Select-Object -First 1 -ExpandProperty IPAddress)
$MacAddr = (Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' } | Select-Object -First 1 -ExpandProperty MacAddress)
$ExecUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name

Set-Content -Path $EvidenceTxtPath -Value "NCS SINGLE-FILE AUDIT | Host: $Hostname ($IpAddr) | Started: $StartedAt\`n" -Encoding UTF8

$Checks = @(
${entries}
)

$Results = @()
foreach ($tc in $Checks) {
    $evRef = "EV-$($tc.stt)"
    $tcStart = Get-Date
    $status = "UNASSESSED"
    $actual = ""
    $rawOut = ""
    $exitCode = 0
    if ($tc.is_manual) {
        $status = "WARNING"
        $actual = "Manual verification required"
        $rawOut = "Manual check flagged"
    } else {
        $tmpSub = Join-Path $env:TEMP ("ncs_tc_" + [guid]::NewGuid().ToString() + ".ps1")
        try {
            $scriptBytes = [System.Convert]::FromBase64String($tc.code_b64)
            [System.IO.File]::WriteAllBytes($tmpSub, $scriptBytes)
            $job = Start-Job -ScriptBlock { param($p, $r) & $p -EvidenceRef $r } -ArgumentList $tmpSub, $evRef
            $done = Wait-Job -Job $job -Timeout $TimeoutSeconds
            if ($null -eq $done) {
                Stop-Job -Job $job -Force
                Remove-Job -Job $job -Force
                $status = "ERROR"
                $rawOut = "Timeout after \${TimeoutSeconds}s"
                $exitCode = 124
            } else {
                $out = Receive-Job -Job $job 2>&1 | Out-String
                Remove-Job -Job $job -Force
                $jsonLine = ($out -split "\`r?\`n" | Where-Object { $_.Trim().StartsWith('{') } | Select-Object -Last 1)
                if ($jsonLine) {
                    $p = $jsonLine | ConvertFrom-Json
                    $status = $p.status
                    $actual = [string]$p.actual_value
                    $rawOut = [string]$p.raw_output
                    $exitCode = [int]$p.exit_code
                } else {
                    $status = "ERROR"
                    $rawOut = $out
                    $exitCode = 1
                }
            }
        } finally {
            Remove-Item -Path $tmpSub -Force -ErrorAction SilentlyContinue
        }
    }
    $dur = [int]((Get-Date) - $tcStart).TotalMilliseconds
    Add-Content -Path $EvidenceTxtPath -Value "[EVIDENCE:$evRef] STT=$($tc.stt) Exit=$exitCode\`n$rawOut\`n[/EVIDENCE:$evRef]\`n" -Encoding UTF8
    $Results += [ordered]@{ stt = $tc.stt; status = $status; actual_value = $actual; raw_output = $rawOut; evidence_ref = $evRef; duration_ms = $dur }
}

$FinishedAt = (Get-Date).ToUniversalTime().ToString("o")
$EvidenceSha256 = ""
${includeSha256 ? '$EvidenceSha256 = (Get-FileHash -Path $EvidenceTxtPath -Algorithm SHA256).Hash.ToLower()' : ''}
$Payload = [ordered]@{
    schema_version = "1.0"
    checklist_code = "${checklist.code}"
    host = [ordered]@{ hostname = $Hostname; ip = $IpAddr; mac = $MacAddr; executed_by = $ExecUser; started_at = $StartedAt; finished_at = $FinishedAt }
    evidence_file = "evidence_raw.txt"
    evidence_sha256 = $EvidenceSha256
    results = $Results
}
$Payload | ConvertTo-Json -Depth 6 | Set-Content -Path $ResultJsonPath -Encoding UTF8
${shaBlock}
Write-Host "[NCS] Completed ${subFiles.length} checks -> $OutputDir"
`;
}

function buildSingleBashScript(checklist, subFiles, timeoutSec, includeSha256) {
  const rows = subFiles
    .map((f) => {
      const b64 = Buffer.from(f.content, 'utf8').toString('base64');
      const safeTitle = String(f.title || '').replace(/\|/g, '/');
      return `${f.stt}|${safeTitle}|${f.is_manual ? '1' : '0'}|${b64}`;
    })
    .join('\n');

  const shaCmd = includeSha256
    ? `RES_SHA="$(sha256sum "$RESULT_JSON" | awk '{print $1}')"; EV_SHA="$(sha256sum "$EVIDENCE_TXT" | awk '{print $1}')"
printf '%s  result.json\\n%s  evidence_raw.txt\\n' "$RES_SHA" "$EV_SHA" > "$OUT_DIR/hashes.sha256"`
    : `EV_SHA=""`;

  return `#!/usr/bin/env bash
# ====================================================================
# NCS VA-Audit Center - Standalone Single-File Audit Script (Linux)
# Checklist : ${checklist.name} (${checklist.code})
# Checks    : ${subFiles.length}
# Timeout   : ${timeoutSec}s per check
# ====================================================================
set -u
SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
TIMEOUT_SEC="\${SUBSCRIPT_TIMEOUT_SEC:-${timeoutSec}}"
OUT_DIR="$SCRIPT_DIR/output_$(date -u +%Y%m%d_%H%M%S)"
mkdir -p "$OUT_DIR"
RESULT_JSON="$OUT_DIR/result.json"
EVIDENCE_TXT="$OUT_DIR/evidence_raw.txt"
STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
HOST_NAME="$(hostname -f 2>/dev/null || hostname)"
HOST_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
HOST_MAC="$(ip link show 2>/dev/null | awk '/link\\/ether/ {print $2; exit}')"
EXEC_USER="$(whoami)"
OS_RAW="$(grep PRETTY_NAME /etc/os-release 2>/dev/null | cut -d= -f2 | tr -d '"')"

printf 'NCS SINGLE-FILE AUDIT | Host: %s (%s) | Started: %s\\n\\n' "$HOST_NAME" "$HOST_IP" "$STARTED_AT" > "$EVIDENCE_TXT"
TMP_ITEMS="$OUT_DIR/.items.jsonl"
: > "$TMP_ITEMS"

while IFS='|' read -r STT TITLE IS_MANUAL CODE_B64; do
  [ -z "$STT" ] && continue
  EV_REF="EV-$STT"
  STATUS="UNASSESSED"
  ACTUAL=""
  RAW_OUT=""
  EXIT_CODE=0
  if [ "$IS_MANUAL" = "1" ]; then
    STATUS="WARNING"
    ACTUAL="Manual verification required"
    RAW_OUT="Manual check flagged"
  else
    TMP_SUB="$OUT_DIR/.tc_sub.sh"
    printf '%s' "$CODE_B64" | base64 -d > "$TMP_SUB"
    chmod +x "$TMP_SUB"
    OUT_STR="$(timeout "$TIMEOUT_SEC" bash "$TMP_SUB" "$EV_REF" 2>&1)"
    EXIT_CODE=$?
    rm -f "$TMP_SUB"
    if [ "$EXIT_CODE" -eq 124 ]; then
      STATUS="ERROR"
      RAW_OUT="Timeout after \${TIMEOUT_SEC}s"
    else
      JSON_LINE="$(printf '%s\\n' "$OUT_STR" | grep -E '^\\{' | tail -n 1)"
      if [ -n "$JSON_LINE" ]; then
        STATUS="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get("status","ERROR"))' "$JSON_LINE" 2>/dev/null || echo ERROR)"
        ACTUAL="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get("actual_value",""))' "$JSON_LINE" 2>/dev/null || echo '')"
        RAW_OUT="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get("raw_output",""))' "$JSON_LINE" 2>/dev/null || echo '')"
      else
        STATUS="ERROR"
        RAW_OUT="$OUT_STR"
      fi
    fi
  fi
  printf '[EVIDENCE:%s] STT=%s Exit=%s\\n%s\\n[/EVIDENCE:%s]\\n\\n' "$EV_REF" "$STT" "$EXIT_CODE" "$RAW_OUT" "$EV_REF" >> "$EVIDENCE_TXT"
  python3 -c 'import json,sys; print(json.dumps({"stt":sys.argv[1],"status":sys.argv[2],"actual_value":sys.argv[3],"raw_output":sys.argv[4][:1024],"evidence_ref":sys.argv[5],"duration_ms":0}))' "$STT" "$STATUS" "$ACTUAL" "$RAW_OUT" "$EV_REF" >> "$TMP_ITEMS"
done << 'NCS_CHECKS_EOF'
${rows}
NCS_CHECKS_EOF

FINISHED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
${includeSha256 ? 'EV_SHA="$(sha256sum "$EVIDENCE_TXT" | awk \'{print $1}\')"' : 'EV_SHA=""'}
python3 - "$TMP_ITEMS" "$RESULT_JSON" "${checklist.code}" "$HOST_NAME" "$HOST_IP" "$HOST_MAC" "$OS_RAW" "$EXEC_USER" "$STARTED_AT" "$FINISHED_AT" "$EV_SHA" << 'PY_OUT'
import json, sys
items = [json.loads(line) for line in open(sys.argv[1], encoding="utf-8") if line.strip()]
payload = {
    "schema_version": "1.0",
    "checklist_code": sys.argv[3],
    "host": {"hostname": sys.argv[4], "ip": sys.argv[5], "mac": sys.argv[6], "os_raw": sys.argv[7], "executed_by": sys.argv[8], "started_at": sys.argv[9], "finished_at": sys.argv[10]},
    "evidence_file": "evidence_raw.txt",
    "evidence_sha256": sys.argv[11],
    "results": items,
}
with open(sys.argv[2], "w", encoding="utf-8") as f:
    json.dump(payload, f, ensure_ascii=False, indent=2)
PY_OUT
rm -f "$TMP_ITEMS"
${shaCmd}
echo "[NCS] Completed ${subFiles.length} checks -> $OUT_DIR"
`;
}

export async function previewChecklistScripts(params, user) {
  const {
    source_type = 'TEMPLATE',
    source_id,
    os_type,
    package_mode = 'bundle',
    testcase_ids = [],
    timeout_seconds = 45,
    include_sha256 = true,
  } = params;

  if (!source_id) throw createHttpError(400, 'source_id is required', 'BAD_REQUEST');
  const { checklist, testcases } = await loadSourceChecklist({ source_type, source_id, testcase_ids }, user);
  const resolvedOs = os_type || checklist.os_type || 'Windows';
  const isWin = /win/i.test(resolvedOs);
  const ext = isWin ? 'ps1' : 'sh';
  const timeoutSec = Math.max(5, Math.min(600, Number(timeout_seconds) || 45));

  const subFiles = testcases.map((tc) => {
    const subName = `tc_${slugify(tc.stt)}_${tc.id}.${ext}`;
    const content = isWin ? renderPowerShellSubScript(tc) : renderBashSubScript(tc);
    return {
      path: `scripts/${subName}`,
      name: subName,
      is_master: false,
      testcase_id: tc.id,
      stt: tc.stt,
      title: tc.title_vi || tc.title,
      is_manual: Boolean(tc.is_manual),
      content,
    };
  });

  if (package_mode === 'single') {
    const singleName = `audit_${slugify(checklist.code || checklist.name)}.${ext}`;
    const singleContent = isWin
      ? buildSinglePowerShellScript(checklist, subFiles, timeoutSec, Boolean(include_sha256))
      : buildSingleBashScript(checklist, subFiles, timeoutSec, Boolean(include_sha256));

    return {
      checklist: { id: checklist.id, code: checklist.code, name: checklist.name, os_type: resolvedOs },
      os_type: isWin ? 'Windows' : 'Linux',
      package_mode: 'single',
      timeout_seconds: timeoutSec,
      include_sha256: Boolean(include_sha256),
      files: [
        {
          path: singleName,
          name: singleName,
          is_master: true,
          testcase_id: null,
          stt: 'MASTER',
          title: 'Script Gộp (Standalone)',
          is_manual: false,
          content: singleContent,
        },
        ...subFiles,
      ],
    };
  }

  const normalizedForMaster = subFiles.map((sf, idx) => ({
    ...testcases[idx],
    script_path: sf.path,
  }));
  const masterName = isWin ? 'master_audit.ps1' : 'master_audit.sh';
  let masterContent = isWin
    ? renderPowerShellMasterScript(checklist, normalizedForMaster, timeoutSec)
    : renderBashMasterScript(checklist, normalizedForMaster, timeoutSec);

  if (!include_sha256 && isWin) {
    masterContent = masterContent.replace(/Set-Content -Path \$HashesPath[^\n]+\n?/, '');
  } else if (!include_sha256 && !isWin) {
    masterContent = masterContent.replace(/printf '%s\s+result\.json[^\n]+\n?/, '');
  }

  return {
    checklist: { id: checklist.id, code: checklist.code, name: checklist.name, os_type: resolvedOs },
    os_type: isWin ? 'Windows' : 'Linux',
    package_mode: 'bundle',
    timeout_seconds: timeoutSec,
    include_sha256: Boolean(include_sha256),
    files: [
      {
        path: masterName,
        name: masterName,
        is_master: true,
        testcase_id: null,
        stt: 'MASTER',
        title: 'Master Orchestrator',
        is_manual: false,
        content: masterContent,
      },
      ...subFiles,
    ],
  };
}

export async function createDownloadArchive({ os_type = 'Windows', package_mode = 'bundle', bundle_name = 'ncs_audit', files = [], timeout_seconds = 45, include_sha256 = true }) {
  if (!Array.isArray(files) || files.length === 0) {
    throw createHttpError(400, 'files array is required', 'BAD_REQUEST');
  }
  const isWin = /win/i.test(os_type);
  const ext = isWin ? 'ps1' : 'sh';
  const safeBase = slugify(bundle_name || 'ncs_audit');

  if (package_mode === 'single') {
    const subFiles = files.filter((f) => !f.is_master && f.stt !== 'MASTER');
    const masterFile = files.find((f) => f.is_master || f.stt === 'MASTER');
    // Re-assemble single file if user edited individual sub-scripts, otherwise use edited master file directly
    const content = subFiles.length > 0
      ? (isWin
          ? buildSinglePowerShellScript({ name: bundle_name, code: safeBase.toUpperCase() }, subFiles, timeout_seconds, include_sha256)
          : buildSingleBashScript({ name: bundle_name, code: safeBase.toUpperCase() }, subFiles, timeout_seconds, include_sha256))
      : (masterFile?.content || files[0].content);

    return {
      contentType: 'text/plain; charset=utf-8',
      fileName: `${safeBase}_audit.${ext}`,
      buffer: Buffer.from(content, 'utf8'),
    };
  }

  const archive = archiver('zip', { zlib: { level: 9 } });
  const pass = new PassThrough();
  const chunks = [];
  pass.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => {
    pass.on('end', () => resolve(Buffer.concat(chunks)));
    archive.on('error', reject);
  });
  archive.pipe(pass);
  for (const f of files) {
    const rel = String(f.path || f.name || 'script.txt').replace(/^\/+/, '');
    archive.append(String(f.content || ''), { name: rel, mode: 0o755 });
  }
  await archive.finalize();
  const buffer = await done;
  return {
    contentType: 'application/zip',
    fileName: `${safeBase}_bundle.zip`,
    buffer,
  };
}

export async function aiAssistGenerateScript({ os_type = 'Windows', testcase, userId }) {
  const isWin = /win/i.test(os_type);
  const langLabel = isWin ? 'PowerShell (.ps1)' : 'Bash (.sh)';
  const out = await executeMaskedAiCall({
    projectId: null,
    userId,
    promptKey: 'script_assist',
    systemOverride: `Ban la ky su tu dong hoa kiem toan Read-Only. Hay viet script ${langLabel} AN TOAN (chi doc, khong sua cau hinh he thong) cho tieu chi audit sau va bat buoc in ra 1 dong JSON cuoi cung gom: {"stt":"...","title":"...","status":"PASSED|FAILED|WARNING|ERROR","actual_value":"...","raw_output":"...","exit_code":0}. Chi tra ve ma nguon sach.`,
    payloadObj: testcase,
  });
  const cleaned = String(out.unmasked_response || '')
    .replace(/^```(?:powershell|ps1|bash|sh)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  return { script: cleaned };
}
