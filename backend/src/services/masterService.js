import ExcelJS from 'exceljs';
import { query, withTransaction, createHttpError } from '../models/db.js';

export const ASSESSMENT_TYPES = ['VA', 'Audit', 'VA + Audit'];
export const ENVIRONMENTS = ['Production', 'Staging', 'UAT', 'Dev', 'DR'];
export const CRITICALITIES = ['Cao', 'Trung bình', 'Thấp'];
export const VIRT_PLATFORMS = ['Vật lý', 'VMware', 'Hyper-V', 'KVM', 'Cloud'];
export const DEVICE_TYPES = ['Server', 'Database', 'Network', 'Firewall', 'Storage', 'Khác'];

function normalizeAssessmentType(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return 'VA + Audit';
  const low = s.toLowerCase();
  if (low === 'va') return 'VA';
  if (low === 'audit') return 'Audit';
  if (low.includes('va') && low.includes('audit')) return 'VA + Audit';
  return s;
}

export const MASTER_INFO_FIELDS = [
  { key: 'customer', label: 'Tên khách hàng' },
  { key: 'unit', label: 'Đơn vị sử dụng hệ thống' },
  { key: 'system', label: 'Hệ thống thông tin' },
  { key: 'scope', label: 'Hạng mục thực hiện' },
  { key: 'target', label: 'Đối tượng đánh giá' },
  { key: 'vendor', label: 'Đơn vị thực hiện' },
  { key: 'method', label: 'Hình thức đánh giá' },
  { key: 'contract_no', label: 'Số hợp đồng' },
  { key: 'contract_date', label: 'Ngày ký hợp đồng' },
  { key: 'start', label: 'Ngày bắt đầu đánh giá' },
  { key: 'end', label: 'Ngày kết thúc đánh giá' },
  { key: 'staff', label: 'Nhân sự thực hiện' },
  { key: 'contact', label: 'Đầu mối phía khách hàng' },
  { key: 'doc_name', label: 'Tên tài liệu' },
  { key: 'version', label: 'Phiên bản' },
  { key: 'issued', label: 'Ngày phát hành' },
  { key: 'author', label: 'Người lập' },
  { key: 'reviewer', label: 'Người soát xét' },
  { key: 'approver', label: 'Người phê duyệt' },
  { key: 'classification', label: 'Độ mật / Phạm vi lưu hành' },
  { key: 'va_tool', label: 'Công cụ rà quét lỗ hổng' },
  { key: 'audit_tool', label: 'Công cụ kiểm tra cấu hình' },
  { key: 'benchmark', label: 'Benchmark áp dụng' },
  { key: 'conclusion', label: 'Kết luận chung' },
];

const INFO_LABEL_TO_KEY = {
  'tên khách hàng': 'customer',
  'đơn vị sử dụng hệ thống': 'unit',
  'hệ thống thông tin': 'system',
  'hạng mục thực hiện': 'scope',
  'đối tượng đánh giá': 'target',
  'đơn vị thực hiện': 'vendor',
  'hình thức đánh giá': 'method',
  'số hợp đồng': 'contract_no',
  'ngày ký hợp đồng': 'contract_date',
  'ngày bắt đầu đánh giá': 'start',
  'ngày kết thúc đánh giá': 'end',
  'nhân sự thực hiện': 'staff',
  'đầu mối phía khách hàng': 'contact',
  'căn cứ': 'basis',
  'hợp đồng': 'contract_no',
  'tên tài liệu': 'doc_name',
  'phiên bản': 'version',
  'ngày phát hành': 'issued',
  'người lập': 'author',
  'người soát xét': 'reviewer',
  'người phê duyệt': 'approver',
  'độ mật / phạm vi lưu hành': 'classification',
  'rà quét lỗ hổng': 'va_tool',
  'kiểm tra cấu hình': 'audit_tool',
  'benchmark áp dụng': 'benchmark',
  'kết luận': 'conclusion',
};

const ASSET_HEADER_TO_KEY = {
  'stt': 'stt',
  'tên máy chủ / hostname': 'hostname',
  'hostname': 'hostname',
  'địa chỉ ip': 'ip',
  'ip': 'ip',
  'loại thiết bị': 'device_type',
  'hệ điều hành & phiên bản': 'os_version',
  'hệ điều hành': 'os_version',
  'vai trò / ứng dụng chạy trên máy': 'role_app',
  'vai trò / ứng dụng': 'role_app',
  'địa chỉ mac': 'mac',
  'mac': 'mac',
  'môi trường': 'environment',
  'mức độ quan trọng': 'criticality',
  'vật lý/ảo hóa': 'virt_platform',
  'vùng mạng/vlan': 'network_zone',
  'owner': 'owner',
  'đầu mối quản trị (owner)': 'owner',
  'loại đánh giá': 'assessment_type',
  'tiêu chuẩn đánh giá': 'standard',
  'ghi chú': 'note',
  'asset_id': 'asset_id',
};

