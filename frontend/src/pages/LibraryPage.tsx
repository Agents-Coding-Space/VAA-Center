import React, { useEffect, useState } from 'react';
import { apiRequest, downloadFile } from '../services/api';
import { useAuth } from '../store/AuthContext';
import { useToast } from '../components/ToastContext';
import { useDebounce } from '../hooks/useDebounce';
import { SideDrawer } from '../components/SideDrawer';
import { FileDropzone } from '../components/FileDropzone';
import {
  IconUpload,
  IconSearch,
  IconLock,
  IconTrash,
  IconCode,
  IconCheck,
  IconPlus,
  IconDownload,
  IconSparkles,
} from '../components/SvgIcons';

export const LibraryPage: React.FC = () => {
  const { user } = useAuth();
  const { notify } = useToast();
  const isAdmin = user?.role === 'ADMIN';
  const [mode, setMode] = useState<'templates' | 'custom'>('templates');

  // Templates state
  const [templates, setTemplates] = useState<any[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 250);
  const [page, setPage] = useState(1);

  // Upload Dropzone state (Templates)
  const [showUploadPanel, setShowUploadPanel] = useState(false);
  const [uploadName, setUploadName] = useState('');
  const [uploadStd, setUploadStd] = useState('CIS');
  const [auditFiles, setAuditFiles] = useState<File[]>([]);
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [attachPdfFiles, setAttachPdfFiles] = useState<File[]>([]);

  // Testcase Drawer
  const [activeTc, setActiveTc] = useState<any>(null);
  const [tcScript, setTcScript] = useState('');
  const [trForm, setTrForm] = useState({
    title_vi: '',
    description_vi: '',
    rationale_vi: '',
    impact_vi: '',
    solution_vi: '',
    is_verified: false,
    version: 1,
  });

  // Cross-map state
  const [crossTargetId, setCrossTargetId] = useState<number | ''>('');
  const [crossMapResult, setCrossMapResult] = useState<any>(null);

  // Custom Checklists & Split-Pane Builder state
  const [customs, setCustoms] = useState<any[]>([]);
  const [selectedCustomId, setSelectedCustomId] = useState<number | null>(null);
  const [customDetail, setCustomDetail] = useState<any>(null);
  const [createCustomOpen, setCreateCustomOpen] = useState(false);
  const [customForm, setCustomForm] = useState({
    code: '',
    name: '',
    template_id: '' as string | number,
    os_type: 'Windows',
    visibility: 'TEAM',
  });

  // Builder left-pane source state
  const [builderSourceTplId, setBuilderSourceTplId] = useState<number | null>(null);
  const [builderSourceDetail, setBuilderSourceDetail] = useState<any>(null);
  const [builderSearch, setBuilderSearch] = useState('');
  const [builderCatFilter, setBuilderCatFilter] = useState<string>('');
  const [builderCheckedSourceIds, setBuilderCheckedSourceIds] = useState<number[]>([]);
  const [dropActive, setDropActive] = useState(false);

  // Builder right-pane actions
  const [selectedMergeIds, setSelectedMergeIds] = useState<number[]>([]);
  const [dragReorderIdx, setDragReorderIdx] = useState<number | null>(null);
  const [editCustomTc, setEditCustomTc] = useState<any>(null);
  const [editCustomForm, setEditCustomForm] = useState({
    title: '',
    description: '',
    solution: '',
    is_manual: false,
    script_content: '',
  });
  const [manualOpen, setManualOpen] = useState(false);
  const [manualForm, setManualForm] = useState({ title: '', description: '', solution: '', is_manual: true });

  const loadTemplates = async () => {
    const res = await apiRequest<{ templates: any[] }>('/api/templates');
    const list = res.templates || [];
    setTemplates(list);
    if (!selectedTemplateId && list.length > 0) setSelectedTemplateId(list[0].id);
    if (!builderSourceTplId && list.length > 0) setBuilderSourceTplId(list[0].id);
  };

  const loadCustoms = async () => {
    const res = await apiRequest<{ checklists: any[] }>('/api/custom-checklists');
    const list = res.checklists || [];
    setCustoms(list);
    if (!selectedCustomId && list.length > 0) setSelectedCustomId(list[0].id);
  };

  useEffect(() => {
    loadTemplates().catch(() => {});
    loadCustoms().catch(() => {});
  }, []);

  useEffect(() => {
    if (!selectedTemplateId) return;
    apiRequest(
      `/api/templates/${selectedTemplateId}?search=${encodeURIComponent(debouncedSearch)}&page=${page}&limit=50`
    )
      .then((res) => setDetail(res))
      .catch((e) => notify(e.message, 'error'));
  }, [selectedTemplateId, debouncedSearch, page]);

  useEffect(() => {
    if (!builderSourceTplId) return;
    apiRequest(`/api/templates/${builderSourceTplId}?search=${encodeURIComponent(builderSearch)}&page=1&limit=200`)
      .then((res) => setBuilderSourceDetail(res))
      .catch(() => {});
  }, [builderSourceTplId, builderSearch]);

  useEffect(() => {
    if (!selectedCustomId) return;
    apiRequest(`/api/custom-checklists/${selectedCustomId}`)
      .then((res) => {
        setCustomDetail(res);
        setSelectedMergeIds([]);
      })
      .catch((e) => notify(e.message, 'error'));
  }, [selectedCustomId]);

  const handleUploadTemplates = async (e: React.FormEvent) => {
    e.preventDefault();
    if (auditFiles.length === 0) return;
    setUploading(true);
    setUploadProgress(10);
    try {
      let lastTpl: any = null;
      for (let i = 0; i < auditFiles.length; i++) {
        const fd = new FormData();
        if (auditFiles.length === 1 && uploadName) fd.append('name', uploadName);
        fd.append('standard', uploadStd);
        fd.append('audit', auditFiles[i]);
        if (pdfFiles[0]) fd.append('pdf', pdfFiles[0]);
        const res = await apiRequest<{ template: any }>('/api/templates/upload', {
          method: 'POST',
          body: fd,
        });
        lastTpl = res.template;
        setUploadProgress(Math.round(((i + 1) / auditFiles.length) * 100));
      }
      setAuditFiles([]);
      setPdfFiles([]);
      setUploadName('');
      setShowUploadPanel(false);
      await loadTemplates();
      if (lastTpl) setSelectedTemplateId(lastTpl.id);
      notify(`Đã nạp ${auditFiles.length} file .audit thành công!`, 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleAttachPdf = async () => {
    if (!selectedTemplateId || attachPdfFiles.length === 0) return;
    try {
      const fd = new FormData();
      fd.append('pdf', attachPdfFiles[0]);
      const res = await apiRequest(`/api/templates/${selectedTemplateId}/pdf`, {
        method: 'PATCH',
        body: fd,
      });
      setAttachPdfFiles([]);
      notify(`Đã bổ sung PDF (${res.enriched_count} mục được làm giàu Rationale/Impact).`, 'success');
      const refreshed = await apiRequest(`/api/templates/${selectedTemplateId}?page=${page}&limit=50`);
      setDetail(refreshed);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDeleteTemplate = async (id: number) => {
    if (!confirm('Xóa Template này?')) return;
    try {
      await apiRequest(`/api/templates/${id}`, { method: 'DELETE' });
      setDetail(null);
      setSelectedTemplateId(null);
      await loadTemplates();
      notify('Đã xóa Template.', 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const openTestcase = async (tc: any) => {
    setActiveTc(tc);
    setTrForm({
      title_vi: tc.title_vi || '',
      description_vi: tc.description_vi || '',
      rationale_vi: tc.rationale_vi || '',
      impact_vi: tc.impact_vi || '',
      solution_vi: tc.solution_vi || '',
      is_verified: Boolean(tc.is_verified),
      version: tc.translation_version || 1,
    });
    try {
      const sc = await apiRequest<{ content: string }>(`/api/templates/testcases/${tc.id}/script`);
      setTcScript(sc.content || '');
    } catch {
      setTcScript('');
    }
  };

  const saveTranslation = async () => {
    if (!activeTc) return;
    try {
      const res = await apiRequest<{ translation: any }>(
        `/api/templates/testcases/${activeTc.id}/translation`,
        { method: 'PATCH', body: JSON.stringify(trForm) }
      );
      setTrForm((prev) => ({ ...prev, version: res.translation.version }));
      notify(`Đã lưu bản dịch cho ${activeTc.stt}`, 'success');
      if (selectedTemplateId) {
        const refreshed = await apiRequest(
          `/api/templates/${selectedTemplateId}?search=${encodeURIComponent(debouncedSearch)}&page=${page}&limit=50`
        );
        setDetail(refreshed);
      }
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const runCrossMap = async (withAiFallback = false) => {
    if (!selectedTemplateId || !crossTargetId) return;
    try {
      const endpoint = withAiFallback
        ? `/api/templates/${selectedTemplateId}/ai/cross-map-fallback`
        : `/api/templates/${selectedTemplateId}/cross-map`;
      const res = await apiRequest(endpoint, {
        method: 'POST',
        body: JSON.stringify({ target_template_id: Number(crossTargetId) }),
      });
      setCrossMapResult(res);
      notify(`Map chéo xong: ${res.matched_count}/${res.total_source} khớp.`, 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const triggerAiTranslateTemplate = async () => {
    if (!selectedTemplateId) return;
    try {
      const res = await apiRequest<{ job: any }>(`/api/templates/${selectedTemplateId}/ai/translate`, {
        method: 'POST',
        body: JSON.stringify({ force: false }),
      });
      notify(`Đã đưa tác vụ AI Việt hóa Template vào hàng đợi (Job #${res.job.id}).`, 'info');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  // Custom Checklist Handlers
  const handleCreateCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ checklist: any }>('/api/custom-checklists', {
        method: 'POST',
        body: JSON.stringify({
          ...customForm,
          template_id: customForm.template_id ? Number(customForm.template_id) : null,
        }),
      });
      setCreateCustomOpen(false);
      setCustomForm({ code: '', name: '', template_id: '', os_type: 'Windows', visibility: 'TEAM' });
      await loadCustoms();
      setSelectedCustomId(res.checklist.id);
      setMode('custom');
      notify('Đã tạo Custom Checklist mới.', 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const addSourceItemsToCustom = async (ids: number[]) => {
    if (!selectedCustomId || ids.length === 0) return;
    try {
      const res = await apiRequest(`/api/custom-checklists/${selectedCustomId}/items`, {
        method: 'POST',
        body: JSON.stringify({ template_testcase_ids: ids }),
      });
      setCustomDetail(res);
      setBuilderCheckedSourceIds([]);
      notify(`Đã thêm ${ids.length} testcase vào Custom Checklist.`, 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDropToCustom = async (e: React.DragEvent) => {
    e.preventDefault();
    setDropActive(false);
    const raw = e.dataTransfer.getData('application/x-va-source-ids');
    if (raw) {
      try {
        const ids = JSON.parse(raw);
        if (Array.isArray(ids) && ids.length > 0) {
          await addSourceItemsToCustom(ids);
        }
      } catch {
        // ignore invalid drag payload
      }
    }
  };

  const handleDropReorder = async (dropIdx: number) => {
    if (dragReorderIdx === null || dragReorderIdx === dropIdx || !customDetail) return;
    const list = [...customDetail.testcases];
    const [moved] = list.splice(dragReorderIdx, 1);
    list.splice(dropIdx, 0, moved);
    setDragReorderIdx(null);
    const res = await apiRequest(`/api/custom-checklists/${customDetail.checklist.id}/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ ordered_ids: list.map((t) => t.id) }),
    });
    setCustomDetail(res);
  };

  const handleMergeSelected = async () => {
    if (!customDetail || selectedMergeIds.length < 2) return;
    const res = await apiRequest(`/api/custom-checklists/${customDetail.checklist.id}/merge`, {
      method: 'POST',
      body: JSON.stringify({ testcase_ids: selectedMergeIds }),
    });
    setCustomDetail(res);
    setSelectedMergeIds([]);
    notify('Đã gộp testcase & sinh sub-script gộp.', 'success');
  };

  const handleDeleteCustomItem = async (tcId: number) => {
    if (!customDetail) return;
    const res = await apiRequest(`/api/custom-checklists/${customDetail.checklist.id}/items/${tcId}`, {
      method: 'DELETE',
    });
    setCustomDetail(res);
    notify('Đã xóa testcase và đánh số lại STT.', 'success');
  };

  const saveEditCustomItem = async () => {
    if (!customDetail || !editCustomTc) return;
    const res = await apiRequest(
      `/api/custom-checklists/${customDetail.checklist.id}/items/${editCustomTc.id}`,
      { method: 'PATCH', body: JSON.stringify(editCustomForm) }
    );
    setCustomDetail(res);
    setEditCustomTc(null);
    notify('Đã cập nhật testcase trong Custom Checklist.', 'success');
  };

  const saveManualItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customDetail) return;
    const res = await apiRequest(`/api/custom-checklists/${customDetail.checklist.id}/items`, {
      method: 'POST',
      body: JSON.stringify({ manual_item: manualForm }),
    });
    setCustomDetail(res);
    setManualOpen(false);
    setManualForm({ title: '', description: '', solution: '', is_manual: true });
    notify('Đã thêm testcase thủ công.', 'success');
  };

  const filteredSourceTcs = (builderSourceDetail?.testcases || []).filter(
    (tc: any) => !builderCatFilter || String(tc.category_id) === builderCatFilter
  );

  return (
    <div className="flex-col gap-4">
      <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2>Kho Checklist &amp; Script</h2>
          <p className="page-desc">
            Quản lý nguồn Template .audit/.pdf bất biến và trình dựng Custom Checklist kéo-thả 2 cột
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            className={`btn ${mode === 'templates' ? 'btn-primary' : ''}`}
            onClick={() => setMode('templates')}
          >
            Templates ({templates.length})
          </button>
          <button
            className={`btn ${mode === 'custom' ? 'btn-primary' : ''}`}
            onClick={() => setMode('custom')}
          >
            Custom Builder ({customs.length})
          </button>
          {mode === 'templates' && isAdmin && (
            <button className="btn btn-primary" onClick={() => setShowUploadPanel(!showUploadPanel)}>
              <IconUpload />
              <span>Nạp .audit / .pdf</span>
            </button>
          )}
          {mode === 'custom' && (
            <button className="btn btn-primary" onClick={() => setCreateCustomOpen(true)}>
              <IconPlus />
              <span>Tạo Custom Checklist</span>
            </button>
          )}
        </div>
      </div>

      {/* Prominent Inline Drag-and-Drop Upload Panel for Templates */}
      {mode === 'templates' && isAdmin && showUploadPanel && (
        <form onSubmit={handleUploadTemplates} className="card flex-col gap-4">
          <div className="flex items-center justify-between">
            <h3>Tải lên file .audit (một hoặc nhiều file) &amp; CIS Benchmark .pdf</h3>
            <button type="button" className="btn btn-sm" onClick={() => setShowUploadPanel(false)}>
              Thu gọn
            </button>
          </div>
          <div className="grid-2">
            <div>
              <label className="form-label">Tên Template (để trống để lấy tự động từ file)</label>
              <input
                className="input"
                value={uploadName}
                onChange={(e) => setUploadName(e.target.value)}
                placeholder="VD: CIS Windows Server 2022 v2.0.0"
              />
            </div>
            <div>
              <label className="form-label">Tiêu chuẩn</label>
              <select className="select" value={uploadStd} onChange={(e) => setUploadStd(e.target.value)}>
                <option value="CIS">CIS Benchmark</option>
                <option value="TCVN">TCVN 11930</option>
                <option value="STIG">DISA STIG</option>
              </select>
            </div>
          </div>
          <div className="grid-2">
            <FileDropzone
              label="File .audit *"
              accept=".audit,.txt"
              multiple
              files={auditFiles}
              onChange={setAuditFiles}
              hint="Hỗ trợ chọn nhiều file .audit cùng lúc"
              progress={uploadProgress}
            />
            <FileDropzone
              label="File .pdf CIS Appendix (tùy chọn)"
              accept=".pdf"
              files={pdfFiles}
              onChange={setPdfFiles}
              hint="Tự động trích xuất Summary Table, Rationale & Impact"
            />
          </div>
          <div>
            <button className="btn btn-primary" disabled={uploading || auditFiles.length === 0}>
              <IconUpload />
              <span>{uploading ? 'Đang parse & sinh script...' : 'Bắt đầu nạp Template'}</span>
            </button>
          </div>
        </form>
      )}

      {mode === 'templates' ? (
        <div className="grid-2" style={{ gridTemplateColumns: '320px 1fr', alignItems: 'start' }}>
          <div className="card flex-col gap-2">
            <div className="flex items-center justify-between">
              <h3>Templates ({templates.length})</h3>
              {!isAdmin && (
                <span className="badge badge-neutral">
                  <IconLock /> Read-only
                </span>
              )}
            </div>
            {templates.map((t) => (
              <div
                key={t.id}
                onClick={() => {
                  setSelectedTemplateId(t.id);
                  setPage(1);
                  setCrossMapResult(null);
                }}
                style={{
                  padding: 12,
                  borderRadius: 9,
                  cursor: 'pointer',
                  border: '1px solid var(--border)',
                  background: selectedTemplateId === t.id ? 'var(--accent-soft)' : 'transparent',
                }}
              >
                <div className="flex items-center justify-between">
                  <strong style={{ fontSize: 14 }}>{t.name}</strong>
                  {isAdmin && (
                    <button
                      className="btn btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteTemplate(t.id);
                      }}
                    >
                      <IconTrash />
                    </button>
                  )}
                </div>
                <div className="text-muted mt-2">
                  {t.standard} · {t.os_type} · {t.testcase_count} mục
                  {t.pdf_file_name ? ` · PDF: ${t.pdf_file_name}` : ''}
                </div>
              </div>
            ))}
          </div>

          <div className="card flex-col gap-4">
            {detail ? (
              <>
                <div className="flex items-center justify-between gap-3" style={{ flexWrap: 'wrap' }}>
                  <div>
                    <h3>{detail.template.name}</h3>
                    <div className="text-muted">
                      {detail.categories.length} nhóm · {detail.pagination.total} testcase · Đã dịch{' '}
                      {detail.testcases.filter((x: any) => x.title_vi).length}
                    </div>
                  </div>
                  <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
                    <button className="btn btn-sm" onClick={triggerAiTranslateTemplate}>
                      <IconSparkles /> AI Việt hóa Template
                    </button>
                    <select
                      className="select"
                      style={{ width: 220 }}
                      value={crossTargetId}
                      onChange={(e) => setCrossTargetId(e.target.value ? Number(e.target.value) : '')}
                    >
                      <option value="">-- Map chéo sang CIS --</option>
                      {templates
                        .filter((t) => t.id !== detail.template.id)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                    </select>
                    <button className="btn btn-sm" onClick={() => runCrossMap(false)} disabled={!crossTargetId}>
                      Map chéo CIS
                    </button>
                    <button className="btn btn-sm" onClick={() => runCrossMap(true)} disabled={!crossTargetId}>
                      + AI Fallback
                    </button>
                  </div>
                </div>

                {isAdmin && (
                  <div className="card" style={{ background: 'var(--bg-hover)', padding: 14 }}>
                    <div className="flex items-center justify-between gap-3" style={{ flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 260 }}>
                        <FileDropzone
                          label="Bổ sung / Cập nhật file .pdf CIS cho Template này"
                          accept=".pdf"
                          files={attachPdfFiles}
                          onChange={setAttachPdfFiles}
                        />
                      </div>
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={attachPdfFiles.length === 0}
                        onClick={handleAttachPdf}
                      >
                        Nạp PDF bổ sung
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <IconSearch />
                  <input
                    className="input"
                    placeholder="Tìm STT, tiêu đề, policy_key, tech_key..."
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                  />
                </div>

                {crossMapResult && (
                  <div className="card" style={{ background: 'var(--bg-subtle)' }}>
                    <div className="flex items-center justify-between mb-3">
                      <strong>
                        Map chéo: {crossMapResult.matched_count}/{crossMapResult.total_source} khớp
                      </strong>
                      <button className="btn btn-sm" onClick={() => setCrossMapResult(null)}>
                        Đóng
                      </button>
                    </div>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>STT Nguồn</th>
                            <th>STT Đích</th>
                            <th>Lý do</th>
                            <th>Độ tin cậy</th>
                          </tr>
                        </thead>
                        <tbody>
                          {crossMapResult.mappings.map((m: any) => (
                            <tr key={m.source_id}>
                              <td>
                                <strong>{m.source_stt}</strong> — {m.source_title}
                              </td>
                              <td>{m.target_stt ? `${m.target_stt} — ${m.target_title}` : 'Chưa khớp'}</td>
                              <td>
                                <span className="badge badge-info">{m.match_reason}</span>
                              </td>
                              <td>{Math.round(m.confidence * 100)}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th style={{ width: 100 }}>STT</th>
                        <th>Tiêu đề &amp; Bản dịch</th>
                        <th style={{ width: 140 }}>Loại</th>
                        <th style={{ width: 110 }}>Chế độ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.testcases.map((tc: any) => (
                        <tr key={tc.id} onClick={() => openTestcase(tc)} style={{ cursor: 'pointer' }}>
                          <td>
                            <strong>{tc.stt}</strong>
                          </td>
                          <td>
                            <div>{tc.title}</div>
                            {tc.title_vi && <div className="text-muted">VI: {tc.title_vi}</div>}
                          </td>
                          <td>
                            <span className="badge badge-neutral">{tc.check_type}</span>
                          </td>
                          <td>
                            {tc.is_manual ? (
                              <span className="badge badge-warning">Manual</span>
                            ) : (
                              <span className="badge badge-success">Auto</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="text-muted">Chọn hoặc nạp một file .audit để xem chi tiết.</div>
            )}
          </div>
        </div>
      ) : (
        /* SPLIT-PANE DRAG-AND-DROP CUSTOM CHECKLIST BUILDER */
        <div className="flex-col gap-3">
          <div className="card flex items-center gap-3" style={{ flexWrap: 'wrap', padding: 14 }}>
            <strong style={{ fontSize: 14 }}>Custom Checklist đang dựng:</strong>
            <select
              className="select"
              style={{ width: 320 }}
              value={selectedCustomId || ''}
              onChange={(e) => setSelectedCustomId(Number(e.target.value))}
            >
              {customs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name} ({c.visibility})
                </option>
              ))}
            </select>
            {customDetail && (
              <button
                className="btn btn-primary btn-sm"
                onClick={() =>
                  downloadFile(
                    `/api/custom-checklists/${customDetail.checklist.id}/bundle`,
                    `${customDetail.checklist.code}_bundle.zip`
                  )
                }
              >
                <IconDownload /> Tải Master-Script Bundle (.zip)
              </button>
            )}
          </div>

          <div className="grid-2" style={{ alignItems: 'start' }}>
            {/* LEFT PANE: Source Testcases from .audit Templates */}
            <div className="card flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3>1. Nguồn Testcase (.audit)</h3>
                <button
                  className="btn btn-primary btn-sm"
                  disabled={!selectedCustomId || builderCheckedSourceIds.length === 0}
                  onClick={() => addSourceItemsToCustom(builderCheckedSourceIds)}
                >
                  + Thêm ({builderCheckedSourceIds.length}) mục sang phải
                </button>
              </div>

              <div className="grid-2">
                <select
                  className="select"
                  value={builderSourceTplId || ''}
                  onChange={(e) => {
                    setBuilderSourceTplId(Number(e.target.value));
                    setBuilderCatFilter('');
                  }}
                >
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.testcase_count})
                    </option>
                  ))}
                </select>
                <select
                  className="select"
                  value={builderCatFilter}
                  onChange={(e) => setBuilderCatFilter(e.target.value)}
                >
                  <option value="">-- Tất cả danh mục --</option>
                  {(builderSourceDetail?.categories || []).map((c: any) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.stt} — {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <input
                className="input"
                placeholder="Tìm nhanh trong nguồn .audit..."
                value={builderSearch}
                onChange={(e) => setBuilderSearch(e.target.value)}
              />

              <div className="text-muted">
                Mẹo: Kéo-thả bất kỳ dòng testcase nào sang khung bên phải, hoặc tick chọn nhiều dòng rồi bấm "+ Thêm".
              </div>

              <div className="table-wrap" style={{ maxHeight: 520, overflowY: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: 34 }}>
                        <input
                          type="checkbox"
                          onChange={(e) =>
                            setBuilderCheckedSourceIds(
                              e.target.checked ? filteredSourceTcs.map((x: any) => x.id) : []
                            )
                          }
                        />
                      </th>
                      <th style={{ width: 80 }}>STT</th>
                      <th>Tiêu đề nguồn</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSourceTcs.map((tc: any) => (
                      <tr
                        key={tc.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/x-va-source-ids', JSON.stringify([tc.id]));
                        }}
                        style={{ cursor: 'grab' }}
                      >
                        <td>
                          <input
                            type="checkbox"
                            checked={builderCheckedSourceIds.includes(tc.id)}
                            onChange={(e) =>
                              setBuilderCheckedSourceIds((prev) =>
                                e.target.checked ? [...prev, tc.id] : prev.filter((x) => x !== tc.id)
                              )
                            }
                          />
                        </td>
                        <td>
                          <strong>{tc.stt}</strong>
                        </td>
                        <td>{tc.title}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* RIGHT PANE: Custom Checklist Target Dropzone */}
            <div
              className="card flex-col gap-3"
              style={{
                border: dropActive ? '2px dashed var(--accent)' : undefined,
                background: dropActive ? 'var(--accent-soft)' : undefined,
              }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('application/x-va-source-ids')) {
                  e.preventDefault();
                  setDropActive(true);
                }
              }}
              onDragLeave={() => setDropActive(false)}
              onDrop={handleDropToCustom}
            >
              <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <h3>
                  2. Danh sách Custom ({customDetail?.testcases?.length || 0} mục)
                </h3>
                <div className="flex gap-2">
                  <button className="btn btn-sm" onClick={() => setManualOpen(true)} disabled={!customDetail}>
                    + Thêm thủ công
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={selectedMergeIds.length < 2}
                    onClick={handleMergeSelected}
                  >
                    Gộp ({selectedMergeIds.length})
                  </button>
                </div>
              </div>

              {customDetail ? (
                <div className="table-wrap" style={{ maxHeight: 560, overflowY: 'auto' }}>
                  <table>
                    <thead>
                      <tr>
                        <th style={{ width: 34 }}></th>
                        <th style={{ width: 58 }}>STT</th>
                        <th>Tiêu đề &amp; Nguồn</th>
                        <th style={{ width: 120 }}>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {customDetail.testcases.map((tc: any, idx: number) => (
                        <tr
                          key={tc.id}
                          draggable
                          onDragStart={() => setDragReorderIdx(idx)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => handleDropReorder(idx)}
                          style={{ cursor: 'grab' }}
                        >
                          <td>
                            <input
                              type="checkbox"
                              checked={selectedMergeIds.includes(tc.id)}
                              onChange={(e) =>
                                setSelectedMergeIds((prev) =>
                                  e.target.checked ? [...prev, tc.id] : prev.filter((x) => x !== tc.id)
                                )
                              }
                            />
                          </td>
                          <td>
                            <strong>{tc.stt}</strong>
                          </td>
                          <td>
                            <div>{tc.title}</div>
                            <div className="mt-2">
                              {(tc.mapped_template_stts || []).map((s: string) => (
                                <span key={s} className="badge badge-info" style={{ marginRight: 4 }}>
                                  {s}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td>
                            <div className="flex gap-2">
                              <button
                                className="btn btn-sm"
                                onClick={() => {
                                  setEditCustomTc(tc);
                                  setEditCustomForm({
                                    title: tc.title || '',
                                    description: tc.description || '',
                                    solution: tc.solution || '',
                                    is_manual: Boolean(tc.is_manual),
                                    script_content: '',
                                  });
                                }}
                              >
                                Sửa
                              </button>
                              <button
                                className="btn btn-sm"
                                onClick={() => handleDeleteCustomItem(tc.id)}
                                title="Xóa"
                              >
                                <IconTrash size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {customDetail.testcases.length === 0 && (
                        <tr>
                          <td colSpan={4} className="text-muted" style={{ textAlign: 'center', padding: 32 }}>
                            Kéo-thả testcase từ cột bên trái vào đây hoặc bấm "+ Thêm thủ công".
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-muted">Chọn hoặc tạo mới Custom Checklist để bắt đầu.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Drawers */}
      <SideDrawer open={createCustomOpen} title="Tạo Custom Checklist" onClose={() => setCreateCustomOpen(false)}>
        <form onSubmit={handleCreateCustom} className="flex-col gap-3">
          <div>
            <label className="form-label">Mã Checklist *</label>
            <input
              className="input"
              required
              value={customForm.code}
              onChange={(e) => setCustomForm({ ...customForm, code: e.target.value })}
              placeholder="VD: NCS-WIN-2022"
            />
          </div>
          <div>
            <label className="form-label">Tên Checklist *</label>
            <input
              className="input"
              required
              value={customForm.name}
              onChange={(e) => setCustomForm({ ...customForm, name: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Nhân bản từ Template (hoặc để trống để kéo-thả từng mục)</label>
            <select
              className="select"
              value={customForm.template_id}
              onChange={(e) => setCustomForm({ ...customForm, template_id: e.target.value })}
            >
              <option value="">-- Tạo rỗng để kéo-thả --</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.testcase_count} mục)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="form-label">Phạm vi</label>
            <select
              className="select"
              value={customForm.visibility}
              onChange={(e) => setCustomForm({ ...customForm, visibility: e.target.value })}
            >
              <option value="TEAM">TEAM (Dùng chung)</option>
              <option value="PRIVATE">PRIVATE (Cá nhân)</option>
            </select>
          </div>
          <button className="btn btn-primary mt-2">Tạo Checklist</button>
        </form>
      </SideDrawer>

      <SideDrawer
        open={Boolean(editCustomTc)}
        title={editCustomTc ? `Sửa Testcase #${editCustomTc.stt}` : ''}
        onClose={() => setEditCustomTc(null)}
      >
        <div className="flex-col gap-3">
          <div>
            <label className="form-label">Tiêu đề</label>
            <input
              className="input"
              value={editCustomForm.title}
              onChange={(e) => setEditCustomForm({ ...editCustomForm, title: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Mô tả</label>
            <textarea
              className="textarea"
              rows={3}
              value={editCustomForm.description}
              onChange={(e) => setEditCustomForm({ ...editCustomForm, description: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Khuyến nghị</label>
            <textarea
              className="textarea"
              rows={3}
              value={editCustomForm.solution}
              onChange={(e) => setEditCustomForm({ ...editCustomForm, solution: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Cập nhật Sub-Script tùy chỉnh (tùy chọn)</label>
            <textarea
              className="textarea"
              rows={5}
              placeholder="Dán mã nguồn PowerShell / Bash mới nếu muốn ghi đè..."
              value={editCustomForm.script_content}
              onChange={(e) => setEditCustomForm({ ...editCustomForm, script_content: e.target.value })}
            />
          </div>
          <button className="btn btn-primary" onClick={saveEditCustomItem}>
            <IconCheck /> Lưu thay đổi
          </button>
        </div>
      </SideDrawer>

      <SideDrawer open={manualOpen} title="Thêm Testcase Thủ Công" onClose={() => setManualOpen(false)}>
        <form onSubmit={saveManualItem} className="flex-col gap-3">
          <div>
            <label className="form-label">Tiêu đề *</label>
            <input
              className="input"
              required
              value={manualForm.title}
              onChange={(e) => setManualForm({ ...manualForm, title: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Mô tả</label>
            <textarea
              className="textarea"
              rows={3}
              value={manualForm.description}
              onChange={(e) => setManualForm({ ...manualForm, description: e.target.value })}
            />
          </div>
          <div>
            <label className="form-label">Khuyến nghị</label>
            <textarea
              className="textarea"
              rows={3}
              value={manualForm.solution}
              onChange={(e) => setManualForm({ ...manualForm, solution: e.target.value })}
            />
          </div>
          <button className="btn btn-primary">Thêm vào Custom Checklist</button>
        </form>
      </SideDrawer>

      <SideDrawer
        open={Boolean(activeTc)}
        title={activeTc ? `Testcase ${activeTc.stt}` : ''}
        onClose={() => setActiveTc(null)}
      >
        {activeTc && (
          <div className="flex-col gap-4">
            <div>
              <strong>{activeTc.title}</strong>
              <p className="page-desc">{activeTc.description}</p>
            </div>
            <div className="grid-2">
              <div>
                <span className="form-label">Expected</span>
                <div className="code-block">{activeTc.expected_value || '(none)'}</div>
              </div>
              <div>
                <span className="form-label">Policy / Tech Key</span>
                <div className="code-block">{activeTc.policy_key || activeTc.tech_key || '(none)'}</div>
              </div>
            </div>

            <div className="card flex-col gap-3">
              <h3>Bản dịch tiếng Việt (Song song)</h3>
              <input
                className="input"
                placeholder="Tiêu đề tiếng Việt"
                value={trForm.title_vi}
                onChange={(e) => setTrForm({ ...trForm, title_vi: e.target.value })}
              />
              <textarea
                className="textarea"
                rows={2}
                placeholder="Mô tả tiếng Việt"
                value={trForm.description_vi}
                onChange={(e) => setTrForm({ ...trForm, description_vi: e.target.value })}
              />
              <textarea
                className="textarea"
                rows={2}
                placeholder="Khuyến nghị khắc phục tiếng Việt"
                value={trForm.solution_vi}
                onChange={(e) => setTrForm({ ...trForm, solution_vi: e.target.value })}
              />
              <button className="btn btn-primary btn-sm" onClick={saveTranslation}>
                <IconCheck /> Lưu bản dịch
              </button>
            </div>

            <div>
              <div className="flex items-center gap-2 mb-2">
                <IconCode />
                <strong>Module Sub-Script ({activeTc.script_path})</strong>
              </div>
              <pre className="code-block">{tcScript}</pre>
            </div>
          </div>
        )}
      </SideDrawer>
    </div>
  );
};
