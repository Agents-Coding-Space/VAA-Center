import React, { useEffect, useState } from 'react';
import { apiRequest } from '../services/api';
import { useAuth } from '../store/AuthContext';
import { useToast } from '../components/ToastContext';
import { SideDrawer } from '../components/SideDrawer';
import { FileDropzone } from '../components/FileDropzone';
import { InfoTip } from '../components/Tooltip';
import { IconCheck, IconClose, IconTrash, IconDownload, IconUpload } from '../components/SvgIcons';

export const KnowledgePage: React.FC = () => {
  const { user } = useAuth();
  const { notify } = useToast();
  const isAdmin = user?.role === 'ADMIN';

  const [vaCache, setVaCache] = useState<any[]>([]);
  const [cisCache, setCisCache] = useState<any[]>([]);
  const [drafts, setDrafts] = useState<any[]>([]);
  const [parsers, setParsers] = useState<any[]>([]);

  const [parserName, setParserName] = useState('');
  const [parserDesc, setParserDesc] = useState('');
  const [parserFiles, setParserFiles] = useState<File[]>([]);
  const [parserCodeDrawer, setParserCodeDrawer] = useState<{ open: boolean; title: string; content: string }>({
    open: false,
    title: '',
    content: '',
  });

  const [editVa, setEditVa] = useState<any>(null);
  const [editCis, setEditCis] = useState<any>(null);

  const load = async () => {
    const [va, cis, dr, ps] = await Promise.all([
      apiRequest<{ items: any[] }>('/api/knowledge/va-cache'),
      apiRequest<{ items: any[] }>('/api/knowledge/cis-cache'),
      apiRequest<{ drafts: any[] }>('/api/knowledge/mcp-drafts'),
      apiRequest<{ parsers: any[] }>('/api/templates/parsers'),
    ]);
    setVaCache(va.items || []);
    setCisCache(cis.items || []);
    setDrafts(dr.drafts || []);
    setParsers(ps.parsers || []);
  };

  useEffect(() => {
    load().catch(() => {});
  }, []);

  const actDraft = async (id: number, action: 'approve' | 'reject') => {
    await apiRequest(`/api/knowledge/mcp-drafts/${id}/${action}`, { method: 'POST' });
    notify(`Đã ${action === 'approve' ? 'duyệt' : 'từ chối'} bản nháp MCP #${id}.`, 'success');
    await load();
  };

  const handleUploadParser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parserFiles.length === 0) return;
    const fd = new FormData();
    fd.append('name', parserName || parserFiles[0].name);
    fd.append('description', parserDesc);
    fd.append('script', parserFiles[0]);
    await apiRequest('/api/templates/parsers', { method: 'POST', body: fd });
    setParserName('');
    setParserDesc('');
    setParserFiles([]);
    notify('Đã nạp Parser Script mới.', 'success');
    await load();
  };

  const viewParser = async (id: number) => {
    const res = await apiRequest<{ parser: any; content: string }>(`/api/templates/parsers/${id}/download`);
    setParserCodeDrawer({ open: true, title: res.parser.name, content: res.content });
  };

  return (
    <div className="flex-col gap-4">
      <div className="flex items-center gap-2">
        <h2>Tri thức Dùng chung, Parser &amp; Đề xuất MCP</h2>
        <InfoTip text="Quản lý VA Cache, CIS Cross-Map Cache, Template Parser Scripts và hàng chờ duyệt từ MCP." />
      </div>

      {/* Parser Scripts */}
      <div className="card flex-col gap-3">
        <h3>Quản lý Parser Scripts ({parsers.length})</h3>
        {isAdmin && (
          <form onSubmit={handleUploadParser} className="grid-2" style={{ alignItems: 'end' }}>
            <div className="flex-col gap-2">
              <input
                className="input"
                placeholder="Tên Parser Script"
                value={parserName}
                onChange={(e) => setParserName(e.target.value)}
              />
              <input
                className="input"
                placeholder="Mô tả"
                value={parserDesc}
                onChange={(e) => setParserDesc(e.target.value)}
              />
            </div>
            <div className="flex-col gap-2">
              <FileDropzone
                label="Upload Parser Script (.js / .py)"
                accept=".js,.py,.ts"
                files={parserFiles}
                onChange={setParserFiles}
              />
              <button className="btn btn-primary btn-sm" disabled={parserFiles.length === 0}>
                <IconUpload /> Nạp Parser Script
              </button>
            </div>
          </form>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tên</th>
                <th>Mô tả</th>
                <th>Đường dẫn</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {parsers.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.name}</strong> {p.is_default && <span className="badge badge-info">Default</span>}
                  </td>
                  <td>{p.description}</td>
                  <td className="text-muted">{p.file_path}</td>
                  <td>
                    <div className="flex gap-2">
                      <button className="btn btn-sm" onClick={() => viewParser(p.id)}>
                        <IconDownload /> Xem / Tải
                      </button>
                      {isAdmin && !p.is_default && (
                        <button
                          className="btn btn-sm"
                          onClick={async () => {
                            await apiRequest(`/api/templates/parsers/${p.id}`, { method: 'DELETE' });
                            notify('Đã xóa Parser Script.', 'success');
                            await load();
                          }}
                        >
                          <IconTrash />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* MCP Drafts */}
      <div className="card flex-col gap-3">
        <h3>Hàng chờ Đề xuất Nháp từ MCP ({drafts.length})</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Loại</th>
                <th>Project</th>
                <th>Nội dung đề xuất</th>
                <th>Trạng thái</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {drafts.map((d) => (
                <tr key={d.id}>
                  <td>#{d.id}</td>
                  <td>
                    <span className="badge badge-info">{d.draft_type}</span>
                  </td>
                  <td>{d.project_id || '-'}</td>
                  <td>
                    <pre className="code-block" style={{ margin: 0 }}>
                      {JSON.stringify(d.payload_json)}
                    </pre>
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        d.status === 'APPROVED'
                          ? 'badge-success'
                          : d.status === 'REJECTED'
                          ? 'badge-danger'
                          : 'badge-warning'
                      }`}
                    >
                      {d.status}
                    </span>
                  </td>
                  <td>
                    {d.status === 'PENDING' && (
                      <div className="flex gap-2">
                        <button className="btn btn-primary btn-sm" onClick={() => actDraft(d.id, 'approve')}>
                          <IconCheck /> Duyệt
                        </button>
                        <button className="btn btn-sm" onClick={() => actDraft(d.id, 'reject')}>
                          <IconClose /> Từ chối
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {drafts.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-muted">
                    Chưa có bản nháp nào từ MCP.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* VA Cache & CIS Cache with Edit / Delete */}
      <div className="grid-2">
        <div className="card flex-col gap-2">
          <h3>VA Knowledge Cache ({vaCache.length})</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Sản phẩm</th>
                  <th>Loại</th>
                  <th>Tiêu đề Việt hóa</th>
                  <th style={{ width: 120 }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {vaCache.map((v) => (
                  <tr key={v.id}>
                    <td>{v.product}</td>
                    <td>
                      <span className="badge badge-info">{v.action_type}</span>
                    </td>
                    <td>{v.title_vi}</td>
                    <td>
                      <div className="flex gap-2">
                        <button className="btn btn-sm" onClick={() => setEditVa({ ...v })}>
                          Sửa
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={async () => {
                            await apiRequest(`/api/knowledge/va-cache/${v.id}`, { method: 'DELETE' });
                            await load();
                          }}
                        >
                          <IconTrash />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card flex-col gap-2">
          <h3>CIS Cross-Map Cache ({cisCache.length})</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Source Key</th>
                  <th>Target CIS ID</th>
                  <th>Target Title</th>
                  <th style={{ width: 120 }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {cisCache.map((c) => (
                  <tr key={c.id}>
                    <td>{c.source_key}</td>
                    <td>{c.target_cis_id}</td>
                    <td>{c.target_title}</td>
                    <td>
                      <div className="flex gap-2">
                        <button className="btn btn-sm" onClick={() => setEditCis({ ...c })}>
                          Sửa
                        </button>
                        <button
                          className="btn btn-sm"
                          onClick={async () => {
                            await apiRequest(`/api/knowledge/cis-cache/${c.id}`, { method: 'DELETE' });
                            await load();
                          }}
                        >
                          <IconTrash />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <SideDrawer
        open={Boolean(editVa)}
        title="Sửa VA Cache"
        onClose={() => setEditVa(null)}
      >
        {editVa && (
          <div className="flex-col gap-3">
            <div>
              <label className="form-label">Sản phẩm</label>
              <input className="input" value={editVa.product} onChange={(e) => setEditVa({ ...editVa, product: e.target.value })} />
            </div>
            <div>
              <label className="form-label">Tiêu đề Việt hóa</label>
              <input className="input" value={editVa.title_vi} onChange={(e) => setEditVa({ ...editVa, title_vi: e.target.value })} />
            </div>
            <div>
              <label className="form-label">Mô tả</label>
              <textarea className="textarea" rows={3} value={editVa.description_vi || ''} onChange={(e) => setEditVa({ ...editVa, description_vi: e.target.value })} />
            </div>
            <div>
              <label className="form-label">Ảnh hưởng</label>
              <textarea className="textarea" rows={2} value={editVa.impact_vi || ''} onChange={(e) => setEditVa({ ...editVa, impact_vi: e.target.value })} />
            </div>
            <div>
              <label className="form-label">Khuyến nghị</label>
              <textarea className="textarea" rows={3} value={editVa.solution_vi || ''} onChange={(e) => setEditVa({ ...editVa, solution_vi: e.target.value })} />
            </div>
            <button
              className="btn btn-primary"
              onClick={async () => {
                await apiRequest(`/api/knowledge/va-cache/${editVa.id}`, {
                  method: 'PATCH',
                  body: JSON.stringify(editVa),
                });
                setEditVa(null);
                notify('Đã cập nhật VA Cache.', 'success');
                await load();
              }}
            >
              <IconCheck /> Lưu thay đổi
            </button>
          </div>
        )}
      </SideDrawer>

      <SideDrawer open={Boolean(editCis)} title="Sửa CIS Cache" onClose={() => setEditCis(null)}>
        {editCis && (
          <div className="flex-col gap-3">
            <div>
              <label className="form-label">Target CIS ID</label>
              <input className="input" value={editCis.target_cis_id} onChange={(e) => setEditCis({ ...editCis, target_cis_id: e.target.value })} />
            </div>
            <div>
              <label className="form-label">Target Title</label>
              <input className="input" value={editCis.target_title} onChange={(e) => setEditCis({ ...editCis, target_title: e.target.value })} />
            </div>
            <button
              className="btn btn-primary"
              onClick={async () => {
                await apiRequest(`/api/knowledge/cis-cache/${editCis.id}`, {
                  method: 'PATCH',
                  body: JSON.stringify(editCis),
                });
                setEditCis(null);
                notify('Đã cập nhật CIS Cache.', 'success');
                await load();
              }}
            >
              <IconCheck /> Lưu thay đổi
            </button>
          </div>
        )}
      </SideDrawer>

      <SideDrawer
        open={parserCodeDrawer.open}
        title={parserCodeDrawer.title}
        onClose={() => setParserCodeDrawer({ open: false, title: '', content: '' })}
      >
        <pre className="code-block">{parserCodeDrawer.content}</pre>
      </SideDrawer>
    </div>
  );
};
