import React, { useEffect, useState } from 'react';
import { apiRequest, downloadFile } from '../services/api';
import { useAuth } from '../store/AuthContext';
import { useDebounce } from '../hooks/useDebounce';
import { SideDrawer } from '../components/SideDrawer';
import {
  IconUpload,
  IconSearch,
  IconLock,
  IconTrash,
  IconCode,
  IconCheck,
  IconPlus,
  IconDownload,
} from '../components/SvgIcons';

export const LibraryPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const [mode, setMode] = useState<'templates' | 'custom'>('templates');

  // Templates state
  const [templates, setTemplates] = useState<any[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 250);
  const [page, setPage] = useState(1);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadName, setUploadName] = useState('');
  const [uploadStd, setUploadStd] = useState('CIS');
  const [auditFile, setAuditFile] = useState<File | null>(null);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [msg, setMsg] = useState('');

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

  const [crossTargetId, setCrossTargetId] = useState<number | ''>('');
  const [crossMapResult, setCrossMapResult] = useState<any>(null);

  // Custom checklists state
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
  const [selectedMergeIds, setSelectedMergeIds] = useState<number[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const loadTemplates = async () => {
    const res = await apiRequest<{ templates: any[] }>('/api/templates');
    setTemplates(res.templates || []);
    if (!selectedTemplateId && res.templates?.length > 0) {
      setSelectedTemplateId(res.templates[0].id);
    }
  };

  const loadCustoms = async () => {
    const res = await apiRequest<{ checklists: any[] }>('/api/custom-checklists');
    setCustoms(res.checklists || []);
    if (!selectedCustomId && res.checklists?.length > 0) {
      setSelectedCustomId(res.checklists[0].id);
    }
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
      .catch((e) => setMsg(e.message));
  }, [selectedTemplateId, debouncedSearch, page]);

  useEffect(() => {
    if (!selectedCustomId) return;
    apiRequest(`/api/custom-checklists/${selectedCustomId}`)
      .then((res) => {
        setCustomDetail(res);
        setSelectedMergeIds([]);
      })
      .catch((e) => setMsg(e.message));
  }, [selectedCustomId]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auditFile) return;
    setUploading(true);
    setMsg('');
    try {
      const fd = new FormData();
      if (uploadName) fd.append('name', uploadName);
      fd.append('standard', uploadStd);
      fd.append('audit', auditFile);
      if (pdfFile) fd.append('pdf', pdfFile);

      const res = await apiRequest<{ template: any }>('/api/templates/upload', {
        method: 'POST',
        body: fd,
      });
      setUploadOpen(false);
      setAuditFile(null);
      setPdfFile(null);
      setUploadName('');
      await loadTemplates();
      setSelectedTemplateId(res.template.id);
      setMsg(`Đã nạp Template "${res.template.name}" (${res.template.testcase_count} testcase).`);
    } catch (err: any) {
      setMsg(err.message);
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteTemplate = async (id: number) => {
    if (!confirm('Xóa Template này?')) return;
    try {
      await apiRequest(`/api/templates/${id}`, { method: 'DELETE' });
      setDetail(null);
      setSelectedTemplateId(null);
      await loadTemplates();
    } catch (err: any) {
      setMsg(err.message);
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
        {
          method: 'PATCH',
          body: JSON.stringify(trForm),
        }
      );
      setMsg(`Đã lưu bản dịch cho ${activeTc.stt}`);
      setTrForm((prev) => ({ ...prev, version: res.translation.version }));
      if (selectedTemplateId) {
        const refreshed = await apiRequest(
          `/api/templates/${selectedTemplateId}?search=${encodeURIComponent(debouncedSearch)}&page=${page}&limit=50`
        );
        setDetail(refreshed);
      }
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const runCrossMap = async () => {
    if (!selectedTemplateId || !crossTargetId) return;
    try {
      const res = await apiRequest(`/api/templates/${selectedTemplateId}/cross-map`, {
        method: 'POST',
        body: JSON.stringify({ target_template_id: Number(crossTargetId) }),
      });
      setCrossMapResult(res);
    } catch (err: any) {
      setMsg(err.message);
    }
  };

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
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const handleDropReorder = async (dropIdx: number) => {
    if (dragIndex === null || dragIndex === dropIdx || !customDetail) return;
    const list = [...customDetail.testcases];
    const [moved] = list.splice(dragIndex, 1);
    list.splice(dropIdx, 0, moved);
    setDragIndex(null);
    const orderedIds = list.map((t) => t.id);
    const res = await apiRequest(`/api/custom-checklists/${customDetail.checklist.id}/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ ordered_ids: orderedIds }),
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
    setMsg('Đã gộp testcase & cập nhật sub-script gộp.');
  };

  return (
    <div className="flex-col gap-4">
      <div className="flex items-center justify-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18 }}>Kho Checklist &amp; Script</h2>
          <p className="text-muted" style={{ margin: '2px 0 0' }}>
            Template chuẩn bất biến, Custom Checklist kéo-thả &amp; đóng gói Bundle Master-Script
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
            Custom Checklists ({customs.length})
          </button>
          {mode === 'templates' && isAdmin && (
            <button className="btn btn-primary" onClick={() => setUploadOpen(true)}>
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

      {msg && (
        <div className="card" style={{ padding: '10px 14px', borderColor: 'var(--accent)' }}>
          {msg}
        </div>
      )}

      {mode === 'templates' ? (
        <div className="grid-2" style={{ gridTemplateColumns: '320px 1fr', alignItems: 'start' }}>
          <div className="card flex-col gap-2">
            <div className="flex items-center justify-between">
              <strong style={{ fontSize: 13 }}>Templates ({templates.length})</strong>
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
                  padding: 10,
                  borderRadius: 8,
                  cursor: 'pointer',
                  border: '1px solid var(--border)',
                  background: selectedTemplateId === t.id ? 'var(--accent-soft)' : 'transparent',
                }}
              >
                <div className="flex items-center justify-between">
                  <strong style={{ fontSize: 13 }}>{t.name}</strong>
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
                </div>
              </div>
            ))}
          </div>

          <div className="card flex-col gap-3">
            {detail ? (
              <>
                <div className="flex items-center justify-between gap-3" style={{ flexWrap: 'wrap' }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 16 }}>{detail.template.name}</h3>
                    <div className="text-muted">
                      {detail.categories.length} nhóm · {detail.pagination.total} testcase
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      className="select"
                      style={{ width: 210 }}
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
                    <button className="btn" onClick={runCrossMap} disabled={!crossTargetId}>
                      Map chéo CIS
                    </button>
                  </div>
                </div>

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
                        <th style={{ width: 90 }}>STT</th>
                        <th>Tiêu đề &amp; Bản dịch</th>
                        <th style={{ width: 120 }}>Loại</th>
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
        <div className="grid-2" style={{ gridTemplateColumns: '320px 1fr', alignItems: 'start' }}>
          <div className="card flex-col gap-2">
            <strong style={{ fontSize: 13 }}>Custom Checklists ({customs.length})</strong>
            {customs.map((c) => (
              <div
                key={c.id}
                onClick={() => setSelectedCustomId(c.id)}
                style={{
                  padding: 10,
                  borderRadius: 8,
                  cursor: 'pointer',
                  border: '1px solid var(--border)',
                  background: selectedCustomId === c.id ? 'var(--accent-soft)' : 'transparent',
                }}
              >
                <div className="flex items-center justify-between">
                  <strong style={{ fontSize: 13 }}>{c.name}</strong>
                  <span className="badge badge-neutral">{c.visibility}</span>
                </div>
                <div className="text-muted mt-2">
                  {c.code} · {c.os_type} · {c.testcase_count} mục
                </div>
              </div>
            ))}
          </div>

          <div className="card flex-col gap-3">
            {customDetail ? (
              <>
                <div className="flex items-center justify-between gap-2" style={{ flexWrap: 'wrap' }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 16 }}>
                      {customDetail.checklist.name} ({customDetail.checklist.code})
                    </h3>
                    <div className="text-muted">Kéo-thả dòng để sắp xếp lại STT (tự đánh số từ 1)</div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      className="btn"
                      disabled={selectedMergeIds.length < 2}
                      onClick={handleMergeSelected}
                    >
                      Gộp ({selectedMergeIds.length}) testcase
                    </button>
                    <button
                      className="btn btn-primary"
                      onClick={() =>
                        downloadFile(
                          `/api/custom-checklists/${customDetail.checklist.id}/bundle`,
                          `${customDetail.checklist.code}_bundle.zip`
                        )
                      }
                    >
                      <IconDownload />
                      <span>Tải Bundle Master-Script (.zip)</span>
                    </button>
                  </div>
                </div>

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th style={{ width: 38 }}></th>
                        <th style={{ width: 60 }}>STT</th>
                        <th>Tiêu đề</th>
                        <th style={{ width: 180 }}>Mapped Template STTs</th>
                      </tr>
                    </thead>
                    <tbody>
                      {customDetail.testcases.map((tc: any, idx: number) => (
                        <tr
                          key={tc.id}
                          draggable
                          onDragStart={() => setDragIndex(idx)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => handleDropReorder(idx)}
                        >
                          <td>
                            <input
                              type="checkbox"
                              checked={selectedMergeIds.includes(tc.id)}
                              onChange={(e) => {
                                setSelectedMergeIds((prev) =>
                                  e.target.checked ? [...prev, tc.id] : prev.filter((x) => x !== tc.id)
                                );
                              }}
                            />
                          </td>
                          <td>
                            <strong>{tc.stt}</strong>
                          </td>
                          <td>{tc.title}</td>
                          <td>
                            {(tc.mapped_template_stts || []).map((s: string) => (
                              <span key={s} className="badge badge-info" style={{ marginRight: 4 }}>
                                {s}
                              </span>
                            ))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="text-muted">Chọn hoặc tạo mới Custom Checklist.</div>
            )}
          </div>
        </div>
      )}

      <SideDrawer open={uploadOpen} title="Nạp Template .audit (+ PDF CIS)" onClose={() => setUploadOpen(false)}>
        <form onSubmit={handleUpload} className="flex-col gap-3">
          <div>
            <label className="text-muted">Tên Template (tùy chọn)</label>
            <input
              className="input mt-2"
              value={uploadName}
              onChange={(e) => setUploadName(e.target.value)}
              placeholder="Tự động lấy từ group_policy nếu để trống"
            />
          </div>
          <div>
            <label className="text-muted">Tiêu chuẩn</label>
            <select className="select mt-2" value={uploadStd} onChange={(e) => setUploadStd(e.target.value)}>
              <option value="CIS">CIS Benchmark</option>
              <option value="TCVN">TCVN 11930</option>
              <option value="STIG">DISA STIG</option>
            </select>
          </div>
          <div>
            <label className="text-muted">File .audit *</label>
            <input
              className="input mt-2"
              type="file"
              accept=".audit,.txt"
              required
              onChange={(e) => setAuditFile(e.target.files?.[0] || null)}
            />
          </div>
          <div>
            <label className="text-muted">File .pdf CIS Appendix (tùy chọn)</label>
            <input
              className="input mt-2"
              type="file"
              accept=".pdf"
              onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
            />
          </div>
          <button className="btn btn-primary mt-2" disabled={uploading}>
            {uploading ? 'Đang parse & sinh script...' : 'Nạp Template'}
          </button>
        </form>
      </SideDrawer>

      <SideDrawer
        open={createCustomOpen}
        title="Tạo Custom Checklist"
        onClose={() => setCreateCustomOpen(false)}
      >
        <form onSubmit={handleCreateCustom} className="flex-col gap-3">
          <div>
            <label className="text-muted">Mã Checklist *</label>
            <input
              className="input mt-2"
              required
              value={customForm.code}
              onChange={(e) => setCustomForm({ ...customForm, code: e.target.value })}
              placeholder="VD: NCS-WIN-2022"
            />
          </div>
          <div>
            <label className="text-muted">Tên Checklist *</label>
            <input
              className="input mt-2"
              required
              value={customForm.name}
              onChange={(e) => setCustomForm({ ...customForm, name: e.target.value })}
            />
          </div>
          <div>
            <label className="text-muted">Nhân bản từ Template (tùy chọn)</label>
            <select
              className="select mt-2"
              value={customForm.template_id}
              onChange={(e) => setCustomForm({ ...customForm, template_id: e.target.value })}
            >
              <option value="">-- Tạo rỗng --</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.testcase_count} mục)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-muted">Phạm vi</label>
            <select
              className="select mt-2"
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
        open={Boolean(activeTc)}
        title={activeTc ? `Testcase ${activeTc.stt}` : ''}
        onClose={() => setActiveTc(null)}
      >
        {activeTc && (
          <div className="flex-col gap-3">
            <div>
              <strong>{activeTc.title}</strong>
              <p className="text-muted">{activeTc.description}</p>
            </div>
            <div className="grid-2">
              <div>
                <span className="text-muted">Expected</span>
                <div className="code-block mt-2">{activeTc.expected_value || '(none)'}</div>
              </div>
              <div>
                <span className="text-muted">Policy / Tech Key</span>
                <div className="code-block mt-2">
                  {activeTc.policy_key || activeTc.tech_key || '(none)'}
                </div>
              </div>
            </div>

            <div className="card flex-col gap-2">
              <strong>Bản dịch tiếng Việt (Song song)</strong>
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
