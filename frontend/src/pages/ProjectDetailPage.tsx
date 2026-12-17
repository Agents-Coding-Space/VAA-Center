import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { apiRequest, downloadFile, getToken } from '../services/api';
import { SideDrawer } from '../components/SideDrawer';
import { IconUpload, IconDownload, IconCheck, IconShield, IconSparkles } from '../components/SvgIcons';

const STATUS_STYLE: Record<string, { bg: string; color: string; label: string }> = {
  PASSED: { bg: '#C6EFCE', color: '#006100', label: 'Đạt' },
  FAILED: { bg: '#FFC7CE', color: '#9C0006', label: 'Không đạt' },
  CAUTION: { bg: '#FFE699', color: '#833C00', label: 'Cảnh báo' },
  WARNING: { bg: '#FFEB9C', color: '#9C6500', label: 'Cần kiểm tra thủ công' },
  ERROR: { bg: '#F8CBAD', color: '#833C00', label: 'Lỗi thực thi' },
  'N/A': { bg: '#F2F2F2', color: '#595959', label: 'Không áp dụng' },
  UNASSESSED: { bg: '#F2F2F2', color: '#595959', label: 'Chưa đánh giá' },
};

export const ProjectDetailPage: React.FC = () => {
  const { id } = useParams();
  const [overview, setOverview] = useState<any>(null);
  const [auditData, setAuditData] = useState<any>(null);
  const [filterReview, setFilterReview] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkStatus, setBulkStatus] = useState('FAILED');
  const [msg, setMsg] = useState('');

  // Drawers
  const [importOpen, setImportOpen] = useState(false);
  const [nessusFile, setNessusFile] = useState<File | null>(null);
  const [resultFile, setResultFile] = useState<File | null>(null);
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidenceDrawer, setEvidenceDrawer] = useState<{ open: boolean; title: string; content: string }>({
    open: false,
    title: '',
    content: '',
  });
  const [activeTab, setActiveTab] = useState<'audit' | 'va' | 'hosts' | 'ai' | 'reports'>('audit');

  // AI & Mask state
  const [execSummary, setExecSummary] = useState('');
  const [maskPreview, setMaskPreview] = useState<any>(null);
  const [keywordsText, setKeywordsText] = useState('');

  // Report Builder state
  const [columns, setColumns] = useState<any[]>([]);
  const [newColLabel, setNewColLabel] = useState('');
  const [syncFile, setSyncFile] = useState<File | null>(null);

  const loadAll = async () => {
    const [ov, au, mp, pr] = await Promise.all([
      apiRequest(`/api/projects/${id}`),
      apiRequest(`/api/projects/${id}/audit-results?filter_review=${filterReview}`),
      apiRequest(`/api/projects/${id}/mask/preview`).catch(() => null),
      apiRequest(`/api/projects/${id}/reports/presets`).catch(() => null),
    ]);
    setOverview(ov);
    setExecSummary(ov.project.executive_summary_vi || '');
    setAuditData(au);
    if (mp) {
      setMaskPreview(mp);
      setKeywordsText((mp.custom_keywords || []).join(', '));
    }
    if (pr && columns.length === 0) {
      setColumns(pr.presets?.length > 0 ? pr.presets : pr.default_columns || []);
    }
  };

  useEffect(() => {
    loadAll().catch((e) => setMsg(e.message));
  }, [id, filterReview]);

  const handleImportNessus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nessusFile) return;
    const fd = new FormData();
    fd.append('nessus', nessusFile);
    try {
      const res = await apiRequest(`/api/projects/${id}/import-nessus`, { method: 'POST', body: fd });
      setMsg(
        `Import .nessus thành công: ${res.imported_hosts} host, ${res.imported_va} VA, ${res.imported_compliance} compliance.`
      );
      setNessusFile(null);
      setImportOpen(false);
      await loadAll();
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const handleImportMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resultFile || !evidenceFile) return;
    const fd = new FormData();
    fd.append('result_json', resultFile);
    fd.append('evidence_raw', evidenceFile);
    try {
      const res = await apiRequest(`/api/projects/${id}/import-master-script`, {
        method: 'POST',
        body: fd,
      });
      setMsg(`Import Master-Script thành công (${res.imported_results} mục, SHA-256 hợp lệ).`);
      setResultFile(null);
      setEvidenceFile(null);
      setImportOpen(false);
      await loadAll();
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const handleInlineStatusChange = async (row: any, nextStatus: string) => {
    const prevResults = auditData.results;
    setAuditData((prev: any) => ({
      ...prev,
      results: prev.results.map((r: any) =>
        r.id === row.id ? { ...r, status: nextStatus, is_manual_override: true } : r
      ),
    }));
    try {
      await apiRequest(`/api/projects/${id}/audit-results/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, version: row.version }),
      });
      await loadAll();
    } catch (err: any) {
      setAuditData((prev: any) => ({ ...prev, results: prevResults }));
      setMsg(err.message);
    }
  };

  const handleBulkUpdate = async () => {
    if (selectedIds.length === 0) return;
    await apiRequest(`/api/projects/${id}/audit-results/bulk`, {
      method: 'POST',
      body: JSON.stringify({ result_ids: selectedIds, status: bulkStatus }),
    });
    setSelectedIds([]);
    await loadAll();
  };

  const openEvidence = async (row: any) => {
    const ev = await apiRequest(`/api/projects/${id}/audit-results/${row.id}/evidence`);
    setEvidenceDrawer({
      open: true,
      title: `Raw Evidence — ${row.stt} (${ev.evidence_ref || 'inline'})`,
      content: ev.content || '',
    });
  };

  const approveVaGroup = async (g: any) => {
    await apiRequest(`/api/projects/${id}/va-groups/${g.id}/approve-cache`, {
      method: 'POST',
      body: JSON.stringify({ product: g.product, action_type: g.action_type, title_vi: g.title_vi }),
    });
    setMsg(`Đã lưu nhóm "${g.title_vi}" vào VA Cache.`);
    await loadAll();
  };

  const saveKeywords = async () => {
    const list = keywordsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await apiRequest(`/api/projects/${id}/mask/keywords`, {
      method: 'POST',
      body: JSON.stringify({ keywords: list }),
    });
    setMsg('Đã cập nhật từ khóa Mask.');
    await loadAll();
  };

  const generateExecSummaryAi = async () => {
    try {
      const res = await apiRequest(`/api/projects/${id}/ai/exec-summary`, {
        method: 'POST',
        body: JSON.stringify({ sync: true }),
      });
      setExecSummary(res.summary);
      setMsg('Đã sinh nháp Executive Summary (chỉ gửi thống kê đã Mask).');
      await loadAll();
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const saveExecSummary = async () => {
    await apiRequest(`/api/projects/${id}/ai/exec-summary`, {
      method: 'PATCH',
      body: JSON.stringify({ executive_summary_vi: execSummary }),
    });
    setMsg('Đã lưu Executive Summary.');
    await loadAll();
  };

  const exportCustomDocx = async () => {
    const res = await fetch(`/api/projects/${id}/reports/export-docx`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${getToken()}`,
      },
      body: JSON.stringify({ columns }),
    });
    if (!res.ok) {
      setMsg(`Xuất DOCX thất bại (${res.status})`);
      return;
    }
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `NCS_Report_${overview.project.code}.docx`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const saveColumnPreset = async () => {
    await apiRequest(`/api/projects/${id}/reports/presets`, {
      method: 'POST',
      body: JSON.stringify({ presets: columns }),
    });
    setMsg('Đã lưu cấu hình cột DOCX cá nhân.');
  };

  const handleReverseSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!syncFile) return;
    const fd = new FormData();
    fd.append('report', syncFile);
    const res = await apiRequest(`/api/projects/${id}/reports/sync`, { method: 'POST', body: fd });
    setMsg(`Đồng bộ ngược thành công: cập nhật ${res.updated_rows} dòng, Tỉ lệ Đạt mới: ${res.summary.pass_rate}%.`);
    setSyncFile(null);
    await loadAll();
  };

  if (!overview) return <div>Đang tải dự án...</div>;
  const summary = auditData?.summary || overview.audit_summary;

  return (
    <div className="flex-col gap-4">
      <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18 }}>
            {overview.project.code} — {overview.project.name}
          </h2>
          <p className="text-muted" style={{ margin: '2px 0 0' }}>
            Khách hàng: {overview.project.customer_name} · Thiết bị: {overview.hosts.length} · Nhóm VA:{' '}
            {overview.va_groups.length}
          </p>
        </div>
        <div className="flex gap-2">
          <button className="btn btn-primary" onClick={() => setImportOpen(true)}>
            <IconUpload />
            <span>Nạp .nessus / Master-Script</span>
          </button>
          <button
            className="btn"
            onClick={() => downloadFile(`/api/projects/${id}/export-nessus`, `updated_${id}.nessus`)}
          >
            <IconDownload />
            <span>Xuất .nessus cập nhật</span>
          </button>
        </div>
      </div>

      {msg && (
        <div className="card" style={{ padding: '10px 14px', borderColor: 'var(--accent)' }}>
          {msg}
        </div>
      )}

      <div className="card flex items-center justify-between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div className="flex items-center gap-3">
          <div>
            <div className="text-muted">Tỉ lệ Đạt chuẩn (Đạt / (Tổng - N/A))</div>
            <strong style={{ fontSize: 22 }}>{summary.pass_rate}%</strong>
          </div>
          {summary.summary_stale && (
            <span className="badge badge-warning">Tóm tắt AI cần cập nhật theo số liệu mới</span>
          )}
        </div>
        <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
          {Object.entries(summary.counts || {}).map(([k, v]: any) => {
            const st = STATUS_STYLE[k] || STATUS_STYLE.UNASSESSED;
            return (
              <span key={k} className="badge" style={{ background: st.bg, color: st.color }}>
                {st.label}: {v}
              </span>
            );
          })}
        </div>
      </div>

      <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
        <button className={`btn ${activeTab === 'audit' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('audit')}>
          Rà soát Audit ({auditData?.results?.length || 0})
        </button>
        <button className={`btn ${activeTab === 'va' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('va')}>
          Nhóm lỗ hổng VA ({overview.va_groups.length})
        </button>
        <button className={`btn ${activeTab === 'hosts' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('hosts')}>
          Thiết bị ({overview.hosts.length})
        </button>
        <button className={`btn ${activeTab === 'ai' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('ai')}>
          Mask &amp; AI Workspace
        </button>
        <button className={`btn ${activeTab === 'reports' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('reports')}>
          Báo cáo DOCX/XLSX &amp; Đồng bộ ngược
        </button>
      </div>

      {activeTab === 'audit' && (
        <div className="card flex-col gap-3">
          <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <button
              className={`btn btn-sm ${filterReview ? 'btn-primary' : ''}`}
              onClick={() => setFilterReview(!filterReview)}
            >
              Lọc nhanh: Cần duyệt (Warning/Error/Caution)
            </button>
            {selectedIds.length > 0 && (
              <div className="flex items-center gap-2">
                <select className="select" style={{ width: 170 }} value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)}>
                  {Object.keys(STATUS_STYLE).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <button className="btn btn-primary btn-sm" onClick={handleBulkUpdate}>
                  Đổi hàng loạt ({selectedIds.length})
                </button>
              </div>
            )}
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style={{ width: 34 }}></th>
                  <th>Host</th>
                  <th>STT</th>
                  <th>Tiêu đề</th>
                  <th style={{ width: 190 }}>Trạng thái</th>
                  <th style={{ width: 120 }}>Bằng chứng</th>
                </tr>
              </thead>
              <tbody>
                {(auditData?.results || []).map((r: any) => {
                  const st = STATUS_STYLE[r.status] || STATUS_STYLE.UNASSESSED;
                  return (
                    <tr key={r.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(r.id)}
                          onChange={(e) =>
                            setSelectedIds((p) =>
                              e.target.checked ? [...p, r.id] : p.filter((x) => x !== r.id)
                            )
                          }
                        />
                      </td>
                      <td>{r.ip || r.hostname}</td>
                      <td>
                        <strong>{r.stt}</strong>
                      </td>
                      <td>
                        <div>{r.title}</div>
                        <div className="text-muted">
                          Auto: {r.auto_status}{' '}
                          {r.is_manual_override && <span className="badge badge-info">Đã chốt tay</span>}
                        </div>
                      </td>
                      <td>
                        <select
                          className="select"
                          style={{ background: st.bg, color: st.color, fontWeight: 600 }}
                          value={r.status}
                          onChange={(e) => handleInlineStatusChange(r, e.target.value)}
                        >
                          {Object.keys(STATUS_STYLE).map((k) => (
                            <option key={k} value={k}>
                              {k} ({STATUS_STYLE[k].label})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <button className="btn btn-sm" onClick={() => openEvidence(r)}>
                          Xem raw
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'va' && (
        <div className="card flex-col gap-3">
          <div className="flex items-center gap-2">
            <IconShield />
            <strong>Gom nhóm VA theo [Product + Action] — Zero-Miss Check Active</strong>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Sản phẩm</th>
                  <th>Loại</th>
                  <th>Tiêu đề nhóm</th>
                  <th>Crit / High / Med / Low</th>
                  <th>CVSS Max</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {overview.va_groups.map((g: any) => (
                  <tr key={g.id}>
                    <td>
                      <strong>{g.product}</strong>
                    </td>
                    <td>
                      <span className="badge badge-info">{g.action_type}</span>
                    </td>
                    <td>{g.title_vi}</td>
                    <td>
                      <span className="badge badge-danger">C:{g.count_crit}</span>{' '}
                      <span className="badge badge-warning">H:{g.count_high}</span>{' '}
                      <span className="badge badge-neutral">M:{g.count_med}</span>{' '}
                      <span className="badge badge-success">L:{g.count_low}</span>
                    </td>
                    <td>{g.max_cvss}</td>
                    <td>
                      {g.is_verified ? (
                        <span className="badge badge-success">Đã duyệt Cache</span>
                      ) : (
                        <button className="btn btn-sm" onClick={() => approveVaGroup(g)}>
                          <IconCheck /> Duyệt &amp; Lưu Cache
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'hosts' && (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Hostname</th>
                  <th>IP</th>
                  <th>OS</th>
                  <th>Ảo hóa (MAC OUI)</th>
                  <th>Credentialed</th>
                </tr>
              </thead>
              <tbody>
                {overview.hosts.map((h: any) => (
                  <tr key={h.id}>
                    <td>
                      <strong>{h.hostname}</strong>
                    </td>
                    <td>{h.ip}</td>
                    <td>
                      {h.os_raw} <span className="badge badge-neutral">{h.os_family}</span>
                    </td>
                    <td>{h.virt_platform}</td>
                    <td>
                      {h.is_credentialed ? (
                        <span className="badge badge-success">Credentialed</span>
                      ) : (
                        <span className="badge badge-danger">Non-Credentialed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'ai' && (
        <div className="grid-2">
          <div className="card flex-col gap-3">
            <strong>Cổng Ẩn danh 2 Chiều (Mask / Diff Preview)</strong>
            <div className="text-muted">Từ khóa khách hàng (cách nhau bằng dấu phẩy)</div>
            <div className="flex gap-2">
              <input className="input" value={keywordsText} onChange={(e) => setKeywordsText(e.target.value)} />
              <button className="btn btn-sm" onClick={saveKeywords}>
                Lưu
              </button>
            </div>
            {maskPreview && (
              <>
                <div className="text-muted">Gốc:</div>
                <div className="code-block">{maskPreview.sample_original}</div>
                <div className="text-muted">Sau Mask (0 rò rỉ):</div>
                <div className="code-block">{maskPreview.sample_masked}</div>
              </>
            )}
            <button
              className="btn btn-sm"
              onClick={() =>
                downloadFile(`/api/projects/${id}/mask/workspace-export`, `ai_workspace_masked_${id}.json`)
              }
            >
              <IconDownload /> Xuất gói sạch AI Workspace
            </button>
          </div>

          <div className="card flex-col gap-3">
            <div className="flex items-center justify-between">
              <strong>Tóm tắt Hiện trạng &amp; Kết luận (Executive Summary)</strong>
              <button className="btn btn-primary btn-sm" onClick={generateExecSummaryAi}>
                <IconSparkles /> AI 1-Click Tóm tắt
              </button>
            </div>
            <textarea
              className="textarea"
              rows={8}
              value={execSummary}
              onChange={(e) => setExecSummary(e.target.value)}
              placeholder="Nhấn AI 1-Click Tóm tắt (chỉ gửi thống kê tổng hợp đã mask) hoặc soạn thủ công..."
            />
            <button className="btn btn-sm" onClick={saveExecSummary}>
              <IconCheck /> Lưu Executive Summary
            </button>
          </div>
        </div>
      )}

      {activeTab === 'reports' && (
        <div className="grid-2">
          <div className="card flex-col gap-3">
            <strong>Tùy biến Cột Báo cáo DOCX</strong>
            <div className="flex-col gap-2">
              {columns.map((c, idx) => (
                <div
                  key={c.key}
                  className="flex items-center justify-between"
                  style={{ padding: '6px 10px', border: '1px solid var(--border)', borderRadius: 6 }}
                >
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={c.enabled !== false}
                      onChange={(e) =>
                        setColumns((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, enabled: e.target.checked } : x))
                        )
                      }
                    />
                    <span>{c.label}</span>
                  </label>
                  <div className="flex gap-2">
                    <button
                      className="btn btn-sm"
                      disabled={idx === 0}
                      onClick={() => {
                        const copy = [...columns];
                        [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                        setColumns(copy);
                      }}
                    >
                      ↑
                    </button>
                    <button
                      className="btn btn-sm"
                      disabled={idx === columns.length - 1}
                      onClick={() => {
                        const copy = [...columns];
                        [copy[idx + 1], copy[idx]] = [copy[idx], copy[idx + 1]];
                        setColumns(copy);
                      }}
                    >
                      ↓
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                className="input"
                placeholder="Thêm cột tùy chỉnh..."
                value={newColLabel}
                onChange={(e) => setNewColLabel(e.target.value)}
              />
              <button
                className="btn btn-sm"
                onClick={() => {
                  if (!newColLabel.trim()) return;
                  setColumns([...columns, { key: `custom_${Date.now()}`, label: newColLabel.trim(), enabled: true }]);
                  setNewColLabel('');
                }}
              >
                Thêm
              </button>
            </div>
            <div className="flex gap-2">
              <button className="btn btn-sm" onClick={saveColumnPreset}>
                Lưu Preset cá nhân
              </button>
              <button className="btn btn-primary btn-sm" onClick={exportCustomDocx}>
                <IconDownload /> Xuất Báo cáo .docx
              </button>
              <button
                className="btn btn-sm"
                onClick={async () => {
                  const res = await fetch(`/api/projects/${id}/reports/export-xlsx`, {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${getToken()}` },
                  });
                  const blob = await res.blob();
                  const a = document.createElement('a');
                  a.href = URL.createObjectURL(blob);
                  a.download = `NCS_Report_${overview.project.code}.xlsx`;
                  a.click();
                  URL.revokeObjectURL(a.href);
                }}
              >
                Xuất .xlsx
              </button>
            </div>
          </div>

          <form onSubmit={handleReverseSync} className="card flex-col gap-3">
            <strong>Đồng bộ Ngược từ File .docx / .xlsx Đã Sửa Tay</strong>
            <p className="text-muted" style={{ margin: 0 }}>
              Tải lên file .docx hoặc .xlsx đã chỉnh sửa trạng thái Audit ngoài Word/Excel — hệ thống tự cập nhật lại số liệu và Tỉ lệ Đạt chuẩn mà vẫn giữ nguyên nhận xét thủ công.
            </p>
            <input
              className="input"
              type="file"
              accept=".docx,.xlsx"
              onChange={(e) => setSyncFile(e.target.files?.[0] || null)}
            />
            <button className="btn btn-primary btn-sm" disabled={!syncFile}>
              <IconUpload /> Đồng bộ Ngược
            </button>
          </form>
        </div>
      )}

      <SideDrawer open={importOpen} title="Nạp dữ liệu Scan / Master-Script" onClose={() => setImportOpen(false)}>
        <div className="flex-col gap-4">
          <form onSubmit={handleImportNessus} className="card flex-col gap-2">
            <strong>1. Import file .nessus</strong>
            <input
              className="input"
              type="file"
              accept=".nessus,.xml"
              onChange={(e) => setNessusFile(e.target.files?.[0] || null)}
            />
            <button className="btn btn-primary btn-sm" disabled={!nessusFile}>
              Nạp .nessus
            </button>
          </form>

          <form onSubmit={handleImportMaster} className="card flex-col gap-2">
            <strong>2. Import gói Master-Script (SHA-256 verified)</strong>
            <label className="text-muted">result.json *</label>
            <input
              className="input"
              type="file"
              accept=".json"
              onChange={(e) => setResultFile(e.target.files?.[0] || null)}
            />
            <label className="text-muted">evidence_raw.txt *</label>
            <input
              className="input"
              type="file"
              accept=".txt"
              onChange={(e) => setEvidenceFile(e.target.files?.[0] || null)}
            />
            <button className="btn btn-primary btn-sm" disabled={!resultFile || !evidenceFile}>
              Nạp gói Master-Script
            </button>
          </form>
        </div>
      </SideDrawer>

      <SideDrawer
        open={evidenceDrawer.open}
        title={evidenceDrawer.title}
        onClose={() => setEvidenceDrawer({ open: false, title: '', content: '' })}
      >
        <pre className="code-block">{evidenceDrawer.content}</pre>
      </SideDrawer>
    </div>
  );
};
