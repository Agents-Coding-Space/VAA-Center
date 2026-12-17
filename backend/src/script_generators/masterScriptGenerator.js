import fs from 'node:fs/promises';
import path from 'node:path';
import archiver from 'archiver';
import { createWriteStream } from 'node:fs';
import { slugify } from './subScriptGenerator.js';

const STORAGE_ROOT = process.env.STORAGE_ROOT || '/app/storage';

export function renderMergedPsSubScript(customTc, memberScripts) {
  const stt = customTc.stt;
  const title = String(customTc.title || '').replace(/'/g, "''");
  const blocks = memberScripts
    .map(
      (s, idx) => `
    # --- Merged member ${idx + 1}: ${s.relPath} ---
    try {
      $subOut = & (Join-Path $PSScriptRoot '${path.basename(s.relPath)}') -EvidenceRef ($EvidenceRef + "_m${idx + 1}")
      $parsed = $subOut | ConvertFrom-Json
      $subResults += $parsed
    } catch {
      $subResults += @{ stt = "${stt}"; status = "ERROR"; raw_output = $_.Exception.Message }
    }`
    )
    .join('\n');

  return `<#
.SYNOPSIS
  NCS Merged Sub-Script - Custom Testcase ${stt}
  Title: ${title}
  MappedTemplateSTTs: ${JSON.stringify(customTc.mapped_template_stts || [])}
#>
param([string]$EvidenceRef = "EV-${stt}")
$ErrorActionPreference = "Stop"
$subResults = @()
$sw = [System.Diagnostics.Stopwatch]::StartNew()
try {
${blocks}
    $statuses = $subResults | ForEach-Object { $_.status }
    $finalStatus = "PASSED"
    if ($statuses -contains "ERROR") { $finalStatus = "ERROR" }
    elseif ($statuses -contains "FAILED") { $finalStatus = "FAILED" }
    elseif ($statuses -contains "WARNING") { $finalStatus = "WARNING" }
    elseif ($statuses -contains "CAUTION") { $finalStatus = "CAUTION" }
    $combinedOut = ($subResults | ForEach-Object { "[$($_.status)] $($_.raw_output)" }) -join "\`n"
    $actual = ($subResults | ForEach-Object { $_.actual_value }) -join "; "
} catch {
    $finalStatus = "ERROR"
    $combinedOut = $_.Exception.Message
    $actual = "ERROR"
} finally {
    $sw.Stop()
}
[ordered]@{
    stt = "${stt}"
    title = '${title}'
    status = $finalStatus
    actual_value = $actual
    raw_output = $combinedOut
    stderr = ""
    exit_code = if ($finalStatus -eq "ERROR") { 1 } else { 0 }
    evidence_ref = $EvidenceRef
    is_manual = $${Boolean(customTc.is_manual)}
    duration_ms = [int]$sw.ElapsedMilliseconds
} | ConvertTo-Json -Depth 4 -Compress
`;
}

export function renderMergedBashSubScript(customTc, memberScripts) {
  const stt = customTc.stt;
  const title = String(customTc.title || '').replace(/'/g, "'\"'\"'");
  const calls = memberScripts
    .map(
      (s, idx) => `
OUT_${idx}=$(bash "$SCRIPT_DIR/${path.basename(s.relPath)}" "\${EVIDENCE_REF}_m${idx + 1}" 2>/dev/null || echo '{"status":"ERROR","raw_output":"Member failed"}')`
    )
    .join('\n');

  return `#!/usr/bin/env bash
# NCS Merged Sub-Script - Custom Testcase ${stt}
# MappedTemplateSTTs: ${JSON.stringify(customTc.mapped_template_stts || [])}
set -u
SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
EVIDENCE_REF="\${1:-EV-${stt}}"
${calls}
python3 -c '
import json, sys
items = [json.loads(x) for x in sys.argv[2:]]
statuses = [i.get("status","UNASSESSED") for i in items]
final = "PASSED"
for s in ("ERROR","FAILED","WARNING","CAUTION"):
    if s in statuses:
        final = s
        break
print(json.dumps({
  "stt": "${stt}",
  "title": sys.argv[1],
  "status": final,
  "actual_value": "; ".join(str(i.get("actual_value","")) for i in items),
  "raw_output": "\\n".join(f"[{i.get(\"status\")}] {i.get(\"raw_output\")}" for i in items),
  "stderr": "",
  "exit_code": 1 if final == "ERROR" else 0,
  "evidence_ref": "${stt}",
  "is_manual": ${Boolean(customTc.is_manual) ? 'True' : 'False'},
  "duration_ms": sum(int(i.get("duration_ms",0)) for i in items)
}))
' '${title}' ${memberScripts.map((_, idx) => `"$OUT_${idx}"`).join(' ')}
`;
}

export function renderPowerShellMasterScript(checklist, testcases, timeoutSec = 45) {
  const tcEntries = testcases
    .map(
      (tc) =>
        `    @{ stt = "${tc.stt}"; title = '${String(tc.title || '').replace(/'/g, "''")}'; script = "scripts/${path.basename(tc.script_path || `tc_${tc.stt}.ps1`)}"; is_manual = $${Boolean(tc.is_manual)} }`
    )
    .join('\n');

  return `<#
.SYNOPSIS
  NCS VA-Audit Center - Master Orchestrator Script
  Checklist : ${checklist.name} (${checklist.code})
  Timeout   : ${timeoutSec}s per sub-script
  NOTE      : Orchestrator ONLY. Collects host info, enforces timeout, captures raw evidence,
              outputs result.json + evidence_raw.txt + SHA-256 hashes.
#>
param(
    [int]$TimeoutSeconds = ${timeoutSec},
    [string]$OutputDir = (Join-Path $PSScriptRoot ("output_" + (Get-Date -Format "yyyyMMdd_HHmmss")))
)

$ErrorActionPreference = "Continue"
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$ResultJsonPath = Join-Path $OutputDir "result.json"
$EvidenceTxtPath = Join-Path $OutputDir "evidence_raw.txt"
$HashesPath = Join-Path $OutputDir "hashes.sha256"

$StartedAt = (Get-Date).ToUniversalTime().ToString("o")
$Hostname = $env:COMPUTERNAME
$IpAddr = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notmatch '^127\.' } | Select-Object -First 1 -ExpandProperty IPAddress)
$MacAddr = (Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' } | Select-Object -First 1 -ExpandProperty MacAddress)
$ExecUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name

Write-Host "===================================================================="
Write-Host "NCS MASTER AUDIT RUNNER | Host: $Hostname ($IpAddr) | Timeout: \${TimeoutSeconds}s"
Write-Host "===================================================================="

$EvidenceHeader = @"
====================================================================
NCS VA-AUDIT CENTER - MASTER SCRIPT RAW EVIDENCE
Checklist    : ${checklist.name} (${checklist.code})
Hostname     : $Hostname
IP Address   : $IpAddr
MAC Address  : $MacAddr
Executed By  : $ExecUser
Started At   : $StartedAt
====================================================================

"@
Set-Content -Path $EvidenceTxtPath -Value $EvidenceHeader -Encoding UTF8

$Testcases = @(
${tcEntries}
)

$Results = @()
$MaxEvidenceChars = 32768
$MaxJsonRawChars = 1024

foreach ($tc in $Testcases) {
    $evRef = "EV-$($tc.stt)"
    $scriptFullPath = Join-Path $PSScriptRoot $tc.script
    $tcStart = Get-Date
    Write-Host "[MASTER] Running $($tc.stt) - $($tc.title)..."

    $status = "UNASSESSED"
    $actual = ""
    $rawOut = ""
    $errOut = ""
    $exitCode = 0

    try {
        if ($tc.is_manual) {
            $status = "WARNING"
            $actual = "Manual verification required"
            $rawOut = "Manual check flagged by Master-Script"
        } elseif (-not (Test-Path $scriptFullPath)) {
            $status = "ERROR"
            $errOut = "Sub-script missing: $scriptFullPath"
            $exitCode = 1
        } else {
            $job = Start-Job -ScriptBlock {
                param($p, $r)
                & $p -EvidenceRef $r
            } -ArgumentList $scriptFullPath, $evRef

            $finished = Wait-Job -Job $job -Timeout $TimeoutSeconds
            if ($null -eq $finished) {
                Stop-Job -Job $job -Force
                Remove-Job -Job $job -Force
                $status = "ERROR"
                $errOut = "Timeout after \${TimeoutSeconds}s"
                $rawOut = "Sub-script timed out and was terminated safely."
                $exitCode = 124
            } else {
                $jobOut = Receive-Job -Job $job 2>&1 | Out-String
                Remove-Job -Job $job -Force
                $jsonLine = ($jobOut -split "\`r?\`n" | Where-Object { $_.Trim().StartsWith('{') } | Select-Object -Last 1)
                if ($jsonLine) {
                    $parsed = $jsonLine | ConvertFrom-Json
                    $status = $parsed.status
                    $actual = [string]$parsed.actual_value
                    $rawOut = [string]$parsed.raw_output
                    $errOut = [string]$parsed.stderr
                    $exitCode = [int]$parsed.exit_code
                } else {
                    $status = "ERROR"
                    $rawOut = $jobOut
                    $errOut = "Sub-script did not emit structured JSON"
                    $exitCode = 1
                }
            }
        }
    } catch {
        $status = "ERROR"
        $errOut = $_.Exception.Message
        $exitCode = 1
    }

    $durationMs = [int]((Get-Date) - $tcStart).TotalMilliseconds
    if ($rawOut.Length -gt $MaxEvidenceChars) {
        $rawOut = $rawOut.Substring(0, $MaxEvidenceChars) + "\`n...[TRUNCATED_AT_32KB]..."
    }

    $evBlock = @"
[EVIDENCE:$evRef]
STT      : $($tc.stt)
Title    : $($tc.title)
Command  : $($tc.script)
ExitCode : $exitCode
--- STDOUT ---
$rawOut
--- STDERR ---
$errOut
[/EVIDENCE:$evRef]

"@
    Add-Content -Path $EvidenceTxtPath -Value $evBlock -Encoding UTF8

    $jsonPreview = $rawOut
    if ($jsonPreview.Length -gt $MaxJsonRawChars) {
        $jsonPreview = $jsonPreview.Substring(0, 400) + "...[SEE_EVIDENCE:$evRef]..." + $jsonPreview.Substring($jsonPreview.Length - 200)
    }

    $Results += [ordered]@{
        stt = $tc.stt
        status = $status
        actual_value = $actual
        raw_output = $jsonPreview
        evidence_ref = $evRef
        duration_ms = $durationMs
    }
}

$FinishedAt = (Get-Date).ToUniversalTime().ToString("o")
Add-Content -Path $EvidenceTxtPath -Value "Finished At: $FinishedAt" -Encoding UTF8
$EvidenceSha256 = (Get-FileHash -Path $EvidenceTxtPath -Algorithm SHA256).Hash.ToLower()

$Payload = [ordered]@{
    schema_version = "1.0"
    checklist_code = "${checklist.code}"
    host = [ordered]@{
        hostname = $Hostname
        ip = $IpAddr
        mac = $MacAddr
        os_raw = (Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue).Caption
        executed_by = $ExecUser
        started_at = $StartedAt
        finished_at = $FinishedAt
    }
    evidence_file = "evidence_raw.txt"
    evidence_sha256 = $EvidenceSha256
    results = $Results
}

$Payload | ConvertTo-Json -Depth 6 | Set-Content -Path $ResultJsonPath -Encoding UTF8
$ResultSha256 = (Get-FileHash -Path $ResultJsonPath -Algorithm SHA256).Hash.ToLower()
Set-Content -Path $HashesPath -Value "$ResultSha256  result.json\`n$EvidenceSha256  evidence_raw.txt" -Encoding UTF8

Write-Host "[MASTER] Completed. Evidence SHA256: $EvidenceSha256"
Write-Host "[MASTER] Result   SHA256: $ResultSha256"
`;
}

export function renderBashMasterScript(checklist, testcases, timeoutSec = 45) {
  const rows = testcases
    .map((tc) => `${tc.stt}|${String(tc.title || '').replace(/\|/g, '/')}|scripts/${path.basename(tc.script_path || `tc_${tc.stt}.sh`)}|${tc.is_manual ? '1' : '0'}`)
    .join('\n');

  return `#!/usr/bin/env bash
# ====================================================================
# NCS VA-Audit Center - Master Orchestrator Script (Linux)
# Checklist : ${checklist.name} (${checklist.code})
# Timeout   : ${timeoutSec}s per sub-script
# ====================================================================
set -u
SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
TIMEOUT_SEC="\${SUBSCRIPT_TIMEOUT_SEC:-${timeoutSec}}"
OUT_DIR="$SCRIPT_DIR/output_$(date -u +%Y%m%d_%H%M%S)"
mkdir -p "$OUT_DIR"
RESULT_JSON="$OUT_DIR/result.json"
EVIDENCE_TXT="$OUT_DIR/evidence_raw.txt"
HASHES_FILE="$OUT_DIR/hashes.sha256"

STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
HOST_NAME="$(hostname -f 2>/dev/null || hostname)"
HOST_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
HOST_MAC="$(ip link show 2>/dev/null | awk '/link\\/ether/ {print $2; exit}')"
EXEC_USER="$(whoami)"
OS_RAW="$(grep PRETTY_NAME /etc/os-release 2>/dev/null | cut -d= -f2 | tr -d '"')"

cat <<EOF > "$EVIDENCE_TXT"
====================================================================
NCS VA-AUDIT CENTER - MASTER SCRIPT RAW EVIDENCE
Checklist    : ${checklist.name} (${checklist.code})
Hostname     : $HOST_NAME
IP Address   : $HOST_IP
MAC Address  : $HOST_MAC
Executed By  : $EXEC_USER
Started At   : $STARTED_AT
====================================================================

EOF

TMP_ITEMS="$OUT_DIR/.items.jsonl"
: > "$TMP_ITEMS"

while IFS='|' read -r STT TITLE REL_SCRIPT IS_MANUAL; do
  [ -z "$STT" ] && continue
  EV_REF="EV-$STT"
  START_MS=$(date +%s%3N 2>/dev/null || echo 0)
  STATUS="UNASSESSED"
  ACTUAL=""
  RAW_OUT=""
  STDERR_MSG=""
  EXIT_CODE=0

  echo "[MASTER] Running $STT - $TITLE..."
  if [ "$IS_MANUAL" = "1" ]; then
    STATUS="WARNING"
    ACTUAL="Manual verification required"
    RAW_OUT="Manual check flagged by Master-Script"
  elif [ ! -f "$SCRIPT_DIR/$REL_SCRIPT" ]; then
    STATUS="ERROR"
    STDERR_MSG="Sub-script missing: $REL_SCRIPT"
    EXIT_CODE=1
  else
    OUT_STR="$(timeout "$TIMEOUT_SEC" bash "$SCRIPT_DIR/$REL_SCRIPT" "$EV_REF" 2>"$OUT_DIR/.err.tmp")"
    EXIT_CODE=$?
    STDERR_MSG="$(cat "$OUT_DIR/.err.tmp" 2>/dev/null | head -c 4096)"
    if [ "$EXIT_CODE" -eq 124 ]; then
      STATUS="ERROR"
      STDERR_MSG="Timeout after \${TIMEOUT_SEC}s"
      RAW_OUT="Sub-script timed out and was terminated."
    else
      JSON_LINE="$(printf '%s\\n' "$OUT_STR" | grep -E '^\\{' | tail -n 1)"
      if [ -n "$JSON_LINE" ]; then
        STATUS="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get("status","ERROR"))' "$JSON_LINE" 2>/dev/null || echo ERROR)"
        ACTUAL="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get("actual_value",""))' "$JSON_LINE" 2>/dev/null || echo '')"
        RAW_OUT="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get("raw_output",""))' "$JSON_LINE" 2>/dev/null || echo '')"
      else
        STATUS="ERROR"
        RAW_OUT="$(printf '%s' "$OUT_STR" | head -c 32768)"
        STDERR_MSG="Sub-script did not emit structured JSON"
      fi
    fi
  fi

  END_MS=$(date +%s%3N 2>/dev/null || echo 0)
  DUR_MS=$((END_MS - START_MS))
  [ "$DUR_MS" -lt 0 ] && DUR_MS=0

  {
    echo "[EVIDENCE:$EV_REF]"
    echo "STT      : $STT"
    echo "Title    : $TITLE"
    echo "Command  : $REL_SCRIPT"
    echo "ExitCode : $EXIT_CODE"
    echo "--- STDOUT ---"
    printf '%s\\n' "$RAW_OUT" | head -c 32768
    echo "--- STDERR ---"
    printf '%s\\n' "$STDERR_MSG"
    echo "[/EVIDENCE:$EV_REF]"
    echo ""
  } >> "$EVIDENCE_TXT"

  python3 -c '
import json, sys
raw = sys.argv[4]
preview = raw if len(raw) <= 1024 else raw[:400] + f"...[SEE_EVIDENCE:{sys.argv[5]}]..." + raw[-200:]
print(json.dumps({
  "stt": sys.argv[1],
  "status": sys.argv[2],
  "actual_value": sys.argv[3],
  "raw_output": preview,
  "evidence_ref": sys.argv[5],
  "duration_ms": int(sys.argv[6])
}))
' "$STT" "$STATUS" "$ACTUAL" "$RAW_OUT" "$EV_REF" "$DUR_MS" >> "$TMP_ITEMS"
done <<'CHECKLIST_ITEMS'
${rows}
CHECKLIST_ITEMS

FINISHED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "Finished At: $FINISHED_AT" >> "$EVIDENCE_TXT"
EVIDENCE_SHA="$(sha256sum "$EVIDENCE_TXT" | awk '{print $1}')"

python3 -c '
import json, sys
results = [json.loads(line) for line in open(sys.argv[1]) if line.strip()]
doc = {
  "schema_version": "1.0",
  "checklist_code": "${checklist.code}",
  "host": {
    "hostname": sys.argv[2],
    "ip": sys.argv[3],
    "mac": sys.argv[4],
    "os_raw": sys.argv[5],
    "executed_by": sys.argv[6],
    "started_at": sys.argv[7],
    "finished_at": sys.argv[8],
  },
  "evidence_file": "evidence_raw.txt",
  "evidence_sha256": sys.argv[9],
  "results": results,
}
with open(sys.argv[10], "w") as f:
  json.dump(doc, f, indent=2)
' "$TMP_ITEMS" "$HOST_NAME" "$HOST_IP" "$HOST_MAC" "$OS_RAW" "$EXEC_USER" "$STARTED_AT" "$FINISHED_AT" "$EVIDENCE_SHA" "$RESULT_JSON"

rm -f "$TMP_ITEMS" "$OUT_DIR/.err.tmp"
sha256sum "$RESULT_JSON" "$EVIDENCE_TXT" > "$HASHES_FILE"
echo "[MASTER] Completed. Output in $OUT_DIR"
`;
}

export async function packageCustomChecklistBundle(checklist, categories, testcases) {
  const bundleDir = path.join(STORAGE_ROOT, 'bundles');
  await fs.mkdir(bundleDir, { recursive: true });
  const safeCode = slugify(checklist.code || checklist.name);
  const zipFileName = `bundle_${safeCode}_v${checklist.version}.zip`;
  const zipPath = path.join(bundleDir, zipFileName);
  const relBundlePath = path.posix.join('bundles', zipFileName);

  const isWin = /win/i.test(checklist.os_type || 'Windows');
  const timeoutSec = Number(process.env.SUBSCRIPT_TIMEOUT_SEC || 45);
  const masterName = isWin ? 'master-script.ps1' : 'master-script.sh';
  const masterContent = isWin
    ? renderPowerShellMasterScript(checklist, testcases, timeoutSec)
    : renderBashMasterScript(checklist, testcases, timeoutSec);

  await new Promise((resolve, reject) => {
    const output = createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 9 } });
    output.on('close', resolve);
    archive.on('error', reject);
    archive.pipe(output);

    archive.append(
      JSON.stringify({ checklist, categories, testcases }, null, 2),
      { name: 'checklist.json' }
    );
    archive.append(masterContent, { name: masterName, mode: 0o755 });

    // Append each testcase sub-script (or merged script) into scripts/
    const addedFiles = new Set();
    (async () => {
      for (const tc of testcases) {
        if (!tc.script_path) continue;
        const abs = path.join(STORAGE_ROOT, tc.script_path);
        const targetEntry = path.posix.join('scripts', path.basename(tc.script_path));
        if (addedFiles.has(targetEntry)) continue;
        try {
          const content = await fs.readFile(abs, 'utf8');
          archive.append(content, { name: targetEntry, mode: 0o755 });
          addedFiles.add(targetEntry);
        } catch {
          // skip missing file gracefully
        }
      }
      await archive.finalize();
    })().catch(reject);
  });

  return relBundlePath;
}
