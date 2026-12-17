import React, { useEffect, useState } from 'react';
import { apiRequest } from '../services/api';
import { useToast } from './ToastContext';
import { FileDropzone } from './FileDropzone';
import { SideDrawer } from './SideDrawer';
import { InfoTip, Tooltip } from './Tooltip';
import { IconCheck, IconPlus, IconTrash, IconUpload, IconClipboard, IconDatabase } from './SvgIcons';

interface Props {
  projectId: string | number;
  onChanged?: () => void;
}

const ASSESSMENT_OPTS = ['VA', 'Audit', 'VA + Audit'];
const ENV_OPTS = ['Production', 'Staging', 'UAT', 'Dev', 'DR'];
const CRIT_OPTS = ['Cao', 'Trung bình', 'Thấp'];
const VIRT_OPTS = ['Vật lý', 'VMware', 'Hyper-V', 'KVM', 'Cloud'];
const DEVICE_OPTS = ['Server', 'Database', 'Network', 'Firewall', 'Storage', 'Khác'];

interface AssetCol {
  key: string;
  label: string;
  width: number;
  mono?: boolean;
  sticky?: string;
  options?: string[];
}

const ASSET_COLS: AssetCol[] = [
  { key: 'stt', label: 'STT', width: 52, mono: true },
  { key: 'asset_id', label: 'Asset_ID', width: 96, mono: true, sticky: 'sticky-col-1' },
  { key: 'hostname', label: 'Hostname', width: 165, sticky: 'sticky-col-2' },
  { key: 'ip', label: 'Địa chỉ IP', width: 130, mono: true },
  { key: 'device_type', label: 'Loại TB', width: 120, options: DEVICE_OPTS },
  { key: 'os_version', label: 'Hệ điều hành', width: 170 },
  { key: 'role_app', label: 'Vai trò / Ứng dụng', width: 155 },
  { key: 'mac', label: 'Địa chỉ MAC', width: 145, mono: true },
  { key: 'environment', label: 'Môi trường', width: 125, options: ENV_OPTS },
  { key: 'criticality', label: 'Quan trọng', width: 125, options: CRIT_OPTS },
  { key: 'virt_platform', label: 'Vật lý / Ảo hóa', width: 125, options: VIRT_OPTS },
  { key: 'network_zone', label: 'Vùng mạng / VLAN', width: 125 },
  { key: 'owner', label: 'Owner', width: 125 },
  { key: 'assessment_type', label: 'Loại đánh giá', width: 125, options: ASSESSMENT_OPTS },
  { key: 'standard', label: 'Tiêu chuẩn', width: 130 },
  { key: 'note', label: 'Ghi chú', width: 150 },
];