function cleanCell(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const dd = String(v.getDate()).padStart(2, '0');
    const mm = String(v.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mm}/${v.getFullYear()}`;
  }
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((r) => r.text).join('').trim();
    if (v.text !== undefined) return String(v.text).trim();
    if (v.result !== undefined) return cleanCell(v.result);
  }
  const s = String(v).replace(/\r?\n/g, ' ').trim();
  return s === '—' || s === '-' || s === '…' ? '' : s;
}

function normIp(v = '') {
  return String(v || '').trim().toLowerCase();
}

function normHost(v = '') {
  return String(v || '').trim().toLowerCase().split('.')[0];
}

function normMac(v = '') {
  return String(v || '').trim().toLowerCase().replace(/[^a-f0-9]/g, '');
}

async function ensureProject(projectId) {
  const res = await query('SELECT * FROM projects WHERE id = $1', [projectId]);
  if (res.rows.length === 0) throw createHttpError(404, 'Project not found', 'NOT_FOUND');
  return res.rows[0];
}

export async function getMasterInfo(projectId) {
  const proj = await ensureProject(projectId);
  const info = { ...(proj.master_info_json || {}) };
  if (!info.customer && proj.customer_name) info.customer = proj.customer_name;
  if (!info.system && proj.name) info.system = proj.name;
  return { fields: MASTER_INFO_FIELDS, info };
}

export async function updateMasterInfo(projectId, payload = {}) {
  const proj = await ensureProject(projectId);
  const next = { ...(proj.master_info_json || {}), ...(payload || {}) };
  await query(
    `UPDATE projects
     SET master_info_json = $1::jsonb,
         customer_name = COALESCE(NULLIF($2,''), customer_name),
         updated_at = NOW()
     WHERE id = $3`,
    [JSON.stringify(next), next.customer || '', projectId]
  );
  return getMasterInfo(projectId);
}

export async function listMasterAssets(projectId) {
  await ensureProject(projectId);
  const res = await query(
    `SELECT * FROM project_master_assets WHERE project_id = $1 ORDER BY stt, id`,
    [projectId]
  );
  return res.rows;
}

async function nextAssetDefaults(client, projectId) {
  const cRes = await client.query(
    `SELECT COALESCE(MAX(stt), 0)::int AS max_stt, COUNT(*)::int AS cnt FROM project_master_assets WHERE project_id = $1`,
    [projectId]
  );
  const nextStt = (cRes.rows[0].max_stt || 0) + 1;
  return { stt: nextStt, asset_id: `SRV-${String(nextStt).padStart(3, '0')}` };
}

export async function createMasterAsset(projectId, payload = {}) {
  await ensureProject(projectId);
  return withTransaction(async (client) => {
    const def = await nextAssetDefaults(client, projectId);
    const stt = payload.stt ? Number(payload.stt) : def.stt;
    const assetId = payload.asset_id?.trim() || def.asset_id;
    const res = await client.query(
      `INSERT INTO project_master_assets
       (project_id, stt, asset_id, hostname, ip, device_type, os_version, role_app, mac,
        environment, criticality, virt_platform, network_zone, owner, assessment_type, standard, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       RETURNING *`,
      [
        projectId,
        stt,
        assetId,
        payload.hostname || '',
        payload.ip || '',
        payload.device_type || 'Server',
        payload.os_version || '',
        payload.role_app || '',
        payload.mac || '',
        payload.environment || 'Production',
        payload.criticality || 'Cao',
        payload.virt_platform || '',
        payload.network_zone || '',
        payload.owner || '',
        normalizeAssessmentType(payload.assessment_type),
        payload.standard || 'CIS Benchmark',
        payload.note || '',
      ]
    );
    return res.rows[0];
  });
}

export async function bulkAddMasterAssets(projectId, rows = []) {
  await ensureProject(projectId);
  if (!Array.isArray(rows) || rows.length === 0) {
    throw createHttpError(400, 'rows array is required', 'BAD_REQUEST');
  }
  return withTransaction(async (client) => {
    const def = await nextAssetDefaults(client, projectId);
    let stt = def.stt;
    const inserted = [];
    for (const r of rows) {
      if (!r.hostname && !r.ip && !r.asset_id) continue;
      const assetId = (r.asset_id || '').trim() || `SRV-${String(stt).padStart(3, '0')}`;
      const ins = await client.query(
        `INSERT INTO project_master_assets
         (project_id, stt, asset_id, hostname, ip, device_type, os_version, role_app, mac,
          environment, criticality, virt_platform, network_zone, owner, assessment_type, standard, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
         RETURNING *`,
        [
          projectId,
          r.stt ? Number(r.stt) : stt,
          assetId,
          r.hostname || '',
          r.ip || '',
          r.device_type || 'Server',
          r.os_version || '',
          r.role_app || '',
          r.mac || '',
          r.environment || '',
          r.criticality || '',
          r.virt_platform || '',
          r.network_zone || '',
          r.owner || '',
          r.assessment_type || '',
          r.standard || '',
          r.note || '',
        ]
      );
      inserted.push(ins.rows[0]);
      stt++;
    }
    return inserted;
  });
}

export async function updateMasterAsset(projectId, rowId, payload = {}) {
  const existing = await query(
    `SELECT * FROM project_master_assets WHERE id = $1 AND project_id = $2`,
    [rowId, projectId]
  );
  if (existing.rows.length === 0) throw createHttpError(404, 'Master asset not found', 'NOT_FOUND');
  const cur = existing.rows[0];
  const res = await query(
    `UPDATE project_master_assets
     SET stt = $1, asset_id = $2, hostname = $3, ip = $4, device_type = $5, os_version = $6,
         role_app = $7, mac = $8, environment = $9, criticality = $10, virt_platform = $11,
         network_zone = $12, owner = $13, assessment_type = $14, standard = $15, note = $16,
         updated_at = NOW()
     WHERE id = $17 AND project_id = $18
     RETURNING *`,
    [
      payload.stt !== undefined ? Number(payload.stt) : cur.stt,
      payload.asset_id ?? cur.asset_id,
      payload.hostname ?? cur.hostname,
      payload.ip ?? cur.ip,
      payload.device_type ?? cur.device_type,
      payload.os_version ?? cur.os_version,
      payload.role_app ?? cur.role_app,
      payload.mac ?? cur.mac,
      payload.environment ?? cur.environment,
      payload.criticality ?? cur.criticality,
      payload.virt_platform ?? cur.virt_platform,
      payload.network_zone ?? cur.network_zone,
      payload.owner ?? cur.owner,
      payload.assessment_type !== undefined ? normalizeAssessmentType(payload.assessment_type) : cur.assessment_type,
      payload.standard ?? cur.standard,
      payload.note ?? cur.note,
      rowId,
      projectId,
    ]
  );
  return res.rows[0];
}

export async function deleteMasterAsset(projectId, rowId) {
  const res = await query(
    `DELETE FROM project_master_assets WHERE id = $1 AND project_id = $2 RETURNING id`,
    [rowId, projectId]
  );
  if (res.rows.length === 0) throw createHttpError(404, 'Master asset not found', 'NOT_FOUND');
  return { deleted: true, id: Number(rowId) };
}

export async function importMasterXlsx(projectId, file) {
  if (!file) throw createHttpError(400, 'Master .xlsx file is required', 'BAD_REQUEST');
  const proj = await ensureProject(projectId);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file.buffer);

  const infoSheet =
    wb.getWorksheet('2. Thông tin chung') ||
    wb.getWorksheet('Thông tin chung') ||
    wb.getWorksheet('1. Thông tin khách hàng');

  const assetSheet =
    wb.getWorksheet('3. Danh mục tài sản') ||
    wb.getWorksheet('Danh mục tài sản') ||
    wb.getWorksheet('2. Danh mục tài sản');

  const extractedInfo = { ...(proj.master_info_json || {}) };
  if (infoSheet) {
    infoSheet.eachRow((row) => {
      const label = cleanCell(row.getCell(1).value).toLowerCase();
      const val = cleanCell(row.getCell(2).value);
      if (!label || !val) return;
      for (const [kText, fieldKey] of Object.entries(INFO_LABEL_TO_KEY)) {
        if (label.includes(kText)) {
          extractedInfo[fieldKey] = val;
          break;
        }
      }
    });
  }

  const parsedAssets = [];
  if (assetSheet) {
    let headerRowNum = null;
    let colMap = {};
    assetSheet.eachRow((row, rowNumber) => {
      if (headerRowNum) return;
      const cells = [];
      row.eachCell((c, colNum) => {
        const txt = cleanCell(c.value).toLowerCase();
        if (txt) cells.push([colNum, txt]);
      });
      const hits = cells.filter(([, txt]) => ASSET_HEADER_TO_KEY[txt] || txt.includes('hostname') || txt.includes('địa chỉ ip'));
      if (hits.length >= 2) {
        headerRowNum = rowNumber;
        for (const [colNum, txt] of cells) {
          for (const [hdr, key] of Object.entries(ASSET_HEADER_TO_KEY)) {
            if (txt === hdr || txt.includes(hdr)) {
              if (!colMap[key]) colMap[key] = colNum;
            }
          }
        }
      }
    });

    if (headerRowNum) {
      assetSheet.eachRow((row, rowNumber) => {
        if (rowNumber <= headerRowNum) return;
        const item = {};
        for (const [key, colNum] of Object.entries(colMap)) {
          item[key] = cleanCell(row.getCell(colNum).value);
        }
        const hostLow = (item.hostname || '').toLowerCase();
        if ((!item.hostname && !item.ip && !item.asset_id) || hostLow.includes('tổng') || hostLow.startsWith('(')) {
          return;
        }
        parsedAssets.push(item);
      });
    }
  }

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE projects
       SET master_info_json = $1::jsonb,
           customer_name = COALESCE(NULLIF($2,''), customer_name),
           updated_at = NOW()
       WHERE id = $3`,
      [JSON.stringify(extractedInfo), extractedInfo.customer || '', projectId]
    );

    if (parsedAssets.length > 0) {
      await client.query(`DELETE FROM project_master_assets WHERE project_id = $1`, [projectId]);
      let idx = 1;
      for (const r of parsedAssets) {
        const stt = Number.isFinite(Number(r.stt)) && Number(r.stt) > 0 ? Number(r.stt) : idx;
        const assetId = r.asset_id || `SRV-${String(idx).padStart(3, '0')}`;
        await client.query(
          `INSERT INTO project_master_assets
           (project_id, stt, asset_id, hostname, ip, device_type, os_version, role_app, mac,
            environment, criticality, virt_platform, network_zone, owner, assessment_type, standard, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
          [
            projectId,
            stt,
            assetId,
            r.hostname || '',
            r.ip || '',
            r.device_type || '',
            r.os_version || '',
            r.role_app || '',
            r.mac || '',
            r.environment || '',
            r.criticality || '',
            r.virt_platform || '',
            r.network_zone || '',
            r.owner || '',
            normalizeAssessmentType(r.assessment_type),
            r.standard || '',
            r.note || '',
          ]
        );
        idx++;
      }
    }
  });

  const rec = await reconcileMasterAssets(projectId);
  return {
    imported_info_keys: Object.keys(extractedInfo).length,
    imported_assets: parsedAssets.length,
    info: extractedInfo,
    reconciliation: rec,
  };
}

export async function reconcileMasterAssets(projectId) {
  await ensureProject(projectId);
  const [assetsRes, hostsRes, vaRes] = await Promise.all([
    query(`SELECT * FROM project_master_assets WHERE project_id = $1 ORDER BY stt, id`, [projectId]),
    query(`SELECT * FROM project_hosts WHERE project_id = $1 ORDER BY id`, [projectId]),
    query(
      `SELECT host_id,
              COUNT(*) FILTER (WHERE severity = 4)::int AS crit,
              COUNT(*) FILTER (WHERE severity = 3)::int AS high,
              COUNT(*) FILTER (WHERE severity = 2)::int AS med,
              COUNT(*) FILTER (WHERE severity = 1)::int AS low,
              COUNT(*) FILTER (WHERE severity = 0)::int AS info,
              COUNT(*)::int AS total
       FROM project_va_findings
       WHERE project_id = $1
       GROUP BY host_id`,
      [projectId]
    ),
  ]);

  const vaByHostId = new Map(vaRes.rows.map((r) => [r.host_id, r]));
  const hosts = hostsRes.rows;
  const assets = assetsRes.rows;
  const matchedHostIds = new Set();

  const matched = [];
  const missing = [];
  const envStats = {};
  const critStats = {};
  const prioStats = { P1: 0, P2: 0, P3: 0, P4: 0 };

  const findMatchingHost = (asset) => {
    const aIp = normIp(asset.ip);
    const aHost = normHost(asset.hostname);
    const aMac = normMac(asset.mac);
    return hosts.find((h) => {
      if (aIp && normIp(h.ip) === aIp) return true;
      if (aHost && normHost(h.hostname) === aHost) return true;
      if (aMac && normMac(h.mac) === aMac) return true;
      return false;
    });
  };

  for (const asset of assets) {
    const host = findMatchingHost(asset);
    const va = host ? vaByHostId.get(host.id) : null;
    const stats = {
      crit: va?.crit || 0,
      high: va?.high || 0,
      med: va?.med || 0,
      low: va?.low || 0,
      info: va?.info || 0,
      total: va?.total || 0,
    };
    const priority = stats.crit > 0 ? 'P1' : stats.high > 0 ? 'P2' : stats.med > 0 ? 'P3' : 'P4';
    if (stats.total > 0) prioStats[priority] = (prioStats[priority] || 0) + 1;

    const envKey = asset.environment || 'Chưa phân loại';
    if (!envStats[envKey]) envStats[envKey] = { hosts: 0, crit: 0, high: 0, med: 0, low: 0, total: 0 };
    envStats[envKey].hosts += 1;
    envStats[envKey].crit += stats.crit;
    envStats[envKey].high += stats.high;
    envStats[envKey].med += stats.med;
    envStats[envKey].low += stats.low;
    envStats[envKey].total += stats.total;

    const critKey = asset.criticality || 'Chưa phân loại';
    if (!critStats[critKey]) critStats[critKey] = { hosts: 0, crit: 0, high: 0, med: 0, low: 0, total: 0 };
    critStats[critKey].hosts += 1;
    critStats[critKey].crit += stats.crit;
    critStats[critKey].high += stats.high;
    critStats[critKey].med += stats.med;
    critStats[critKey].low += stats.low;
    critStats[critKey].total += stats.total;

    if (host) {
      matchedHostIds.add(host.id);
      if (asset.asset_id && host.asset_id !== asset.asset_id) {
        await query(`UPDATE project_hosts SET asset_id = $1 WHERE id = $2`, [asset.asset_id, host.id]);
        host.asset_id = asset.asset_id;
      }
      matched.push({
        master: asset,
        host,
        status: 'Matched',
        va_stats: stats,
        priority,
      });
    } else {
      missing.push({
        master: asset,
        host: null,
        status: 'Missing',
        va_stats: stats,
        priority,
      });
    }
  }

  const unmatched = hosts
    .filter((h) => !matchedHostIds.has(h.id))
    .map((h) => ({
      host: h,
      status: 'Unmatched',
      va_stats: vaByHostId.get(h.id) || { crit: 0, high: 0, med: 0, low: 0, info: 0, total: 0 },
    }));

  return {
    summary: {
      master_total: assets.length,
      scanned_total: hosts.length,
      matched_count: matched.length,
      missing_count: missing.length,
      unmatched_count: unmatched.length,
    },
    matched,
    missing,
    unmatched,
    stats_by_environment: envStats,
    stats_by_criticality: critStats,
    stats_by_priority: prioStats,
  };
}

export async function addUnmatchedHostsToMaster(projectId, { host_id = null, all = false } = {}) {
  await ensureProject(projectId);
  const rec = await reconcileMasterAssets(projectId);
  const targets = all
    ? rec.unmatched.map((u) => u.host)
    : rec.unmatched.filter((u) => u.host.id === Number(host_id)).map((u) => u.host);

  if (targets.length === 0) {
    return { added: 0, reconciliation: rec };
  }

  await withTransaction(async (client) => {
    const def = await nextAssetDefaults(client, projectId);
    let stt = def.stt;
    for (const h of targets) {
      const assetId = `SRV-${String(stt).padStart(3, '0')}`;
      await client.query(
        `INSERT INTO project_master_assets
         (project_id, stt, asset_id, hostname, ip, device_type, os_version, role_app, mac,
          environment, criticality, virt_platform, network_zone, owner, assessment_type, standard, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [
          projectId,
          stt,
          assetId,
          h.hostname || '',
          h.ip || '',
          'Server',
          h.os_raw || h.os_family || '',
          '',
          h.mac || '',
          'Production',
          'Trung bình',
          h.virt_platform || '',
          h.network_zone || '',
          '',
          'VA + Audit',
          'CIS Benchmark',
          `Auto-added from ${h.source_type}`,
        ]
      );
      await client.query(`UPDATE project_hosts SET asset_id = $1 WHERE id = $2`, [assetId, h.id]);
      stt++;
    }
  });

  const updated = await reconcileMasterAssets(projectId);
  return { added: targets.length, reconciliation: updated };
}
