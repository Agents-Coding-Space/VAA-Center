import React, { useEffect, useMemo, useState } from 'react';
import { apiRequest, downloadFile } from '../services/api';
import { useAuth } from '../store/AuthContext';
import { useToast } from '../components/ToastContext';
import { useDebounce } from '../hooks/useDebounce';
import { SideDrawer } from '../components/SideDrawer';
import { FileDropzone } from '../components/FileDropzone';
import { InfoTip, Tooltip } from '../components/Tooltip';
import { TestcaseEditorDrawer, TestcaseDraft } from '../components/TestcaseEditorDrawer';
import { ScriptStudioTab } from '../components/ScriptStudioTab';
import {
  IconUpload,
  IconSearch,
  IconLock,
  IconTrash,
  IconCheck,
  IconPlus,
  IconDownload,
  IconSparkles,
  IconChevronRight,
  IconChevronDown,
  IconGripVertical,
  IconEdit,
  IconTerminal,
} from '../components/SvgIcons';

export const LibraryPage: React.FC = () => {
  const { user } = useAuth();
  const { notify } = useToast();
  const isAdmin = user?.role === 'ADMIN';
  const [mode, setMode] = useState<'templates' | 'custom' | 'studio'>('templates');
  const [studioInitialSource, setStudioInitialSource] = useState<{ type: 'TEMPLATE' | 'CUSTOM'; id: number } | null>(null);

  // Templates state
  const [templates, setTemplates] = useState<any[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 250);
  const [expandedTplCats, setExpandedTplCats] = useState<Record<number, boolean>>({});

  // Upload Dropzone state (Templates)
  const [showUploadPanel, setShowUploadPanel] = useState(false);
  const [uploadName, setUploadName] = useState('');
  const [uploadStd, setUploadStd] = useState('CIS');
  const [auditFiles, setAuditFiles] = useState<File[]>([]);
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [attachPdfFiles, setAttachPdfFiles] = useState<File[]>([]);

  // Template Testcase Editor Drawer
  const [activeTplTc, setActiveTplTc] = useState<any>(null);
  const [tcScript, setTcScript] = useState('');

  // Cross-map state
  const [crossTargetId, setCrossTargetId] = useState<number | ''>('');
  const [crossMapResult, setCrossMapResult] = useState<any>(null);

  // Custom Checklists & 2-Level Split-Pane Builder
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
  const debouncedBuilderSearch = useDebounce(builderSearch, 200);
  const [expandedSrcCats, setExpandedSrcCats] = useState<Record<number, boolean>>({});
  const [builderCheckedSourceIds, setBuilderCheckedSourceIds] = useState<number[]>([]);
  const [dropActive, setDropActive] = useState(false);
  const [dropOverCatId, setDropOverCatId] = useState<number | null>(null);

  // Builder right-pane tree state
  const [expandedCustomCats, setExpandedCustomCats] = useState<Record<number, boolean>>({});
  const [newCatName, setNewCatName] = useState('');
  const [renamingCatId, setRenamingCatId] = useState<number | null>(null);
  const [renamingCatValue, setRenamingCatValue] = useState('');
  const [selectedMergeIds, setSelectedMergeIds] = useState<number[]>([]);
  const [dragReorderIdx, setDragReorderIdx] = useState<number | null>(null);
  const [customEditorState, setCustomEditorState] = useState<{
    open: boolean;
    isCreate: boolean;
    tc: any | null;
  }>({ open: false, isCreate: false, tc: null });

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

  const refreshTemplateDetail = async (tplId: number, q = debouncedSearch) => {
    const res: any = await apiRequest(
      `/api/templates/${tplId}?search=${encodeURIComponent(q)}&page=1&limit=1000`
    );
    setDetail(res);
    const cats = res.categories || [];
    setExpandedTplCats((prev) => {
      const next = { ...prev };
      if (Object.keys(next).length === 0 && cats[0]) next[cats[0].id] = true;
      if (q.trim()) cats.forEach((c: any) => (next[c.id] = true));
      return next;
    });
  };

  useEffect(() => {
    if (!selectedTemplateId) return;
    refreshTemplateDetail(selectedTemplateId, debouncedSearch).catch((e) => notify(e.message, 'error'));
  }, [selectedTemplateId, debouncedSearch]);

  useEffect(() => {
    if (!builderSourceTplId) return;
    apiRequest(
      `/api/templates/${builderSourceTplId}?search=${encodeURIComponent(debouncedBuilderSearch)}&page=1&limit=1000`
    )
      .then((res: any) => {
        setBuilderSourceDetail(res);
        const cats = res.categories || [];
        setExpandedSrcCats((prev) => {
          const next = { ...prev };
          if (Object.keys(next).length === 0 && cats[0]) next[cats[0].id] = true;
          if (debouncedBuilderSearch.trim()) cats.forEach((c: any) => (next[c.id] = true));
          return next;
        });
      })
      .catch(() => {});
  }, [builderSourceTplId, debouncedBuilderSearch]);

  const applyCustomDetail = (res: any) => {
    setCustomDetail(res);
    setSelectedMergeIds([]);
    const cats = res.categories || [];
    setExpandedCustomCats((prev) => {
      const next = { ...prev };
      cats.forEach((c: any) => {
        if (next[c.id] === undefined) next[c.id] = true;
      });
      return next;
    });
  };

  useEffect(() => {
    if (!selectedCustomId) return;
    apiRequest(`/api/custom-checklists/${selectedCustomId}`)
      .then(applyCustomDetail)
      .catch((e) => notify(e.message, 'error'));
  }, [selectedCustomId]);

  const tplTree = useMemo(() => {
    if (!detail) return [];
    const byCat = new Map<number, any[]>();
    for (const tc of detail.testcases || []) {
      if (!byCat.has(tc.category_id)) byCat.set(tc.category_id, []);
      byCat.get(tc.category_id)!.push(tc);
    }
    return (detail.categories || [])
      .map((cat: any) => ({ ...cat, items: byCat.get(cat.id) || [] }))
      .filter((cat: any) => !debouncedSearch.trim() || cat.items.length > 0);
  }, [detail, debouncedSearch]);

  const builderSourceTree = useMemo(() => {
    if (!builderSourceDetail) return [];
    const byCat = new Map<number, any[]>();
    for (const tc of builderSourceDetail.testcases || []) {
      if (!byCat.has(tc.category_id)) byCat.set(tc.category_id, []);
      byCat.get(tc.category_id)!.push(tc);
    }
    return (builderSourceDetail.categories || [])
      .map((cat: any) => ({ ...cat, items: byCat.get(cat.id) || [] }))
      .filter((cat: any) => !debouncedBuilderSearch.trim() || cat.items.length > 0);
  }, [builderSourceDetail, debouncedBuilderSearch]);

  const customTree = useMemo(() => {
    if (!customDetail) return [];
    const byCat = new Map<number, any[]>();
    for (const tc of customDetail.testcases || []) {
      if (!byCat.has(tc.custom_category_id)) byCat.set(tc.custom_category_id, []);
      byCat.get(tc.custom_category_id)!.push(tc);
    }
    return (customDetail.categories || []).map((cat: any) => ({
      ...cat,
      items: byCat.get(cat.id) || [],
    }));
  }, [customDetail]);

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
      notify(`Đã nạp ${auditFiles.length} file .audit thành công.`, 'success');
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
      const res: any = await apiRequest(`/api/templates/${selectedTemplateId}/pdf`, {
        method: 'PATCH',
        body: fd,
      });
      setAttachPdfFiles([]);
      notify(`Đã bổ sung PDF (${res.enriched_count} mục được làm giàu).`, 'success');
      await refreshTemplateDetail(selectedTemplateId);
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

  const openTplTestcase = async (tc: any) => {
    setActiveTplTc(tc);
    try {
      const sc = await apiRequest<{ content: string }>(`/api/templates/testcases/${tc.id}/script`);
      setTcScript(sc.content || '');
    } catch {
      setTcScript('');
    }
  };

  const handleSaveTplTestcase = async (draft: TestcaseDraft) => {
    if (!activeTplTc || !selectedTemplateId) return;
    try {
      if (isAdmin) {
        await apiRequest(`/api/templates/${selectedTemplateId}/testcases/${activeTplTc.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...draft,
            category_id: draft.category_id ? Number(draft.category_id) : undefined,
          }),
        });
      } else {
        await apiRequest(`/api/templates/testcases/${activeTplTc.id}/translation`, {
          method: 'PATCH',
          body: JSON.stringify({
            title_vi: draft.title_vi,
            description_vi: draft.description_vi,
            impact_vi: draft.impact_vi,
            solution_vi: draft.solution_vi,
          }),
        });
      }
      setActiveTplTc(null);
      await refreshTemplateDetail(selectedTemplateId);
      notify(`Đã cập nhật testcase ${draft.stt}.`, 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDeleteTplTestcase = async (tc: any) => {
    if (!selectedTemplateId || !confirm(`Xóa testcase ${tc.stt}?`)) return;
    try {
      await apiRequest(`/api/templates/${selectedTemplateId}/testcases/${tc.id}`, {
        method: 'DELETE',
      });
      await refreshTemplateDetail(selectedTemplateId);
      notify(`Đã xóa testcase ${tc.stt}.`, 'success');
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

  // Custom Checklist Builder Handlers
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

  const addSourcePayloadToCustom = async (payload: {
    template_testcase_ids?: number[];
    template_category_id?: number;
    custom_category_id?: number | null;
  }) => {
    if (!selectedCustomId) return;
    try {
      const res = await apiRequest(`/api/custom-checklists/${selectedCustomId}/items`, {
        method: 'POST',
        body: JSON.stringify({ ...payload, hierarchical: true }),
      });
      applyCustomDetail(res);
      setBuilderCheckedSourceIds([]);
      notify('Đã thêm vào Custom Checklist & đánh số cây 2 cấp.', 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDropToCustom = async (e: React.DragEvent, targetCustomCatId: number | null = null) => {
    e.preventDefault();
    e.stopPropagation();
    setDropActive(false);
    setDropOverCatId(null);

    const rawCat = e.dataTransfer.getData('application/x-va-source-cat');
    if (rawCat) {
      const catId = Number(rawCat);
      if (catId) {
        await addSourcePayloadToCustom({
          template_category_id: catId,
          custom_category_id: targetCustomCatId,
        });
      }
      return;
    }

    const rawIds = e.dataTransfer.getData('application/x-va-source-ids');
    if (rawIds) {
      try {
        const ids = JSON.parse(rawIds);
        if (Array.isArray(ids) && ids.length > 0) {
          await addSourcePayloadToCustom({
            template_testcase_ids: ids,
            custom_category_id: targetCustomCatId,
          });
        }
      } catch {
        // ignore invalid drag payload
      }
    }
  };

  const handleCreateCustomCat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customDetail || !newCatName.trim()) return;
    try {
      const res = await apiRequest(`/api/custom-checklists/${customDetail.checklist.id}/categories`, {
        method: 'POST',
        body: JSON.stringify({ name: newCatName.trim() }),
      });
      setNewCatName('');
      applyCustomDetail(res);
      notify('Đã thêm Category mới.', 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleRenameCustomCat = async (catId: number) => {
    if (!customDetail || !renamingCatValue.trim()) return;
    try {
      const res = await apiRequest(
        `/api/custom-checklists/${customDetail.checklist.id}/categories/${catId}`,
        { method: 'PATCH', body: JSON.stringify({ name: renamingCatValue.trim() }) }
      );
      setRenamingCatId(null);
      applyCustomDetail(res);
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDeleteCustomCat = async (catId: number) => {
    if (!customDetail || !confirm('Xóa Category này và toàn bộ testcase con?')) return;
    try {
      const res = await apiRequest(
        `/api/custom-checklists/${customDetail.checklist.id}/categories/${catId}`,
        { method: 'DELETE' }
      );
      applyCustomDetail(res);
      notify('Đã xóa Category và đánh số lại STT.', 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const handleDropReorder = async (dropTcId: number) => {
    if (dragReorderIdx === null || !customDetail) return;
    const list = [...customDetail.testcases];
    const fromIdx = list.findIndex((t) => t.id === dragReorderIdx);
    const toIdx = list.findIndex((t) => t.id === dropTcId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    setDragReorderIdx(null);
    const res = await apiRequest(`/api/custom-checklists/${customDetail.checklist.id}/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ ordered_ids: list.map((t) => t.id) }),
    });
    applyCustomDetail(res);
  };

  const handleMergeSelected = async () => {
    if (!customDetail || selectedMergeIds.length < 2) return;
    const res = await apiRequest(`/api/custom-checklists/${customDetail.checklist.id}/merge`, {
      method: 'POST',
      body: JSON.stringify({ testcase_ids: selectedMergeIds }),
    });
    applyCustomDetail(res);
    notify('Đã gộp testcase & sinh sub-script gộp.', 'success');
  };

  const handleDeleteCustomItem = async (tcId: number) => {
    if (!customDetail) return;
    const res = await apiRequest(`/api/custom-checklists/${customDetail.checklist.id}/items/${tcId}`, {
      method: 'DELETE',
    });
    applyCustomDetail(res);
    notify('Đã xóa testcase và đánh số lại.', 'success');
  };

  const handleSaveCustomItem = async (draft: TestcaseDraft) => {
    if (!customDetail) return;
    try {
      let res;
      if (customEditorState.isCreate) {
        res = await apiRequest(`/api/custom-checklists/${customDetail.checklist.id}/items`, {
          method: 'POST',
          body: JSON.stringify({
            custom_category_id: draft.custom_category_id ? Number(draft.custom_category_id) : null,
            hierarchical: true,
            manual_item: {
              ...draft,
              custom_category_id: draft.custom_category_id ? Number(draft.custom_category_id) : undefined,
            },
          }),
        });
      } else if (customEditorState.tc) {
        res = await apiRequest(
          `/api/custom-checklists/${customDetail.checklist.id}/items/${customEditorState.tc.id}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              ...draft,
              custom_category_id: draft.custom_category_id ? Number(draft.custom_category_id) : undefined,
              script_content: draft.script_content || undefined,
            }),
          }
        );
      }
      applyCustomDetail(res);
      setCustomEditorState({ open: false, isCreate: false, tc: null });
      notify('Đã lưu testcase trong Custom Checklist.', 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    }
  };

  const toggleAllCats = (
    cats: any[],
    setter: React.Dispatch<React.SetStateAction<Record<number, boolean>>>,
    open: boolean
  ) => {
    const map: Record<number, boolean> = {};
    cats.forEach((c) => (map[c.id] = open));
    setter(map);
  };

  return (
    <div className="flex-col gap-4">
      <div className="toolbar justify-between">
        <div className="flex items-center gap-2">
          <h2>Kho Checklist &amp; Script</h2>
          <InfoTip text="Template .audit 2 cấp, Custom Builder kéo-thả và Trình tạo Script tùy biến." />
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
            Custom ({customs.length})
          </button>
          <button
            className={`btn ${mode === 'studio' ? 'btn-primary' : ''}`}
            onClick={() => setMode('studio')}
          >
            <IconTerminal size={15} /> Trình tạo Script
          </button>
          {mode === 'templates' && isAdmin && (
            <Tooltip content="Tải lên file .audit và CIS Benchmark .pdf">
              <button className="btn btn-primary" onClick={() => setShowUploadPanel(!showUploadPanel)}>
                <IconUpload size={15} />
                <span>Nạp .audit</span>
              </button>
            </Tooltip>
          )}
          {mode === 'custom' && (
            <Tooltip content="Tạo mới Custom Checklist">
              <button className="btn btn-primary" onClick={() => setCreateCustomOpen(true)}>
                <IconPlus size={15} />
                <span>Tạo Custom</span>
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Upload Dropzone Panel */}
      {mode === 'templates' && isAdmin && showUploadPanel && (
        <form onSubmit={handleUploadTemplates} className="card flex-col gap-4">
          <div className="flex items-center justify-between">
            <h3>Tải lên .audit &amp; CIS Benchmark .pdf</h3>
            <button type="button" className="btn btn-sm" onClick={() => setShowUploadPanel(false)}>
              Thu gọn
            </button>
          </div>
          <div className="grid-2">
            <div>
              <label className="form-label">Tên Template (tùy chọn)</label>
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
              progress={uploadProgress}
            />
            <FileDropzone
              label="File .pdf CIS Appendix (tùy chọn)"
              accept=".pdf"
              files={pdfFiles}
              onChange={setPdfFiles}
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

      {mode === 'studio' ? (
        <ScriptStudioTab
          templates={templates}
          customs={customs}
          initialSource={studioInitialSource}
        />
      ) : mode === 'templates' ? (
        <div className="grid-2" style={{ gridTemplateColumns: '290px 1fr', alignItems: 'start' }}>
          <div className="card flex-col gap-2">
            <div className="flex items-center justify-between mb-2">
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
                  setCrossMapResult(null);
                }}
                style={{
                  padding: 10,
                  borderRadius: 6,
                  cursor: 'pointer',
                  border: '1px solid var(--border)',
                  background: selectedTemplateId === t.id ? 'var(--accent-soft)' : 'transparent',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <strong style={{ fontSize: 13.5 }}>{t.name}</strong>
                  {isAdmin && (
                    <button
                      className="btn btn-sm btn-icon btn-ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteTemplate(t.id);
                      }}
                      title="Xóa Template"
                    >
                      <IconTrash size={14} />
                    </button>
                  )}
                </div>
                <div className="text-muted mt-2">
                  {t.standard} · {t.os_type} · {t.testcase_count} mục
                </div>
              </div>
            ))}
          </div>

          <div className="card flex-col gap-3">
            {detail ? (
              <>
                <div className="flex items-center justify-between gap-3" style={{ flexWrap: 'wrap' }}>
                  <div>
                    <h3>{detail.template.name}</h3>
                    <div className="text-muted">
                      {detail.categories.length} nhóm · {detail.testcases.length} testcase · Đã dịch{' '}
                      {detail.testcases.filter((x: any) => x.title_vi).length}
                    </div>
                  </div>
                  <div className="toolbar">
                    <Tooltip content="Mở Trình tạo Script với Template này">
                      <button
                        className="btn btn-sm"
                        onClick={() => {
                          setStudioInitialSource({ type: 'TEMPLATE', id: detail.template.id });
                          setMode('studio');
                        }}
                      >
                        <IconTerminal size={14} /> Tạo Script
                      </button>
                    </Tooltip>
                    <Tooltip content="Dùng AI dịch các tiêu chí Template sang tiếng Việt">
                      <button className="btn btn-sm" onClick={triggerAiTranslateTemplate}>
                        <IconSparkles size={14} /> AI Việt hóa
                      </button>
                    </Tooltip>
                    <select
                      className="select select-sm"
                      style={{ width: 175 }}
                      value={crossTargetId}
                      onChange={(e) => setCrossTargetId(e.target.value ? Number(e.target.value) : '')}
                    >
                      <option value="">-- Map chéo CIS --</option>
                      {templates
                        .filter((t) => t.id !== detail.template.id)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                    </select>
                    <button className="btn btn-sm" onClick={() => runCrossMap(false)} disabled={!crossTargetId}>
                      Map chéo
                    </button>
                    <button className="btn btn-sm" onClick={() => runCrossMap(true)} disabled={!crossTargetId}>
                      AI Map
                    </button>
                  </div>
                </div>

                {isAdmin && (
                  <div className="flex items-center justify-between gap-3" style={{ flexWrap: 'wrap' }}>
                    <div style={{ flex: 1, minWidth: 260 }}>
                      <FileDropzone
                        label="Bổ sung .pdf CIS cho Template"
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
                )}

                <div className="flex items-center justify-between gap-2" style={{ flexWrap: 'wrap' }}>
                  <div className="flex items-center gap-2" style={{ flex: 1, minWidth: 240 }}>
                    <IconSearch />
                    <input
                      className="input"
                      placeholder="Tìm STT, tiêu đề, policy_key, tech_key..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                  <div className="flex gap-2">
                      <button
                        className="btn btn-sm"
                        onClick={() => toggleAllCats(detail.categories || [], setExpandedTplCats, true)}
                      >
                        Mở hết
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => toggleAllCats(detail.categories || [], setExpandedTplCats, false)}
                      >
                        Thu gọn
                      </button>
                  </div>
                </div>

                {crossMapResult && (
                  <div className="card" style={{ background: 'var(--surface-2)' }}>
                    <div className="flex items-center justify-between mb-2">
                      <strong>
                        Map chéo: {crossMapResult.matched_count}/{crossMapResult.total_source} khớp
                      </strong>
                      <button className="btn btn-sm" onClick={() => setCrossMapResult(null)}>
                        Đóng
                      </button>
                    </div>
                    <div className="table-wrap" style={{ maxHeight: 260 }}>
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
                                <span className="mono">{m.source_stt}</span> — {m.source_title}
                              </td>
                              <td>
                                {m.target_stt ? (
                                  <>
                                    <span className="mono">{m.target_stt}</span> — {m.target_title}
                                  </>
                                ) : (
                                  'Chưa khớp'
                                )}
                              </td>
                              <td>
                                <span className="badge badge-info">{m.match_reason}</span>
                              </td>
                              <td className="mono">{Math.round(m.confidence * 100)}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* 2-Level Collapsible Template Tree */}
                <div className="tree-list">
                  {tplTree.map((cat: any) => {
                    const isOpen = Boolean(expandedTplCats[cat.id]);
                    return (
                      <div key={cat.id}>
                        <div
                          className="tree-cat-row"
                          onClick={() =>
                            setExpandedTplCats((p) => ({ ...p, [cat.id]: !p[cat.id] }))
                          }
                        >
                          <div className="flex items-center gap-2">
                            {isOpen ? <IconChevronDown /> : <IconChevronRight />}
                            <span className="mono" style={{ fontWeight: 600 }}>
                              {cat.stt}
                            </span>
                            <strong style={{ fontSize: 13.5 }}>{cat.name}</strong>
                          </div>
                          <span className="badge badge-neutral">{cat.items.length} mục</span>
                        </div>

                        {isOpen &&
                          cat.items.map((tc: any) => (
                            <div key={tc.id} className="tree-tc-row">
                              <span className="mono" style={{ fontWeight: 600, minWidth: 82 }}>
                                {tc.stt}
                              </span>
                              <div
                                style={{ minWidth: 0, cursor: 'pointer' }}
                                onClick={() => openTplTestcase(tc)}
                              >
                                <div className="flex items-center gap-2">
                                  <span style={{ fontWeight: 500 }}>{tc.title}</span>
                                  {(tc.description || tc.solution) && (
                                    <Tooltip
                                      content={(tc.description_vi || tc.description || tc.solution).slice(0, 180)}
                                    >
                                      <span className="text-muted mono" style={{ fontSize: 11 }}>
                                        [?]
                                      </span>
                                    </Tooltip>
                                  )}
                                </div>
                                {tc.title_vi && (
                                  <div className="text-muted">VI: {tc.title_vi}</div>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="badge badge-neutral mono">{tc.check_type || 'CMD'}</span>
                                {tc.is_manual ? (
                                  <span className="badge badge-warning">Manual</span>
                                ) : (
                                  <span className="badge badge-success">Auto</span>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => openTplTestcase(tc)}
                                >
                                  <IconEdit size={13} /> Sửa
                                </button>
                                {isAdmin && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-icon"
                                    onClick={() => handleDeleteTplTestcase(tc)}
                                    title="Xóa testcase"
                                  >
                                    <IconTrash size={14} />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                      </div>
                    );
                  })}
                  {tplTree.length === 0 && (
                    <div className="text-muted" style={{ padding: 28, textAlign: 'center' }}>
                      Không tìm thấy testcase phù hợp.
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="text-muted">Chọn hoặc nạp một file .audit để xem chi tiết.</div>
            )}
          </div>
        </div>
      ) : (
        /* 2-LEVEL SPLIT-PANE DRAG-AND-DROP CUSTOM CHECKLIST BUILDER */
        <div className="flex-col gap-3">
          <div className="card flex items-center justify-between gap-3" style={{ flexWrap: 'wrap', padding: 12 }}>
            <div className="flex items-center gap-3" style={{ flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 13.5 }}>Custom Checklist:</strong>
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
            </div>
            {customDetail && (
              <div className="flex gap-2">
                <Tooltip content="Mở Trình tạo Script với Custom Checklist này">
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      setStudioInitialSource({ type: 'CUSTOM', id: customDetail.checklist.id });
                      setMode('studio');
                    }}
                  >
                    <IconTerminal size={14} /> Tạo Script
                  </button>
                </Tooltip>
                <Tooltip content="Tải Master-Script Bundle (.zip)">
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() =>
                      downloadFile(
                        `/api/custom-checklists/${customDetail.checklist.id}/bundle`,
                        `${customDetail.checklist.code}_bundle.zip`
                      )
                    }
                  >
                    <IconDownload size={14} /> Xuất Bundle
                  </button>
                </Tooltip>
              </div>
            )}
          </div>

          <div className="split-pane">
            {/* LEFT PANE: 2-Level Source Template Tree */}
            <div className="card flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3>1. Nguồn .audit (2 cấp)</h3>
                  <InfoTip text="Kéo-thả cả Category hoặc từng Testcase sang phải, hoặc bấm + để thêm nhanh." />
                </div>
                <div className="flex gap-2">
                  <button
                    className="btn btn-sm"
                    onClick={() => toggleAllCats(builderSourceDetail?.categories || [], setExpandedSrcCats, true)}
                  >
                    Mở hết
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => toggleAllCats(builderSourceDetail?.categories || [], setExpandedSrcCats, false)}
                  >
                    Gọn
                  </button>
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={!selectedCustomId || builderCheckedSourceIds.length === 0}
                    onClick={() => addSourcePayloadToCustom({ template_testcase_ids: builderCheckedSourceIds })}
                  >
                    + Thêm ({builderCheckedSourceIds.length})
                  </button>
                </div>
              </div>

              <div className="grid-2">
                <select
                  className="select"
                  value={builderSourceTplId || ''}
                  onChange={(e) => setBuilderSourceTplId(Number(e.target.value))}
                >
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.testcase_count})
                    </option>
                  ))}
                </select>
                <input
                  className="input"
                  placeholder="Tìm nhanh nguồn .audit..."
                  value={builderSearch}
                  onChange={(e) => setBuilderSearch(e.target.value)}
                />
              </div>

              <div className="tree-list" style={{ maxHeight: 580, overflowY: 'auto' }}>
                {builderSourceTree.map((cat: any) => {
                  const isOpen = Boolean(expandedSrcCats[cat.id]);
                  return (
                    <div key={cat.id}>
                      <div
                        className="tree-cat-row"
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/x-va-source-cat', String(cat.id));
                        }}
                        onClick={() => setExpandedSrcCats((p) => ({ ...p, [cat.id]: !p[cat.id] }))}
                      >
                        <div className="flex items-center gap-2" style={{ minWidth: 0 }}>
                          <IconGripVertical size={14} />
                          {isOpen ? <IconChevronDown /> : <IconChevronRight />}
                          <span className="mono" style={{ fontWeight: 600 }}>{cat.stt}</span>
                          <strong style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {cat.name}
                          </strong>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="badge badge-neutral">{cat.items.length}</span>
                          <Tooltip content="Thêm toàn bộ Category này sang phải">
                            <button
                              type="button"
                              className="btn btn-sm btn-icon"
                              onClick={(e) => {
                                e.stopPropagation();
                                addSourcePayloadToCustom({ template_category_id: cat.id });
                              }}
                            >
                              <IconPlus size={13} />
                            </button>
                          </Tooltip>
                        </div>
                      </div>

                      {isOpen &&
                        cat.items.map((tc: any) => (
                          <div
                            key={tc.id}
                            className="tree-tc-row"
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData('application/x-va-source-ids', JSON.stringify([tc.id]));
                            }}
                            style={{ cursor: 'grab' }}
                          >
                            <div className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={builderCheckedSourceIds.includes(tc.id)}
                                onChange={(e) =>
                                  setBuilderCheckedSourceIds((prev) =>
                                    e.target.checked ? [...prev, tc.id] : prev.filter((x) => x !== tc.id)
                                  )
                                }
                              />
                              <span className="mono" style={{ fontWeight: 600 }}>{tc.stt}</span>
                            </div>
                            <Tooltip content={(tc.description_vi || tc.description || tc.title).slice(0, 180)}>
                              <span style={{ fontSize: 13 }}>{tc.title_vi || tc.title}</span>
                            </Tooltip>
                            <button
                              type="button"
                              className="btn btn-sm btn-icon btn-ghost"
                              onClick={() => addSourcePayloadToCustom({ template_testcase_ids: [tc.id] })}
                              title="Thêm sang phải"
                            >
                              <IconPlus size={13} />
                            </button>
                          </div>
                        ))}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* RIGHT PANE: Custom Checklist 2-Level Tree Dropzone */}
            <div
              className={`card flex-col gap-3 ${dropActive ? 'drop-target-active' : ''}`}
              onDragOver={(e) => {
                if (
                  e.dataTransfer.types.includes('application/x-va-source-ids') ||
                  e.dataTransfer.types.includes('application/x-va-source-cat')
                ) {
                  e.preventDefault();
                  setDropActive(true);
                }
              }}
              onDragLeave={() => setDropActive(false)}
              onDrop={(e) => handleDropToCustom(e, null)}
            >
              <div className="flex items-center justify-between gap-2" style={{ flexWrap: 'wrap' }}>
                <h3>
                  2. Custom Tree ({customDetail?.categories?.length || 0} nhóm ·{' '}
                  {customDetail?.testcases?.length || 0} mục)
                </h3>
                <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
                  <button
                    className="btn btn-sm"
                    disabled={!customDetail}
                    onClick={() => setCustomEditorState({ open: true, isCreate: true, tc: {} })}
                  >
                    <IconPlus size={13} /> Thêm mục
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={selectedMergeIds.length < 2}
                    onClick={handleMergeSelected}
                  >
                    Gộp ({selectedMergeIds.length})
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => toggleAllCats(customDetail?.categories || [], setExpandedCustomCats, true)}
                  >
                    Mở hết
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => toggleAllCats(customDetail?.categories || [], setExpandedCustomCats, false)}
                  >
                    Thu gọn
                  </button>
                </div>
              </div>

              {customDetail && (
                <form onSubmit={handleCreateCustomCat} className="flex items-center gap-2">
                  <input
                    className="input input-sm"
                    placeholder="Tên Category mới (VD: 1. Quản lý tài khoản)..."
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                  />
                  <button className="btn btn-sm" disabled={!newCatName.trim()}>
                    <IconPlus size={13} /> Thêm Category
                  </button>
                </form>
              )}

              {customDetail ? (
                <div className="tree-list" style={{ maxHeight: 540, overflowY: 'auto' }}>
                  {customTree.map((cat: any) => {
                    const isOpen = Boolean(expandedCustomCats[cat.id]);
                    return (
                      <div key={cat.id}>
                        <div
                          className={`tree-cat-row ${dropOverCatId === cat.id ? 'drag-over' : ''}`}
                          onDragOver={(e) => {
                            if (
                              e.dataTransfer.types.includes('application/x-va-source-ids') ||
                              e.dataTransfer.types.includes('application/x-va-source-cat')
                            ) {
                              e.preventDefault();
                              e.stopPropagation();
                              setDropOverCatId(cat.id);
                            }
                          }}
                          onDragLeave={() => setDropOverCatId(null)}
                          onDrop={(e) => handleDropToCustom(e, cat.id)}
                          onClick={() => setExpandedCustomCats((p) => ({ ...p, [cat.id]: !p[cat.id] }))}
                        >
                          <div className="flex items-center gap-2" style={{ flex: 1, minWidth: 0 }}>
                            {isOpen ? <IconChevronDown /> : <IconChevronRight />}
                            <span className="mono" style={{ fontWeight: 600 }}>{cat.stt}</span>
                            {renamingCatId === cat.id ? (
                              <input
                                className="input input-sm"
                                style={{ maxWidth: 260 }}
                                value={renamingCatValue}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => setRenamingCatValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleRenameCustomCat(cat.id);
                                  }
                                }}
                                onBlur={() => handleRenameCustomCat(cat.id)}
                                autoFocus
                              />
                            ) : (
                              <strong style={{ fontSize: 13.5 }}>{cat.name}</strong>
                            )}
                          </div>
                          <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                            <span className="badge badge-neutral">{cat.items.length} mục</span>
                            <button
                              type="button"
                              className="btn btn-sm btn-icon btn-ghost"
                              onClick={() => {
                                setRenamingCatId(cat.id);
                                setRenamingCatValue(cat.name);
                              }}
                              title="Đổi tên Category"
                            >
                              <IconEdit size={13} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-icon btn-ghost"
                              onClick={() => handleDeleteCustomCat(cat.id)}
                              title="Xóa Category"
                            >
                              <IconTrash size={13} />
                            </button>
                          </div>
                        </div>

                        {isOpen &&
                          cat.items.map((tc: any) => (
                            <div
                              key={tc.id}
                              className="tree-tc-row"
                              draggable
                              onDragStart={() => setDragReorderIdx(tc.id)}
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={() => handleDropReorder(tc.id)}
                              style={{ cursor: 'grab' }}
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={selectedMergeIds.includes(tc.id)}
                                  onChange={(e) =>
                                    setSelectedMergeIds((prev) =>
                                      e.target.checked ? [...prev, tc.id] : prev.filter((x) => x !== tc.id)
                                    )
                                  }
                                />
                                <span className="mono" style={{ fontWeight: 600, minWidth: 42 }}>
                                  {tc.stt}
                                </span>
                              </div>
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 500 }}>{tc.title_vi || tc.title}</div>
                                <div className="flex items-center gap-2 mt-2" style={{ flexWrap: 'wrap' }}>
                                  {tc.cis_mapping_id && (
                                    <span className="badge badge-info mono">CIS {tc.cis_mapping_id}</span>
                                  )}
                                  {(tc.mapped_template_stts || []).map((s: string) => (
                                    <span key={s} className="badge badge-neutral mono">
                                      {s}
                                    </span>
                                  ))}
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => setCustomEditorState({ open: true, isCreate: false, tc })}
                                >
                                  <IconEdit size={13} /> Sửa
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-icon"
                                  onClick={() => handleDeleteCustomItem(tc.id)}
                                  title="Xóa testcase"
                                >
                                  <IconTrash size={13} />
                                </button>
                              </div>
                            </div>
                          ))}
                      </div>
                    );
                  })}
                  {(customDetail.testcases || []).length === 0 && (
                    <div className="text-muted" style={{ textAlign: 'center', padding: 28 }}>
                      Kéo-thả Category hoặc Testcase từ cột trái vào đây, hoặc bấm "+ Thêm Testcase".
                    </div>
                  )}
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
              className="input mono"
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
            <label className="form-label">Nhân bản từ Template (hoặc để trống để kéo-thả từng Category)</label>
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
          <button className="btn btn-primary mt-2">
            <IconCheck size={15} /> Tạo Checklist
          </button>
        </form>
      </SideDrawer>

      <TestcaseEditorDrawer
        open={Boolean(activeTplTc)}
        mode="template"
        title={activeTplTc ? `Testcase ${activeTplTc.stt}` : ''}
        categories={detail?.categories || []}
        initialData={activeTplTc}
        readOnly={!isAdmin}
        scriptPreview={tcScript}
        onClose={() => setActiveTplTc(null)}
        onSave={handleSaveTplTestcase}
      />

      <TestcaseEditorDrawer
        open={customEditorState.open}
        mode="custom"
        title={
          customEditorState.isCreate
            ? 'Thêm Testcase Custom Mới'
            : `Sửa Testcase #${customEditorState.tc?.stt || ''}`
        }
        categories={customDetail?.categories || []}
        initialData={customEditorState.tc}
        onClose={() => setCustomEditorState({ open: false, isCreate: false, tc: null })}
        onSave={handleSaveCustomItem}
      />
    </div>
  );
};