export const ProjectMasterTab: React.FC<Props> = ({ projectId, onChanged }) => {
  const { notify } = useToast();
  const [infoFields, setInfoFields] = useState<Array<{ key: string; label: string }>>([]);
  const [info, setInfo] = useState<Record<string, string>>({});
  const [assets, setAssets] = useState<any[]>([]);
  const [rec, setRec] = useState<any>(null);
  const [xlsxFiles, setXlsxFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [savingInfo, setSavingInfo] = useState(false);

  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');

  const loadMaster = async () => {
    const [iRes, aRes, rRes] = await Promise.all([
      apiRequest<{ fields: any[]; info: Record<string, string> }>(`/api/projects/${projectId}/master/info`),
      apiRequest<{ assets: any[] }>(`/api/projects/${projectId}/master/assets`),
      apiRequest<any>(`/api/projects/${projectId}/master/reconcile`),
    ]);
    setInfoFields(iRes.fields || []);
    setInfo(iRes.info || {});
    setAssets(aRes.assets || []);
    setRec(rRes);
  };

  useEffect(() => {
    loadMaster().catch((e) => notify(e.message, 'error'));
  }, [projectId]);

  const handleSaveInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingInfo(true);
    try {
      await apiRequest(`/api/projects/${projectId}/master/info`, {
        method: 'PUT',
        body: JSON.stringify(info),
      });
      notify('Đã lưu Thông tin chung.', 'success');
      onChanged?.();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setSavingInfo(false);
    }
  };

  const handleImportMasterXlsx = async () => {
    if (xlsxFiles.length === 0) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('master', xlsxFiles[0]);
      const res = await apiRequest<any>(`/api/projects/${projectId}/master/import-xlsx`, {
        method: 'POST',
        body: fd,
      });
      setXlsxFiles([]);
      notify(`Đã import ${res.imported_assets} tài sản từ Master.xlsx.`, 'success');
      await loadMaster();
      onChanged?.();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleAddRow = async () => {
    try {
      await apiRequest(`/api/projects/${projectId}/master/assets`, {
        method: 'POST',
        body: JSON.stringify({
          hostname: 'new-server',
          ip: '',
          device_type: 'Server',
          environment: 'Production',
          criticality: 'Cao',
          virt_platform: 'VMware',
          assessment_type: 'VA + Audit',
        }),
      });
      await loadMaster();
      onChanged?.();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleCellUpdate = async (row: any, key: string, value: string) => {
    if (String(row[key] ?? '') === value) return;
    try {
      await apiRequest(`/api/projects/${projectId}/master/assets/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ [key]: key === 'stt' ? Number(value) || row.stt : value }),
      });
      await loadMaster();
      onChanged?.();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDeleteRow = async (rowId: number) => {
    await apiRequest(`/api/projects/${projectId}/master/assets/${rowId}`, { method: 'DELETE' });
    await loadMaster();
    onChanged?.();
  };

  const handlePasteSubmit = async () => {
    const lines = pasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;
    const rows = lines.map((line, i) => {
      const c = line.split('\t').map((x) => x.trim());
      if (c.length >= 10) {
        return {
          stt: Number(c[0]) || i + 1,
          hostname: c[1] || '',
          ip: c[2] || '',
          device_type: c[3] || 'Server',
          os_version: c[4] || '',
          role_app: c[5] || '',
          mac: c[6] || '',
          environment: c[7] || 'Production',
          criticality: c[8] || 'Cao',
          virt_platform: c[9] || 'VMware',
          network_zone: c[10] || '',
          owner: c[11] || '',
          assessment_type: c[12] || 'VA + Audit',
          standard: c[13] || '',
          note: c[14] || '',
          asset_id: c[15] || '',
        };
      }
      return {
        hostname: c[0] || '',
        ip: c[1] || '',
        os_version: c[2] || '',
        role_app: c[3] || '',
        environment: c[4] || 'Production',
        assessment_type: 'VA + Audit',
      };
    });
    try {
      const res = await apiRequest<{ assets: any[] }>(`/api/projects/${projectId}/master/assets/bulk`, {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      setPasteOpen(false);
      setPasteText('');
      notify(`Đã dán ${res.assets.length} tài sản.`, 'success');
      await loadMaster();
      onChanged?.();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleAddUnmatched = async (hostId: number | null, all = false) => {
    try {
      const res = await apiRequest<any>(`/api/projects/${projectId}/master/add-unmatched`, {
        method: 'POST',
        body: JSON.stringify(all ? { all: true } : { host_id: hostId }),
      });
      notify(`Đã thêm ${res.added} thiết bị vào Master.`, 'success');
      await loadMaster();
      onChanged?.();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const recSum = rec?.summary || {};
  const matchedByMasterId = new Map<number, any>(
    (rec?.matched || []).map((m: any) => [m.master.id, m])
  );

  return (
    <div className="flex-col gap-4">
      {/* Section A: General Info & Master.xlsx Import */}
      <div className="card flex-col gap-3">
        <div className="toolbar justify-between">
          <div className="flex items-center gap-2">
            <IconDatabase size={16} />
            <h3>1. Thông tin chung</h3>
            <InfoTip text="Đọc từ sheet '2. Thông tin chung' & '3. Danh mục tài sản' trong Master.xlsx để điền báo cáo Word/Excel." />
          </div>
          <Tooltip content="Nạp dữ liệu từ file Master.xlsx chuẩn NCS">
            <button
              className="btn btn-primary btn-sm"
              disabled={xlsxFiles.length === 0 || uploading}
              onClick={handleImportMasterXlsx}
            >
              <IconUpload size={14} /> {uploading ? 'Đang nạp...' : 'Import Master'}
            </button>
          </Tooltip>
        </div>

        <FileDropzone
          label="Chọn file Master.xlsx"
          accept=".xlsx,.xlsm"
          files={xlsxFiles}
          onChange={setXlsxFiles}
        />

        <form onSubmit={handleSaveInfo} className="flex-col gap-3 mt-2">
          <div className="grid-3">
            {infoFields.map((f) => (
              <div key={f.key}>
                <label className="form-label">{f.label}</label>
                <input
                  className="input input-sm"
                  value={info[f.key] || ''}
                  onChange={(e) => setInfo((prev) => ({ ...prev, [f.key]: e.target.value }))}
                />
              </div>
            ))}
          </div>
          <div>
            <button className="btn btn-primary btn-sm" disabled={savingInfo}>
              <IconCheck size={14} /> {savingInfo ? 'Đang lưu...' : 'Lưu'}
            </button>
          </div>
        </form>
      </div>

      {/* Section B: 16-Column Host Master Table with Standardized Dropdowns */}
      <div className="card flex-col gap-3">
        <div className="toolbar justify-between">
          <div className="flex items-center gap-2">
            <h3>2. Host Master ({assets.length})</h3>
            <InfoTip text="Bảng 16 cột chuẩn Master.xlsx. Cột phân loại dùng Dropdown chuẩn hóa; sửa xong tự động lưu." />
          </div>
          <div className="flex gap-2">
            <Tooltip content="Dán dữ liệu nhiều dòng từ Excel (TSV)">
              <button className="btn btn-sm" onClick={() => setPasteOpen(true)}>
                <IconClipboard size={14} /> Dán Excel
              </button>
            </Tooltip>
            <Tooltip content="Thêm 1 dòng tài sản mới">
              <button className="btn btn-primary btn-sm" onClick={handleAddRow}>
                <IconPlus size={14} /> Thêm dòng
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="table-wrap" style={{ maxHeight: 460 }}>
          <table>
            <thead>
              <tr>
                {ASSET_COLS.map((c) => (
                  <th
                    key={c.key}
                    className={c.sticky || ''}
                    style={{ minWidth: c.width }}
                  >
                    {c.label}
                  </th>
                ))}
                <th style={{ minWidth: 96 }}>Scan</th>
                <th style={{ minWidth: 96 }}>VA C/H/M</th>
                <th style={{ minWidth: 52 }}>Xóa</th>
              </tr>
            </thead>
            <tbody>
              {assets.map((row) => {
                const mInfo = matchedByMasterId.get(row.id);
                const va = mInfo?.va_stats;
                return (
                  <tr key={row.id}>
                    {ASSET_COLS.map((c) => {
                      const val = String(row[c.key] ?? '');
                      if (c.options) {
                        const opts = val && !c.options.includes(val) ? [val, ...c.options] : c.options;
                        return (
                          <td key={c.key} className={c.sticky || ''}>
                            <select
                              className="select select-sm"
                              value={val || opts[0]}
                              onChange={(e) => handleCellUpdate(row, c.key, e.target.value)}
                            >
                              {opts.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </td>
                        );
                      }
                      return (
                        <td key={c.key} className={c.sticky || ''}>
                          <input
                            className={`input input-sm ${c.mono ? 'mono' : ''}`}
                            defaultValue={val}
                            onBlur={(e) => handleCellUpdate(row, c.key, e.target.value)}
                          />
                        </td>
                      );
                    })}
                    <td>
                      {mInfo ? (
                        <span className="badge badge-success">Matched</span>
                      ) : (
                        <span className="badge badge-warning">Missing</span>
                      )}
                    </td>
                    <td className="mono">
                      {va ? `${va.crit}/${va.high}/${va.med}` : <span className="text-muted">0/0/0</span>}
                    </td>
                    <td>
                      <Tooltip content="Xóa dòng">
                        <button
                          className="btn btn-sm btn-icon"
                          onClick={() => handleDeleteRow(row.id)}
                          aria-label="Xóa dòng"
                        >
                          <IconTrash size={14} />
                        </button>
                      </Tooltip>
                    </td>
                  </tr>
                );
              })}
              {assets.length === 0 && (
                <tr>
                  <td colSpan={ASSET_COLS.length + 3} className="text-muted" style={{ textAlign: 'center', padding: 24 }}>
                    Chưa có tài sản nào trong Host Master.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section C: Reconciliation & VA Analytics */}
      {rec && (
        <div className="card flex-col gap-3">
          <div className="toolbar justify-between">
            <div className="flex items-center gap-2">
              <h3>3. Đối soát &amp; Thống kê VA</h3>
              <InfoTip text="Tự động khớp IP / Hostname / MAC giữa Host Master và kết quả Scan." />
            </div>
            {(rec.unmatched || []).length > 0 && (
              <Tooltip content="Thêm tất cả thiết bị quét được chưa có trong Master">
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => handleAddUnmatched(null, true)}
                >
                  <IconPlus size={14} /> Thêm tất cả ({rec.unmatched.length})
                </button>
              </Tooltip>
            )}
          </div>

          <div className="grid-4">
            <div className="card" style={{ padding: 12 }}>
              <div className="text-muted">Master Assets</div>
              <strong style={{ fontSize: 20 }}>{recSum.master_total || 0}</strong>
            </div>
            <div className="card" style={{ padding: 12 }}>
              <div className="text-muted">Matched</div>
              <strong style={{ fontSize: 20, color: 'var(--success)' }}>{recSum.matched_count || 0}</strong>
            </div>
            <div className="card" style={{ padding: 12 }}>
              <div className="text-muted">Missing</div>
              <strong style={{ fontSize: 20, color: 'var(--warning)' }}>{recSum.missing_count || 0}</strong>
            </div>
            <div className="card" style={{ padding: 12 }}>
              <div className="text-muted">Unmatched</div>
              <strong style={{ fontSize: 20, color: 'var(--danger)' }}>{recSum.unmatched_count || 0}</strong>
            </div>
          </div>

          <div className="grid-2">
            <div>
              <span className="form-label">VA theo Môi trường</span>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Môi trường</th>
                      <th>Máy</th>
                      <th>Crit</th>
                      <th>High</th>
                      <th>Med</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(rec.stats_by_environment || {}).map(([k, v]: any) => (
                      <tr key={k}>
                        <td><strong>{k}</strong></td>
                        <td className="mono">{v.hosts}</td>
                        <td className="mono">{v.crit}</td>
                        <td className="mono">{v.high}</td>
                        <td className="mono">{v.med}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div>
              <span className="form-label">VA theo Mức độ quan trọng &amp; Priority</span>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Quan trọng</th>
                      <th>Máy</th>
                      <th>Crit</th>
                      <th>High</th>
                      <th>Med</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(rec.stats_by_criticality || {}).map(([k, v]: any) => (
                      <tr key={k}>
                        <td><strong>{k}</strong></td>
                        <td className="mono">{v.hosts}</td>
                        <td className="mono">{v.crit}</td>
                        <td className="mono">{v.high}</td>
                        <td className="mono">{v.med}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex gap-2 mt-2" style={{ flexWrap: 'wrap' }}>
                {Object.entries(rec.stats_by_priority || {}).map(([p, cnt]: any) => (
                  <span key={p} className="badge badge-neutral mono">
                    {p}: {cnt}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {(rec.unmatched || []).length > 0 && (
            <div>
              <span className="form-label">Thiết bị Unmatched</span>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Hostname</th>
                      <th>IP</th>
                      <th>OS</th>
                      <th>VA Tổng</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rec.unmatched.map((u: any) => (
                      <tr key={u.host.id}>
                        <td><strong>{u.host.hostname}</strong></td>
                        <td className="mono">{u.host.ip}</td>
                        <td className="cell-ellipsis" title={u.host.os_raw}>{u.host.os_raw}</td>
                        <td className="mono">{u.va_stats?.total || 0}</td>
                        <td>
                          <button
                            className="btn btn-sm"
                            onClick={() => handleAddUnmatched(u.host.id, false)}
                          >
                            <IconPlus size={13} /> Thêm
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      <SideDrawer open={pasteOpen} title="Dán Host Master (TSV)" onClose={() => setPasteOpen(false)}>
        <div className="flex-col gap-3">
          <textarea
            className="textarea mono"
            rows={10}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={'web-prod-01\t10.0.1.10\tUbuntu 22.04\tWeb Portal'}
          />
          <button className="btn btn-primary" onClick={handlePasteSubmit} disabled={!pasteText.trim()}>
            <IconCheck size={15} /> Lưu danh sách
          </button>
        </div>
      </SideDrawer>
    </div>
  );
};
