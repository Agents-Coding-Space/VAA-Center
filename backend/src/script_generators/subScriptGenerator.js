import fs from 'node:fs/promises';
import path from 'node:path';

const STORAGE_ROOT = process.env.STORAGE_ROOT || '/app/storage';

export function slugify(str) {
  return String(str || 'audit')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'audit';
}

function escapePs(str) {
  return String(str || '').replace(/'/g, "''").replace(/\r?\n/g, ' ');
}

function escapeSh(str) {
  return String(str || '').replace(/'/g, "'\"'\"'").replace(/\r?\n/g, ' ');
}

export function renderPowerShellSubScript(tc) {
  const stt = tc.stt || '0';
  const title = escapePs(tc.title);
  const checkType = String(tc.check_type || 'GENERIC').toUpperCase();
  const extra = tc.extra_fields || {};
  const expected = escapePs(tc.expected_value || '');
  const isManual = Boolean(tc.is_manual);

  let checkLogic = '';
  if (isManual) {
    checkLogic = `
    $status = "WARNING"
    $actualValue = "Manual verification required"
    $rawOutput = "Manual check [${stt}]: ${title}. Expected: ${expected}"`;
  } else if (checkType === 'REGISTRY_SETTING' && extra.reg_key) {
    const psRegKey = String(extra.reg_key)
      .replace(/^HKLM\\/i, 'HKLM:\\')
      .replace(/^HKCU\\/i, 'HKCU:\\');
    const regItem = escapePs(extra.reg_item || '');
    checkLogic = `
    $regPath = '${escapePs(psRegKey)}'
    $regName = '${regItem}'
    if (Test-Path -Path $regPath) {
        $prop = Get-ItemProperty -Path $regPath -Name $regName -ErrorAction SilentlyContinue
        if ($null -ne $prop) {
            $actualValue = [string]$prop.$regName
            $rawOutput = "$regPath\\$regName = $actualValue"
            if ("$actualValue" -eq '${expected}' -or '${expected}' -eq '') {
                $status = "PASSED"
            } else {
                $status = "FAILED"
            }
        } else {
            $actualValue = "<NOT_SET>"
            $rawOutput = "Registry item '$regName' not found under $regPath"
            $status = "FAILED"
        }
    } else {
        $actualValue = "<KEY_MISSING>"
        $rawOutput = "Registry key not found: $regPath"
        $status = "FAILED"
    }`;
  } else if (checkType === 'PASSWORD_POLICY' || checkType === 'LOCKOUT_POLICY') {
    const policyKey = escapePs(tc.policy_key || extra.password_policy || extra.lockout_policy || '');
    checkLogic = `
    $tmpCfg = Join-Path $env:TEMP ("ncs_secpol_" + [guid]::NewGuid().ToString() + ".cfg")
    secedit /export /cfg $tmpCfg /quiet | Out-Null
    $secContent = Get-Content -Path $tmpCfg -ErrorAction SilentlyContinue
    Remove-Item -Path $tmpCfg -Force -ErrorAction SilentlyContinue
    $policyKey = '${policyKey}'
    $actualValue = ($secContent | Select-String -Pattern ($policyKey -replace '_','')) -join '; '
    if (-not $actualValue) { $actualValue = ($secContent | Select-String -Pattern 'Password|Lockout') -join '; ' }
    $rawOutput = "Secedit policy [$policyKey]: $actualValue (Expected: ${expected})"
    $status = if ($actualValue) { "CAUTION" } else { "WARNING" }`;
  } else if (extra.cmd || extra.powershell_args) {
    const cmdText = escapePs(extra.cmd || extra.powershell_args);
    checkLogic = `
    $cmdOut = Invoke-Expression '${cmdText}' 2>&1 | Out-String
    $actualValue = $cmdOut.Trim()
    $rawOutput = $actualValue
    $status = if ($LASTEXITCODE -eq 0 -or $?) { "PASSED" } else { "FAILED" }`;
  } else {
    checkLogic = `
    $status = "CAUTION"
    $actualValue = "Check requires baseline verification"
    $rawOutput = "Executed generic check for ${stt} (Expected: ${expected})"`;
  }

  return `<#
.SYNOPSIS
  NCS Sub-Script Module - Testcase ${stt}
  Title       : ${title}
  CheckType   : ${checkType}
  Expected    : ${expected}
  IsManual    : ${isManual}
#>
param(
    [string]$EvidenceRef = "EV-${stt}"
)

$ErrorActionPreference = "Stop"
$status = "UNASSESSED"
$actualValue = ""
$rawOutput = ""
$errMsg = ""
$exitCode = 0
$sw = [System.Diagnostics.Stopwatch]::StartNew()

Write-Host "[NCS][${stt}] Starting check: ${title}"

try {${checkLogic}
}
catch {
    $status = "ERROR"
    $errMsg = $_.Exception.Message
    $rawOutput = "Exception in ${stt}: $errMsg"
    $exitCode = 1
    Write-Host "[NCS][${stt}] ERROR: $errMsg"
}
finally {
    $sw.Stop()
}

$resultObj = [ordered]@{
    stt          = "${stt}"
    title        = '${title}'
    status       = $status
    actual_value = $actualValue
    raw_output   = $rawOutput
    stderr       = $errMsg
    exit_code    = $exitCode
    evidence_ref = $EvidenceRef
    is_manual    = $${isManual}
    duration_ms  = [int]$sw.ElapsedMilliseconds
}

Write-Host "[NCS][${stt}] Completed with status: $status"
$resultObj | ConvertTo-Json -Depth 4 -Compress
`;
}

export function renderBashSubScript(tc) {
  const stt = tc.stt || '0';
  const title = escapeSh(tc.title);
  const checkType = String(tc.check_type || 'GENERIC').toUpperCase();
  const extra = tc.extra_fields || {};
  const expected = escapeSh(tc.expected_value || '');
  const isManual = Boolean(tc.is_manual);

  let cmdBlock = '';
  if (isManual) {
    cmdBlock = `
  STATUS="WARNING"
  ACTUAL_VALUE="Manual verification required"
  RAW_OUTPUT="Manual check [${stt}]: ${title}. Expected: ${expected}"`;
  } else if (extra.cmd) {
    cmdBlock = `
  RAW_OUTPUT="$(${extra.cmd} 2>&1)" || EXIT_CODE=$?
  ACTUAL_VALUE="$RAW_OUTPUT"
  if [ "$EXIT_CODE" -eq 0 ]; then
    STATUS="PASSED"
  else
    STATUS="FAILED"
  fi`;
  } else if (extra.file || extra.file_name) {
    const filePath = escapeSh(extra.file || extra.file_name);
    cmdBlock = `
  if [ -e '${filePath}' ]; then
    RAW_OUTPUT="$(ls -ld '${filePath}' 2>&1)"
    ACTUAL_VALUE="$RAW_OUTPUT"
    STATUS="CAUTION"
  else
    RAW_OUTPUT="File not found: ${filePath}"
    ACTUAL_VALUE="<MISSING>"
    STATUS="FAILED"
  fi`;
  } else {
    cmdBlock = `
  STATUS="CAUTION"
  ACTUAL_VALUE="Check requires baseline verification"
  RAW_OUTPUT="Generic Linux audit check ${stt} (Expected: ${expected})"`;
  }

  return `#!/usr/bin/env bash
# ====================================================================
# NCS Sub-Script Module - Testcase ${stt}
# Title     : ${title}
# CheckType : ${checkType}
# Expected  : ${expected}
# IsManual  : ${isManual}
# ====================================================================
set -u

EVIDENCE_REF="\${1:-EV-${stt}}"
STATUS="UNASSESSED"
ACTUAL_VALUE=""
RAW_OUTPUT=""
STDERR_MSG=""
EXIT_CODE=0
START_MS=$(date +%s%3N 2>/dev/null || echo 0)

echo "[NCS][${stt}] Starting check: ${title}" >&2

run_check() {${cmdBlock}
}

if ! run_check; then
  STATUS="ERROR"
  STDERR_MSG="Unhandled error executing check ${stt}"
  EXIT_CODE=1
fi

END_MS=$(date +%s%3N 2>/dev/null || echo 0)
DURATION_MS=$((END_MS - START_MS))
[ "$DURATION_MS" -lt 0 ] && DURATION_MS=0

echo "[NCS][${stt}] Completed with status: $STATUS" >&2

python3 -c '
import json, sys
print(json.dumps({
  "stt": sys.argv[1],
  "title": sys.argv[2],
  "status": sys.argv[3],
  "actual_value": sys.argv[4],
  "raw_output": sys.argv[5],
  "stderr": sys.argv[6],
  "exit_code": int(sys.argv[7]),
  "evidence_ref": sys.argv[8],
  "is_manual": sys.argv[9] == "true",
  "duration_ms": int(sys.argv[10])
}))
' "${stt}" '${title}' "$STATUS" "$ACTUAL_VALUE" "$RAW_OUTPUT" "$STDERR_MSG" "$EXIT_CODE" "$EVIDENCE_REF" "${isManual}" "$DURATION_MS"
`;
}

export async function generateSubScriptsForTemplate(auditName, osType, testcases) {
  const dirSlug = slugify(auditName);
  const targetDir = path.join(STORAGE_ROOT, 'scripts', dirSlug);
  await fs.mkdir(targetDir, { recursive: true });

  const isWindows = /win/i.test(osType || 'Windows');
  const ext = isWindows ? 'ps1' : 'sh';
  const generated = [];

  for (let i = 0; i < testcases.length; i++) {
    const tc = testcases[i];
    const safeStt = String(tc.stt || i + 1).replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileName = `tc_${safeStt}.${ext}`;
    const fullPath = path.join(targetDir, fileName);
    const relPath = path.posix.join('scripts', dirSlug, fileName);
    const content = isWindows ? renderPowerShellSubScript(tc) : renderBashSubScript(tc);
    await fs.writeFile(fullPath, content, { encoding: 'utf8', mode: 0o755 });
    generated.push({ index: i, script_path: relPath });
  }

  return generated;
}
