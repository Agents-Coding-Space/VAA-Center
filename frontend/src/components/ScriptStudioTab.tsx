import React, { useEffect, useMemo, useState } from 'react';
import { apiRequest, getToken } from '../services/api';
import { useToast } from './ToastContext';
import { InfoTip, Tooltip } from './Tooltip';
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconDownload,
  IconSparkles,
  IconTerminal,
} from './SvgIcons';

interface Props {
  templates: any[];
  customs: any[];
  initialSource?: { type: 'TEMPLATE' | 'CUSTOM'; id: number } | null;
}

export const ScriptStudioTab: React.FC<Props> = ({ templates, customs, initialSource }) => {
  const { notify } = useToast();
  const [sourceKey, setSourceKey] = useState<string>('');
  const [osType, setOsType] = useState<'Windows' | 'Linux'>('Windows');
  const [packageMode, setPackageMode] = useState<'bundle' | 'single'>('bundle');
  const [timeoutSec, setTimeoutSec] = useState<number>(45);
  const [includeSha, setIncludeSha] = useState<boolean>(true);

  const [sourceDetail, setSourceDetail] = useState<{ categories: any[]; testcases: any[]; name: string } | null>(
    null
  );
  const [expandedCats, setExpandedCats] = useState<Record<number, boolean>>({});
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  const [previewData, setPreviewData] = useState<any>(null);
  const [files, setFiles] = useState<any[]>([]);
  const [activeFilePath, setActiveFilePath] = useState<string>('');
  const [generating, setGenerating] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);

  useEffect(() => {
    if (initialSource) {
      setSourceKey(`${initialSource.type}:${initialSource.id}`);
    } else if (!sourceKey) {
      if (templates[0]) setSourceKey(`TEMPLATE:${templates[0].id}`);
      else if (customs[0]) setSourceKey(`CUSTOM:${customs[0].id}`);
    }
  }, [initialSource, templates, customs]);

  useEffect(() => {
    if (!sourceKey) return;
    const [type, idStr] = sourceKey.split(':');
    const url =
      type === 'CUSTOM'
        ? `/api/custom-checklists/${idStr}`
        : `/api/templates/${idStr}?page=1&limit=1000`;

    apiRequest<any>(url)
      .then((res) => {
        const cats = res.categories || [];
        const tcs = res.testcases || [];
        const meta = type === 'CUSTOM' ? res.checklist : res.template;
        setSourceDetail({ categories: cats, testcases: tcs, name: meta?.name || '' });
        if (meta?.os_type) {
          setOsType(/linux|ubuntu|debian|centos|rhel/i.test(meta.os_type) ? 'Linux' : 'Windows');
        }
        setSelectedIds(tcs.map((t: any) => t.id));
        const exp: Record<number, boolean> = {};
        if (cats[0]) exp[cats[0].id] = true;
        setExpandedCats(exp);
        setPreviewData(null);
        setFiles([]);
      })
      .catch((e) => notify(e.message, 'error'));
  }, [sourceKey]);

  const catTree = useMemo(() => {
    if (!sourceDetail) return [];
    const isCustom = sourceKey.startsWith('CUSTOM:');
    const byCat = new Map<number, any[]>();
    for (const tc of sourceDetail.testcases) {
      const cId = isCustom ? tc.custom_category_id : tc.category_id;
      if (!byCat.has(cId)) byCat.set(cId, []);
      byCat.get(cId)!.push(tc);
    }
    return sourceDetail.categories.map((c) => ({ ...c, items: byCat.get(c.id) || [] }));
  }, [sourceDetail, sourceKey]);

  const toggleCategory = (catItems: any[], checked: boolean) => {
    const ids = new Set(catItems.map((i) => i.id));
    setSelectedIds((prev) => {
      if (checked) {
        const next = new Set(prev);
        ids.forEach((id) => next.add(id));
        return Array.from(next);
      }
      return prev.filter((id) => !ids.has(id));
    });
  };

  const handleGeneratePreview = async () => {
    if (!sourceKey || selectedIds.length === 0) return;
    const [source_type, source_id] = sourceKey.split(':');
    setGenerating(true);
    try {
      const res = await apiRequest<any>('/api/scripts/preview', {
        method: 'POST',
        body: JSON.stringify({
          source_type,
          source_id: Number(source_id),
          os_type: osType,
          package_mode: packageMode,
          testcase_ids: selectedIds,
          timeout_seconds: timeoutSec,
          include_sha256: includeSha,
        }),
      });
      setPreviewData(res);
      setFiles(res.files || []);
      if (res.files?.[0]) setActiveFilePath(res.files[0].path);
      notify(`Đã sinh ${res.files?.length || 0} file xem trước.`, 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setGenerating(false);
    }
  };

  const activeFile = files.find((f) => f.path === activeFilePath) || files[0] || null;

  const updateActiveContent = (nextContent: string) => {
    if (!activeFile) return;
    setFiles((prev) =>
      prev.map((f) => (f.path === activeFile.path ? { ...f, content: nextContent } : f))
    );
  };

  const handleCopy = async () => {
    if (!activeFile) return;
    await navigator.clipboard.writeText(activeFile.content || '');
    notify('Đã copy mã script.', 'success');
  };

  const handleAiAssist = async () => {
    if (!activeFile) return;
    const tc = sourceDetail?.testcases.find((t) => t.id === activeFile.testcase_id) || {
      stt: activeFile.stt,
      title: activeFile.title,
    };
    setAiBusy(true);
    try {
      const res = await apiRequest<{ script: string }>('/api/scripts/ai-assist', {
        method: 'POST',
        body: JSON.stringify({
          os_type: osType,
          testcase: {
            stt: tc.stt,
            title: tc.title_vi || tc.title,
            description: tc.description,
            expected_value: tc.expected_value,
            check_type: tc.check_type,
          },
        }),
      });
      updateActiveContent(res.script);
      notify('AI đã sinh script cho mục đang chọn.', 'success');
    } catch (err: any) {
      notify(err.message, 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const handleDownload = async () => {
    if (files.length === 0) return;
    const res = await fetch('/api/scripts/download', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${getToken()}`,
      },
      body: JSON.stringify({
        os_type: osType,
        package_mode: packageMode,
        bundle_name: previewData?.checklist?.code || 'ncs_audit',
        timeout_seconds: timeoutSec,
        include_sha256: includeSha,
        files,
      }),
    });
    if (!res.ok) {
      notify(`Lỗi tải Script (${res.status})`, 'error');
      return;
    }
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download =
      packageMode === 'single'
        ? `${(previewData?.checklist?.code || 'audit').toLowerCase()}_audit.${osType === 'Windows' ? 'ps1' : 'sh'}`
        : `${(previewData?.checklist?.code || 'ncs').toLowerCase()}_bundle.zip`;
    a.click();
    URL.revokeObjectURL(a.href);
    notify('Đã tải gói Script.', 'success');
  };

  return (
    <div className="flex-col gap-3">
      {/* Compact Single-Row Config Toolbar */}
      <div className="card toolbar" style={{ padding: 12 }}>
        <select
          className="select toolbar-grow"
          style={{ maxWidth: 280 }}
          value={sourceKey}
          onChange={(e) => setSourceKey(e.target.value)}
        >
          <optgroup label="Templates (.audit)">
            {templates.map((t) => (
              <option key={`T:${t.id}`} value={`TEMPLATE:${t.id}`}>
                [T] {t.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Custom Checklists">
            {customs.map((c) => (
              <option key={`C:${c.id}`} value={`CUSTOM:${c.id}`}>
                [C] {c.code} — {c.name}
              </option>
            ))}
          </optgroup>
        </select>

        <select
          className="select"
          style={{ width: 155 }}
          value={osType}
          onChange={(e) => setOsType(e.target.value as 'Windows' | 'Linux')}
        >
          <option value="Windows">Windows (.ps1)</option>
          <option value="Linux">Linux (.sh)</option>
        </select>

        <select
          className="select"
          style={{ width: 175 }}
          value={packageMode}
          onChange={(e) => setPackageMode(e.target.value as 'bundle' | 'single')}
        >
          <option value="bundle">Gói Master (.zip)</option>
          <option value="single">1 File gộp (.ps1/.sh)</option>
        </select>

        <Tooltip content="Timeout mỗi tiêu chí (giây)">
          <input
            type="number"
            min={5}
            max={600}
            className="input mono"
            style={{ width: 78 }}
            value={timeoutSec}
            onChange={(e) => setTimeoutSec(Number(e.target.value) || 45)}
          />
        </Tooltip>

        <Tooltip content="Sinh file hashes.sha256 xác thực toàn vẹn">
          <label className="flex items-center gap-2" style={{ cursor: 'pointer', fontSize: 13 }}>
            <input type="checkbox" checked={includeSha} onChange={(e) => setIncludeSha(e.target.checked)} />
            <span className="mono">SHA-256</span>
          </label>
        </Tooltip>

        <Tooltip content="Sinh mã nguồn xem trước chưa cần tải về">
          <button
            className="btn btn-primary"
            disabled={generating || selectedIds.length === 0}
            onClick={handleGeneratePreview}
          >
            <IconTerminal />
            <span>{generating ? 'Đang sinh...' : 'Sinh Script'}</span>
          </button>
        </Tooltip>
      </div>

      <div className="studio-grid">
        {/* Left: 2-Level Checklist Tree Selector */}
        <div className="card flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3>Tiêu chí ({selectedIds.length}/{sourceDetail?.testcases?.length || 0})</h3>
              <InfoTip text="Tick chọn nhóm Category hoặc từng Testcase muốn đưa vào Script." />
            </div>
            <div className="flex gap-2">
              <button
                className="btn btn-sm"
                onClick={() => setSelectedIds((sourceDetail?.testcases || []).map((t) => t.id))}
              >
                Chọn hết
              </button>
              <button
                className="btn btn-sm"
                onClick={() =>
                  setSelectedIds((sourceDetail?.testcases || []).filter((t) => !t.is_manual).map((t) => t.id))
                }
              >
                Chỉ Auto
              </button>
              <button
                className="btn btn-sm"
                onClick={() =>
                  setSelectedIds((prev) =>
                    prev.filter((id) => !sourceDetail?.testcases.find((t) => t.id === id)?.is_manual)
                  )
                }
              >
                Bỏ Manual
              </button>
            </div>
          </div>

          <div className="tree-list" style={{ maxHeight: 560, overflowY: 'auto' }}>
            {catTree.map((cat) => {
              const isOpen = Boolean(expandedCats[cat.id]);
              const allChecked = cat.items.length > 0 && cat.items.every((i: any) => selectedIds.includes(i.id));
              return (
                <div key={cat.id}>
                  <div
                    className="tree-cat-row"
                    onClick={() => setExpandedCats((p) => ({ ...p, [cat.id]: !p[cat.id] }))}
                  >
                    <div className="flex items-center gap-2" style={{ minWidth: 0 }}>
                      <input
                        type="checkbox"
                        checked={allChecked}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => toggleCategory(cat.items, e.target.checked)}
                      />
                      {isOpen ? <IconChevronDown /> : <IconChevronRight />}
                      <span className="mono" style={{ fontWeight: 600 }}>{cat.stt}</span>
                      <Tooltip content={cat.name}>
                        <strong className="cell-ellipsis" style={{ maxWidth: 195, fontSize: 13 }}>
                          {cat.name}
                        </strong>
                      </Tooltip>
                    </div>
                    <span className="badge badge-neutral">{cat.items.length}</span>
                  </div>

                  {isOpen &&
                    cat.items.map((tc: any) => (
                      <div key={tc.id} className="tree-tc-row" style={{ paddingLeft: 20 }}>
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(tc.id)}
                            onChange={(e) =>
                              setSelectedIds((prev) =>
                                e.target.checked ? [...prev, tc.id] : prev.filter((x) => x !== tc.id)
                              )
                            }
                          />
                          <span className="mono" style={{ fontWeight: 600 }}>{tc.stt}</span>
                        </div>
                        <Tooltip content={tc.title_vi || tc.title}>
                          <span className="cell-ellipsis" style={{ maxWidth: 210, fontSize: 12.5 }}>
                            {tc.title_vi || tc.title}
                          </span>
                        </Tooltip>
                        {tc.is_manual ? (
                          <span className="badge badge-warning">Manual</span>
                        ) : (
                          <span className="badge badge-success">Auto</span>
                        )}
                      </div>
                    ))}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Preview & Inline Script Editor */}
        <div className="card flex-col gap-3">
          <div className="toolbar justify-between">
            <h3>Xem trước &amp; Chỉnh sửa ({files.length} file)</h3>
            <div className="flex items-center gap-2">
              <Tooltip content="Sao chép nội dung file đang chọn">
                <button className="btn btn-sm" disabled={!activeFile} onClick={handleCopy}>
                  <IconCopy size={14} /> Copy
                </button>
              </Tooltip>
              <Tooltip content="Dùng AI viết lại script Read-Only cho mục đang chọn">
                <button
                  className="btn btn-sm"
                  disabled={!activeFile || activeFile.is_master || aiBusy}
                  onClick={handleAiAssist}
                >
                  <IconSparkles size={14} /> {aiBusy ? 'Đang viết...' : 'AI Viết script'}
                </button>
              </Tooltip>
              <Tooltip content="Tải gói .zip hoặc 1 file .ps1/.sh kèm các chỉnh sửa hiện tại">
                <button className="btn btn-primary btn-sm" disabled={files.length === 0} onClick={handleDownload}>
                  <IconDownload size={14} /> Tải Script
                </button>
              </Tooltip>
            </div>
          </div>

          {files.length > 0 ? (
            <div className="studio-editor-split">
              <div className="flex-col gap-2" style={{ maxHeight: 540, overflowY: 'auto' }}>
                {files.map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    className={`studio-file-item ${activeFile?.path === f.path ? 'active' : ''}`}
                    onClick={() => setActiveFilePath(f.path)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="mono" style={{ fontWeight: 600, fontSize: 12 }}>
                        {f.stt}
                      </span>
                      {f.is_master && <span className="badge badge-info">Master</span>}
                    </div>
                    <span className="mono text-muted cell-ellipsis" style={{ maxWidth: 200, fontSize: 11.5 }}>
                      {f.name}
                    </span>
                  </button>
                ))}
              </div>

              <div className="flex-col gap-2">
                {activeFile && (
                  <>
                    <div className="flex items-center justify-between text-muted">
                      <span className="mono">{activeFile.path}</span>
                      <span>
                        <IconCheck size={13} /> Chỉnh sửa trực tiếp
                      </span>
                    </div>
                    <textarea
                      className="textarea mono"
                      rows={22}
                      style={{ minHeight: 510, fontSize: 12, lineHeight: 1.45 }}
                      value={activeFile.content}
                      onChange={(e) => updateActiveContent(e.target.value)}
                    />
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="text-muted" style={{ padding: 48, textAlign: 'center' }}>
              Chọn tiêu chí bên trái rồi bấm "Sinh Script" để xem trước và chỉnh sửa mã nguồn.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
