import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { apiRequest, downloadFile, getToken } from '../services/api';
import { useToast } from '../components/ToastContext';
import { useDebounce } from '../hooks/useDebounce';
import { SideDrawer } from '../components/SideDrawer';
import { FileDropzone } from '../components/FileDropzone';
import { ProjectMasterTab } from '../components/ProjectMasterTab';
import { InfoTip, Tooltip } from '../components/Tooltip';
import {
  IconUpload,
  IconDownload,
  IconCheck,
  IconShield,
  IconSparkles,
  IconChevronDown,
  IconChevronRight,
} from '../components/SvgIcons';

const STATUS_META: Record<string, { css: string; label: string }> = {
  PASSED: { css: 'status-PASSED', label: 'Đạt' },
  FAILED: { css: 'status-FAILED', label: 'Không đạt' },
  CAUTION: { css: 'status-CAUTION', label: 'Cảnh báo' },
  WARNING: { css: 'status-WARNING', label: 'Cần kiểm tra thủ công' },
  ERROR: { css: 'status-ERROR', label: 'Lỗi thực thi' },
  'N/A': { css: 'status-NA', label: 'Không áp dụng' },
  UNASSESSED: { css: 'status-UNASSESSED', label: 'Chưa đánh giá' },
};

export const ProjectDetailPage: React.FC = () => {
  const { id } = useParams();
  const { notify } = useToast();
  const [overview, setOverview] = useState<any>(null);
  const [auditData, setAuditData] = useState<any>(null);
  const [templates, setTemplates] = useState<any[]>([]);
  const [customs, setCustoms] = useState<any[]>([]);

  // Audit review filters & pagination
  const [filterReview, setFilterReview] = useState(false);
  const [auditSearch, setAuditSearch] = useState('');
  const debouncedAuditSearch = useDebounce(auditSearch, 250);
  const [auditPage, setAuditPage] = useState(1);
  const PAGE_SIZE = 50;

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkStatus, setBulkStatus] = useState('FAILED');
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  // Upload Dropzone state
  const [importOpen, setImportOpen] = useState(false);
  const [nessusFiles, setNessusFiles] = useState<File[]>([]);
  const [masterFiles, setMasterFiles] = useState<File[]>([]);
  const [mapTarget, setMapTarget] = useState<string>(''); // "TEMPLATE:1" or "CUSTOM:2"
  const [importing, setImporting] = useState(false);
  const [evidenceDrawer, setEvidenceDrawer] = useState<{ open: boolean; title: string; content: string }>({
    open: false,
    title: '',
    content: '',
  });
  const [activeTab, setActiveTab] = useState<'master' | 'audit' | 'va' | 'hosts' | 'ai' | 'reports'>('master');
  const [auditTreeView, setAuditTreeView] = useState(true);
  const [expandedAuditGroups, setExpandedAuditGroups] = useState<Record<string, boolean>>({});

  // AI & Mask state
  const [execSummary, setExecSummary] = useState('');
  const [maskPreview, setMaskPreview] = useState<any>(null);
  const [keywordsText, setKeywordsText] = useState('');
  const [aiPasteInput, setAiPasteInput] = useState('');
  const [unmaskedPasteOut, setUnmaskedPasteOut] = useState('');
  const [leakText, setLeakText] = useState('');
  const [leakReport, setLeakReport] = useState<any>(null);
  const [docxMaskFiles, setDocxMaskFiles] = useState<File[]>([]);
  const [activeJobId, setActiveJobId] = useState<number | null>(null);
  const [activeJobProgress, setActiveJobProgress] = useState<number>(0);

  // Report Builder state
  const [columns, setColumns] = useState<any[]>([]);
  const [newColLabel, setNewColLabel] = useState('');
  const [newColDefault, setNewColDefault] = useState('');
  const [syncFiles, setSyncFiles] = useState<File[]>([]);

  const loadAll = async () => {
    const [ov, au, mp, pr, tRes, cRes] = await Promise.all([
      apiRequest(`/api/projects/${id}`),
      apiRequest(
        `/api/projects/${id}/audit-results?filter_review=${filterReview}&search=${encodeURIComponent(debouncedAuditSearch)}`
      ),
      apiRequest(`/api/projects/${id}/mask/preview`).catch(() => null),
      apiRequest(`/api/projects/${id}/reports/presets`).catch(() => null),
      apiRequest<{ templates: any[] }>('/api/templates').catch(() => ({ templates: [] })),
      apiRequest<{ checklists: any[] }>('/api/custom-checklists').catch(() => ({ checklists: [] })),
    ]);
    setOverview(ov);
    setExecSummary(ov.project.executive_summary_vi || '');
    setAuditData(au);
    setTemplates(tRes.templates || []);
    setCustoms(cRes.checklists || []);
    if (mp) {
      setMaskPreview(mp);
      setKeywordsText((mp.custom_keywords || []).join(', '));
    }
    if (pr && columns.length === 0) {
      setColumns(pr.presets?.length > 0 ? pr.presets : pr.default_columns || []);
    }
  };

  useEffect(() => {
    loadAll().catch((e) => notify(e.message, 'error'));
  }, [id, filterReview, debouncedAuditSearch]);

  // Poll active background AI job and auto-refresh when finished
  useEffect(() => {
    if (!activeJobId) return;
    const timer = setInterval(async () => {
      try {
        const res = await apiRequest<{ job: any }>(`/api/jobs/${activeJobId}`);
        setActiveJobProgress(res.job.progress || 0);
        if (res.job.status === 'DONE') {
          clearInterval(timer);
          setActiveJobId(null);
          notify('Tác vụ AI nền đã hoàn thành!', 'success');
          await loadAll();
        } else if (res.job.status === 'FAILED') {
          clearInterval(timer);
          setActiveJobId(null);
          notify(`Tác vụ AI lỗi: ${res.job.error_message}`, 'error');
        }
      } catch {
        clearInterval(timer);
        setActiveJobId(null);
      }
    }, 1200);
    return () => clearInterval(timer);
  }, [activeJobId]);

  const parseMapTarget = () => {
    if (!mapTarget) return { checklist_type: 'TEMPLATE', checklist_id: '' };
    const [t, cid] = mapTarget.split(':');
    return { checklist_type: t, checklist_id: cid };
  };

  const handleImportNessus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nessusFiles.length === 0) return;
    setImporting(true);
    const { checklist_type, checklist_id } = parseMapTarget();
    try {
      let totalHosts = 0;
      let totalVa = 0;
      for (const f of nessusFiles) {
        const fd = new FormData();
        fd.append('nessus', f);
        fd.append('checklist_type', checklist_type);
        if (checklist_id) fd.append('checklist_id', checklist_id);
        const res = await apiRequest(`/api/projects/${id}/import-nessus`, { method: 'POST', body: fd });
        totalHosts += res.imported_hosts;
        totalVa += res.imported_va;
      }
      notify(`Đã nạp ${nessusFiles.length} file .nessus (${totalHosts} host, ${totalVa} VA).`, 'success');
      setNessusFiles([]);
      setImportOpen(false);
      await loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleImportMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (masterFiles.length === 0) return;
    setImporting(true);
    const { checklist_type, checklist_id } = parseMapTarget();
    try {
      const fd = new FormData();
      const zipF = masterFiles.find((f) => f.name.toLowerCase().endsWith('.zip'));
      const jsonF = masterFiles.find((f) => f.name.toLowerCase().endsWith('.json'));
      const txtF = masterFiles.find((f) => f.name.toLowerCase().endsWith('.txt'));
      if (zipF) fd.append('archive_zip', zipF);
      if (jsonF) fd.append('result_json', jsonF);
      if (txtF) fd.append('evidence_raw', txtF);
      fd.append('checklist_type', checklist_type);
      if (checklist_id) fd.append('checklist_id', checklist_id);

      const res = await apiRequest(`/api/projects/${id}/import-master-script`, { method: 'POST', body: fd });
      notify(`Import Master-Script thành công (${res.imported_results} mục, SHA-256 hợp lệ).`, 'success');
      setMasterFiles([]);
      setImportOpen(false);
      await loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setImporting(false);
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
      notify(err.message, 'error');
    }
  };

  const saveInlineNote = async (row: any) => {
    try {
      await apiRequest(`/api/projects/${id}/audit-results/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ note: noteDraft, version: row.version }),
      });
      setEditingNoteId(null);
      notify('Đã cập nhật ghi chú.', 'success');
      await loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleBulkUpdate = async () => {
    if (selectedIds.length === 0) return;
    await apiRequest(`/api/projects/${id}/audit-results/bulk`, {
      method: 'POST',
      body: JSON.stringify({ result_ids: selectedIds, status: bulkStatus }),
    });
    setSelectedIds([]);
    notify('Đã cập nhật trạng thái hàng loạt.', 'success');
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
    notify(`Đã lưu nhóm "${g.title_vi}" vào VA Cache.`, 'success');
    await loadAll();
  };

  const triggerAiJob = async (endpoint: string, body: any = {}) => {
    try {
      const res = await apiRequest<{ job: any }>(`/api/projects/${id}/ai/${endpoint}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (res.job) {
        setActiveJobId(res.job.id);
        setActiveJobProgress(5);
        notify(`Đang chạy tác vụ AI #${res.job.id}...`, 'info');
      } else {
        await loadAll();
      }
    } catch (err: any) {
      notify(err.message, 'error');
    }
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
    notify('Đã cập nhật từ khóa Mask.', 'success');
    await loadAll();
  };

  const runUnmaskPaste = async () => {
    const res = await apiRequest<{ unmasked: string }>(`/api/projects/${id}/mask/unmask`, {
      method: 'POST',
      body: JSON.stringify({ text: aiPasteInput }),
    });
    setUnmaskedPasteOut(res.unmasked);
    notify('Đã giải mã (Unmask) kết quả AI.', 'success');
  };

  const runStandaloneLeakCheck = async () => {
    const res = await apiRequest(`/api/projects/${id}/mask/leak-check`, {
      method: 'POST',
      body: JSON.stringify({ text: leakText }),
    });
    setLeakReport(res);
  };

  const handleDocxTransform = async (mode: 'docx' | 'unmask-docx') => {
    if (docxMaskFiles.length === 0) return;
    const fd = new FormData();
    fd.append('docx', docxMaskFiles[0]);
    const res = await fetch(`/api/projects/${id}/mask/${mode}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${getToken()}` },
      body: fd,
    });
    if (!res.ok) {
      notify(`Lỗi xử lý .docx (${res.status})`, 'error');
      return;
    }
    const leakCnt = res.headers.get('X-Leak-Count');
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${mode === 'docx' ? 'masked' : 'unmasked'}_${docxMaskFiles[0].name}`;
    a.click();
    URL.revokeObjectURL(a.href);
    notify(
      mode === 'docx' ? `Đã Mask .docx (Leak Check: ${leakCnt || 0} rò rỉ).` : 'Đã Unmask .docx thành công.',
      'success'
    );
  };

  const exportReport = async (type: 'docx' | 'xlsx') => {
    const res = await fetch(`/api/projects/${id}/reports/export-${type}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${getToken()}`,
      },
      body: JSON.stringify({ columns }),
    });
    if (!res.ok) {
      notify(`Xuất ${type.toUpperCase()} thất bại (${res.status})`, 'error');
      return;
    }
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `NCS_Report_${overview.project.code}.${type}`;
    a.click();
    URL.revokeObjectURL(a.href);
    notify(`Đã xuất báo cáo ${type.toUpperCase()} chuẩn NCS.`, 'success');
  };

  const handleReverseSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (syncFiles.length === 0) return;
    const fd = new FormData();
    fd.append('report', syncFiles[0]);
    try {
      const res = await apiRequest(`/api/projects/${id}/reports/sync`, { method: 'POST', body: fd });
      notify(
        `Đồng bộ ngược thành công: cập nhật ${res.updated_rows} dòng, Tỉ lệ Đạt: ${res.summary.pass_rate}%.`,
        'success'
      );
      setSyncFiles([]);
      await loadAll();
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const summary = auditData?.summary || overview?.audit_summary;
  const allRows = auditData?.results || [];
  const totalPages = Math.max(1, Math.ceil(allRows.length / PAGE_SIZE));
  const pagedRows = allRows.slice((auditPage - 1) * PAGE_SIZE, auditPage * PAGE_SIZE);

  const auditGroups = useMemo(() => {
    const groups = new Map<string, any[]>();
    for (const r of allRows) {
      const top = String(r.stt || 'Khác').split('.')[0] || 'Khác';
      if (!groups.has(top)) groups.set(top, []);
      groups.get(top)!.push(r);
    }
    return Array.from(groups.entries()).map(([prefix, items]) => ({
      prefix,
      label: prefix === 'Khác' ? 'Khác' : `Nhóm ${prefix}.x`,
      items,
      passed: items.filter((x) => x.status === 'PASSED').length,
      failed: items.filter((x) => x.status === 'FAILED' || x.status === 'ERROR').length,
      review: items.filter((x) => x.status === 'WARNING' || x.status === 'CAUTION').length,
    }));
  }, [allRows]);

  if (!overview) return <div>Đang tải dự án...</div>;

  return (
    <div className="flex-col gap-4">
      <div className="toolbar justify-between">
        <div>
          <h2>
            {overview.project.code} — {overview.project.name}
          </h2>
          <p className="page-desc">
            {overview.project.customer_name} · {overview.hosts.length} thiết bị · {overview.va_groups.length} nhóm VA
          </p>
        </div>
        <div className="flex gap-2">
          <Tooltip content="Tải lên file .nessus hoặc gói Master-Script (.zip / result.json + evidence_raw.txt)">
            <button className="btn btn-primary" onClick={() => setImportOpen(true)}>
              <IconUpload />
              <span>Nạp Scan</span>
            </button>
          </Tooltip>
          <Tooltip content="Xuất lại file .nessus XML đã cập nhật trạng thái">
            <button
              className="btn"
              onClick={() => downloadFile(`/api/projects/${id}/export-nessus`, `updated_${id}.nessus`)}
            >
              <IconDownload />
              <span>Xuất .nessus</span>
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Live Audit Summary Bar + 1-Click AI Toolbar */}
      <div className="card flex-col gap-3">
        <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div className="flex items-center gap-4">
            <div>
              <div className="flex items-center gap-1 text-muted">
                <span>Tỉ lệ Đạt</span>
                <InfoTip text="Đạt / (Tổng tiêu chí - N/A)" />
              </div>
              <strong style={{ fontSize: 22 }}>{summary.pass_rate}%</strong>
            </div>
            {summary.summary_stale && (
              <span className="badge badge-warning">Cần AI Tóm tắt lại</span>
            )}
          </div>
          <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
            {Object.entries(summary.counts || {}).map(([k, v]: any) => {
              const meta = STATUS_META[k] || STATUS_META.UNASSESSED;
              return (
                <span key={k} className={`badge ${meta.css}`}>
                  {meta.label}: {v}
                </span>
              );
            })}
          </div>
        </div>

        <div className="toolbar" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
          <strong style={{ fontSize: 13 }}>AI 1-Click:</strong>
          <InfoTip text="Tự động Mask → Gọi AI → Leak Check → Unmask" />
          <Tooltip content="Dịch & tóm tắt các nhóm lỗ hổng VA sang tiếng Việt">
            <button className="btn btn-sm" onClick={() => triggerAiJob('translate-va', { force: false })}>
              <IconSparkles /> AI Dịch VA
            </button>
          </Tooltip>
          <Tooltip content="Tạo tóm tắt tiếng Việt cho các kết quả Audit">
            <button className="btn btn-sm" onClick={() => triggerAiJob('translate-audit', { force: false })}>
              <IconSparkles /> AI Dịch Audit
            </button>
          </Tooltip>
          <Tooltip content="Gợi ý gom nhóm lại các lỗ hổng VA chưa phân loại">
            <button className="btn btn-sm" onClick={() => triggerAiJob('suggest-va-group', { async: true })}>
              <IconSparkles /> AI Gom nhóm
            </button>
          </Tooltip>
          <Tooltip content="Tổng hợp số liệu đã Mask và viết tóm tắt điều hành">
            <button className="btn btn-primary btn-sm" onClick={() => triggerAiJob('exec-summary', {})}>
              <IconSparkles /> AI Tóm tắt
            </button>
          </Tooltip>
          {activeJobId && (
            <span className="badge badge-info">
              Job #{activeJobId}: {activeJobProgress}%
            </span>
          )}
        </div>
      </div>

      <div className="toolbar">
        <button className={`btn ${activeTab === 'master' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('master')}>
          Host Master
        </button>
        <button className={`btn ${activeTab === 'audit' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('audit')}>
          Audit ({allRows.length})
        </button>
        <button className={`btn ${activeTab === 'va' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('va')}>
          Nhóm VA ({overview.va_groups.length})
        </button>
        <button className={`btn ${activeTab === 'hosts' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('hosts')}>
          Thiết bị ({overview.hosts.length})
        </button>
        <button className={`btn ${activeTab === 'ai' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('ai')}>
          Mask &amp; AI
        </button>
        <button className={`btn ${activeTab === 'reports' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('reports')}>
          Báo cáo
        </button>
      </div>

      {activeTab === 'master' && id && (
        <ProjectMasterTab projectId={id} onChanged={() => loadAll().catch(() => {})} />
      )}

      {activeTab === 'audit' && (
        <div className="card flex-col gap-3">
          <div className="toolbar justify-between">
            <div className="toolbar toolbar-grow">
              <input
                className="input toolbar-grow"
                style={{ maxWidth: 280 }}
                placeholder="Tìm STT, tiêu đề, ghi chú..."
                value={auditSearch}
                onChange={(e) => {
                  setAuditSearch(e.target.value);
                  setAuditPage(1);
                }}
              />
              <Tooltip content="Chỉ hiển thị Warning, Error hoặc Caution">
                <button
                  className={`btn btn-sm ${filterReview ? 'btn-primary' : ''}`}
                  onClick={() => {
                    setFilterReview(!filterReview);
                    setAuditPage(1);
                  }}
                >
                  Cần duyệt
                </button>
              </Tooltip>
              <button
                className={`btn btn-sm ${auditTreeView ? 'btn-primary' : ''}`}
                onClick={() => setAuditTreeView(!auditTreeView)}
              >
                {auditTreeView ? 'Cây 2 cấp' : 'Bảng phẳng'}
              </button>
              {auditTreeView && (
                <>
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      const next: Record<string, boolean> = {};
                      auditGroups.forEach((g) => (next[g.prefix] = true));
                      setExpandedAuditGroups(next);
                    }}
                  >
                    Mở hết
                  </button>
                  <button className="btn btn-sm" onClick={() => setExpandedAuditGroups({})}>
                    Thu gọn
                  </button>
                </>
              )}
            </div>
            {selectedIds.length > 0 && (
              <div className="flex items-center gap-2">
                <select className="select select-sm" style={{ width: 140 }} value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)}>
                  {Object.keys(STATUS_META).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <button className="btn btn-primary btn-sm" onClick={handleBulkUpdate}>
                  Đổi ({selectedIds.length})
                </button>
              </div>
            )}
          </div>

          {auditTreeView ? (
            <div className="tree-list">
              {auditGroups.map((grp) => {
                const isOpen = expandedAuditGroups[grp.prefix] ?? (auditGroups.length <= 2 || Boolean(debouncedAuditSearch.trim()));
                return (
                  <div key={grp.prefix}>
                    <div
                      className="tree-cat-row"
                      onClick={() =>
                        setExpandedAuditGroups((p) => ({ ...p, [grp.prefix]: !isOpen }))
                      }
                    >
                      <div className="flex items-center gap-2">
                        {isOpen ? <IconChevronDown /> : <IconChevronRight />}
                        <strong className="mono">{grp.label}</strong>
                        <span className="badge badge-neutral">{grp.items.length} mục</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="badge status-PASSED">Đạt: {grp.passed}</span>
                        {grp.failed > 0 && <span className="badge status-FAILED">Lỗi: {grp.failed}</span>}
                        {grp.review > 0 && <span className="badge status-WARNING">Duyệt: {grp.review}</span>}
                      </div>
                    </div>
                    {isOpen && (
                      <div className="table-wrap" style={{ border: 'none', borderRadius: 0 }}>
                        <table>
                          <tbody>
                            {grp.items.map((r: any) => {
                              const meta = STATUS_META[r.status] || STATUS_META.UNASSESSED;
                              return (
                                <tr key={r.id}>
                                  <td style={{ width: 34 }}>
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
                                  <td className="mono" style={{ width: 130 }}>{r.ip || r.hostname}</td>
                                  <td className="mono" style={{ width: 95 }}>
                                    <strong>{r.stt}</strong>
                                  </td>
                                  <td>
                                    <div>{r.title}</div>
                                    {r.actual_summary_vi && <div className="text-muted">VI: {r.actual_summary_vi}</div>}
                                    <div className="text-muted">
                                      Auto: <span className="mono">{r.auto_status}</span>{' '}
                                      {r.is_manual_override && <span className="badge badge-info">Đã chốt tay</span>}
                                    </div>
                                  </td>
                                  <td style={{ width: 205 }}>
                                    <select
                                      className={`select select-sm ${meta.css}`}
                                      style={{ fontWeight: 600 }}
                                      value={r.status}
                                      onChange={(e) => handleInlineStatusChange(r, e.target.value)}
                                    >
                                      {Object.keys(STATUS_META).map((k) => (
                                        <option key={k} value={k}>
                                          {k} ({STATUS_META[k].label})
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                  <td style={{ width: 200 }}>
                                    {editingNoteId === r.id ? (
                                      <div className="flex gap-2">
                                        <input
                                          className="input input-sm"
                                          value={noteDraft}
                                          onChange={(e) => setNoteDraft(e.target.value)}
                                        />
                                        <button className="btn btn-primary btn-sm" onClick={() => saveInlineNote(r)}>
                                          Lưu
                                        </button>
                                      </div>
                                    ) : (
                                      <div
                                        onClick={() => {
                                          setEditingNoteId(r.id);
                                          setNoteDraft(r.note || '');
                                        }}
                                        style={{ cursor: 'pointer', minHeight: 24 }}
                                        title="Bấm để sửa ghi chú"
                                      >
                                        {r.note || <span className="text-muted">+ Thêm ghi chú</span>}
                                      </div>
                                    )}
                                  </td>
                                  <td style={{ width: 95 }}>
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
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
          <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style={{ width: 34 }}></th>
                  <th>Host</th>
                  <th style={{ width: 95 }}>STT</th>
                  <th>Tiêu đề &amp; Tóm tắt</th>
                  <th style={{ width: 205 }}>Trạng thái</th>
                  <th style={{ width: 210 }}>Ghi chú lý do</th>
                  <th style={{ width: 100 }}>Bằng chứng</th>
                </tr>
              </thead>
              <tbody>
                {pagedRows.map((r: any) => {
                  const meta = STATUS_META[r.status] || STATUS_META.UNASSESSED;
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
                        {r.actual_summary_vi && <div className="text-muted">VI: {r.actual_summary_vi}</div>}
                        <div className="text-muted">
                          Auto: {r.auto_status}{' '}
                          {r.is_manual_override && <span className="badge badge-info">Đã chốt tay</span>}
                        </div>
                      </td>
                      <td>
                        <select
                          className={`select ${meta.css}`}
                          style={{ fontWeight: 600 }}
                          value={r.status}
                          onChange={(e) => handleInlineStatusChange(r, e.target.value)}
                        >
                          {Object.keys(STATUS_META).map((k) => (
                            <option key={k} value={k}>
                              {k} ({STATUS_META[k].label})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        {editingNoteId === r.id ? (
                          <div className="flex gap-2">
                            <input
                              className="input"
                              style={{ height: 32 }}
                              value={noteDraft}
                              onChange={(e) => setNoteDraft(e.target.value)}
                            />
                            <button className="btn btn-primary btn-sm" onClick={() => saveInlineNote(r)}>
                              Lưu
                            </button>
                          </div>
                        ) : (
                          <div
                            onClick={() => {
                              setEditingNoteId(r.id);
                              setNoteDraft(r.note || '');
                            }}
                            style={{ cursor: 'pointer', minHeight: 24 }}
                            title="Bấm để sửa ghi chú"
                          >
                            {r.note || <span className="text-muted">+ Thêm ghi chú</span>}
                          </div>
                        )}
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

          {totalPages > 1 && (
            <div className="flex items-center justify-between">
              <span className="text-muted">
                Trang {auditPage} / {totalPages} (Tổng {allRows.length} dòng)
              </span>
              <div className="flex gap-2">
                <button className="btn btn-sm" disabled={auditPage <= 1} onClick={() => setAuditPage((p) => p - 1)}>
                  Trước
                </button>
                <button
                  className="btn btn-sm"
                  disabled={auditPage >= totalPages}
                  onClick={() => setAuditPage((p) => p + 1)}
                >
                  Sau
                </button>
              </div>
            </div>
          )}
          </>
          )}
        </div>
      )}

      {activeTab === 'va' && (
        <div className="card flex-col gap-3">
          <div className="flex items-center gap-2">
            <IconShield />
            <h3>Gom nhóm VA theo [Product + Action] — Zero-Miss Check Active</h3>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Sản phẩm</th>
                  <th>Loại</th>
                  <th>Tiêu đề &amp; Việt hóa</th>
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
                    <td>
                      <Tooltip content={g.title_vi}>
                        <div className="cell-ellipsis" style={{ maxWidth: 360 }}>{g.title_vi}</div>
                      </Tooltip>
                      {g.impact_vi && (
                        <Tooltip content={g.impact_vi}>
                          <div className="text-muted cell-ellipsis" style={{ maxWidth: 360 }}>{g.impact_vi}</div>
                        </Tooltip>
                      )}
                    </td>
                    <td>
                      <span className="badge badge-danger">C:{g.count_crit}</span>{' '}
                      <span className="badge badge-warning">H:{g.count_high}</span>{' '}
                      <span className="badge badge-neutral">M:{g.count_med}</span>{' '}
                      <span className="badge badge-success">L:{g.count_low}</span>
                    </td>
                    <td className="mono">{g.max_cvss}</td>
                    <td>
                      {g.is_verified ? (
                        <span className="badge badge-success">Đã duyệt</span>
                      ) : (
                        <Tooltip content="Duyệt và lưu vào VA Cache dùng chung">
                          <button className="btn btn-sm" onClick={() => approveVaGroup(g)}>
                            <IconCheck /> Lưu Cache
                          </button>
                        </Tooltip>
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
                  <th>Asset_ID</th>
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
                    <td className="mono">{h.asset_id || '—'}</td>
                    <td>
                      <strong>{h.hostname}</strong>
                    </td>
                    <td className="mono">{h.ip}</td>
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
        <div className="flex-col gap-4">
          <div className="grid-2">
            <div className="card flex-col gap-3">
              <h3>Cổng Ẩn danh 2 Chiều (Mask / Diff Preview)</h3>
              <label className="form-label">Từ khóa khách hàng (cách nhau bằng dấu phẩy)</label>
              <div className="flex gap-2">
                <input className="input" value={keywordsText} onChange={(e) => setKeywordsText(e.target.value)} />
                <button className="btn btn-sm" onClick={saveKeywords}>
                  Lưu
                </button>
              </div>
              {maskPreview && (
                <>
                  <div className="text-muted">Dữ liệu gốc:</div>
                  <div className="code-block">{maskPreview.sample_original}</div>
                  <div className="text-muted">Sau Mask (chế độ xem trước chỉ đọc):</div>
                  <div className="code-block">{maskPreview.sample_masked}</div>
                </>
              )}
              <Tooltip content="Xuất gói JSON đã ẩn danh để xử lý AI ngoài">
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    downloadFile(`/api/projects/${id}/mask/workspace-export`, `ai_workspace_masked_${id}.json`)
                  }
                >
                  <IconDownload /> Xuất JSON
                </button>
              </Tooltip>
            </div>

            <div className="card flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3>Tóm tắt Điều hành</h3>
                <button className="btn btn-primary btn-sm" onClick={() => triggerAiJob('exec-summary', {})}>
                  <IconSparkles /> AI Tóm tắt
                </button>
              </div>
              <textarea
                className="textarea"
                rows={7}
                value={execSummary}
                onChange={(e) => setExecSummary(e.target.value)}
                placeholder="Nhấn AI Tóm tắt hoặc soạn thủ công..."
              />
              <button
                className="btn btn-sm"
                onClick={async () => {
                  await apiRequest(`/api/projects/${id}/ai/exec-summary`, {
                    method: 'PATCH',
                    body: JSON.stringify({ executive_summary_vi: execSummary }),
                  });
                  notify('Đã lưu Executive Summary.', 'success');
                  await loadAll();
                }}
              >
                <IconCheck /> Lưu
              </button>
            </div>
          </div>

          <div className="grid-2">
            <div className="card flex-col gap-3">
              <h3>Giải mã Unmask</h3>
              <textarea
                className="textarea"
                rows={4}
                placeholder="Dán văn bản chứa token [IP_001], [HOST_001]..."
                value={aiPasteInput}
                onChange={(e) => setAiPasteInput(e.target.value)}
              />
              <button className="btn btn-primary btn-sm" onClick={runUnmaskPaste} disabled={!aiPasteInput}>
                Unmask
              </button>
              {unmaskedPasteOut && <div className="code-block">{unmaskedPasteOut}</div>}
            </div>

            <div className="card flex-col gap-3">
              <h3>Mask .docx &amp; Leak Check</h3>
              <FileDropzone
                label="Chọn file .docx"
                accept=".docx"
                files={docxMaskFiles}
                onChange={setDocxMaskFiles}
              />
              <div className="flex gap-2">
                <button
                  className="btn btn-sm"
                  disabled={docxMaskFiles.length === 0}
                  onClick={() => handleDocxTransform('docx')}
                >
                  Mask .docx
                </button>
                <button
                  className="btn btn-sm"
                  disabled={docxMaskFiles.length === 0}
                  onClick={() => handleDocxTransform('unmask-docx')}
                >
                  Unmask .docx
                </button>
              </div>
              <textarea
                className="textarea"
                rows={2}
                placeholder="Văn bản kiểm tra rò rỉ (IPv4/IPv6/Email/Domain/X.509)..."
                value={leakText}
                onChange={(e) => setLeakText(e.target.value)}
              />
              <button className="btn btn-sm" onClick={runStandaloneLeakCheck}>
                Leak Check
              </button>
              {leakReport && (
                <div>
                  <span className={`badge ${leakReport.passed ? 'badge-success' : 'badge-danger'}`}>
                    {leakReport.passed ? 'PASS: 0 rò rỉ' : `CẢNH BÁO: ${leakReport.leak_count} mục nghi rò rỉ`}
                  </span>
                  {leakReport.leaks?.length > 0 && (
                    <div className="table-wrap mt-2">
                      <table>
                        <thead>
                          <tr>
                            <th>Loại</th>
                            <th>Giá trị nghi rò rỉ</th>
                          </tr>
                        </thead>
                        <tbody>
                          {leakReport.leaks.map((l: any, i: number) => (
                            <tr key={i}>
                              <td>{l.type}</td>
                              <td>{l.value}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'reports' && (
        <div className="grid-2">
          <div className="card flex-col gap-3">
            <h3>Xuất Báo cáo Chuẩn NCS (SAMPLE.docx) &amp; Tùy biến Cột</h3>
            <div className="flex-col gap-2">
              {columns.map((c, idx) => (
                <div
                  key={c.key}
                  className="flex items-center justify-between"
                  style={{ padding: '8px 12px', border: '1px solid var(--border)', borderRadius: 8 }}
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
            <div className="grid-2">
              <input
                className="input"
                placeholder="Tên cột tùy chỉnh..."
                value={newColLabel}
                onChange={(e) => setNewColLabel(e.target.value)}
              />
              <div className="flex gap-2">
                <input
                  className="input"
                  placeholder="Giá trị mặc định"
                  value={newColDefault}
                  onChange={(e) => setNewColDefault(e.target.value)}
                />
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    if (!newColLabel.trim()) return;
                    setColumns([
                      ...columns,
                      {
                        key: `custom_${Date.now()}`,
                        label: newColLabel.trim(),
                        defaultValue: newColDefault.trim(),
                        enabled: true,
                      },
                    ]);
                    setNewColLabel('');
                    setNewColDefault('');
                  }}
                >
                  Thêm
                </button>
              </div>
            </div>
            <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
              <button
                className="btn btn-sm"
                onClick={async () => {
                  await apiRequest(`/api/projects/${id}/reports/presets`, {
                    method: 'POST',
                    body: JSON.stringify({ presets: columns }),
                  });
                  notify('Đã lưu cấu hình cột.', 'success');
                }}
              >
                Lưu Preset
              </button>
              <Tooltip content="Xuất báo cáo Word chuẩn SAMPLE.docx">
                <button className="btn btn-primary btn-sm" onClick={() => exportReport('docx')}>
                  <IconDownload /> Tải Word
                </button>
              </Tooltip>
              <Tooltip content="Xuất bảng Excel 6 sheet chuẩn NCS">
                <button className="btn btn-sm" onClick={() => exportReport('xlsx')}>
                  <IconDownload /> Tải Excel
                </button>
              </Tooltip>
            </div>
          </div>

          <form onSubmit={handleReverseSync} className="card flex-col gap-3">
            <div className="flex items-center gap-2">
              <h3>Đồng bộ Ngược</h3>
              <InfoTip text="Tải lên file .docx hoặc .xlsx đã sửa tay trạng thái Audit để đồng bộ ngược." />
            </div>
            <FileDropzone
              label="Chọn .docx / .xlsx đã chỉnh sửa"
              accept=".docx,.xlsx"
              files={syncFiles}
              onChange={setSyncFiles}
            />
            <button className="btn btn-primary btn-sm" disabled={syncFiles.length === 0}>
              <IconUpload /> Đồng bộ
            </button>
          </form>
        </div>
      )}

      <SideDrawer open={importOpen} title="Nạp dữ liệu Scan / Master-Script" onClose={() => setImportOpen(false)}>
        <div className="flex-col gap-4">
          <div>
            <label className="form-label">Ánh xạ kết quả Audit theo Checklist (tùy chọn)</label>
            <select className="select" value={mapTarget} onChange={(e) => setMapTarget(e.target.value)}>
              <option value="">-- Tự động theo dữ liệu gốc --</option>
              {templates.map((t) => (
                <option key={`T${t.id}`} value={`TEMPLATE:${t.id}`}>
                  Template: {t.name}
                </option>
              ))}
              {customs.map((c) => (
                <option key={`C${c.id}`} value={`CUSTOM:${c.id}`}>
                  Custom: {c.code} — {c.name}
                </option>
              ))}
            </select>
          </div>

          <form onSubmit={handleImportNessus} className="card flex-col gap-3">
            <h3>1. Import nhiều file .nessus</h3>
            <FileDropzone
              label="Kéo-thả hoặc chọn các file .nessus"
              accept=".nessus,.xml"
              multiple
              files={nessusFiles}
              onChange={setNessusFiles}
            />
            <button className="btn btn-primary btn-sm" disabled={importing || nessusFiles.length === 0}>
              Nạp {nessusFiles.length} file .nessus
            </button>
          </form>

          <form onSubmit={handleImportMaster} className="card flex-col gap-3">
            <h3>2. Import gói Master-Script (.zip hoặc result.json + evidence_raw.txt)</h3>
            <FileDropzone
              label="Kéo-thả .zip hoặc đồng thời result.json + evidence_raw.txt"
              accept=".zip,.json,.txt"
              multiple
              files={masterFiles}
              onChange={setMasterFiles}
            />
            <button className="btn btn-primary btn-sm" disabled={importing || masterFiles.length === 0}>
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
