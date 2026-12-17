import React, { useEffect, useState } from 'react';
import { apiRequest } from '../services/api';
import { IconCheck, IconClose } from '../components/SvgIcons';

export const KnowledgePage: React.FC = () => {
  const [vaCache, setVaCache] = useState<any[]>([]);
  const [cisCache, setCisCache] = useState<any[]>([]);
  const [drafts, setDrafts] = useState<any[]>([]);
  const [msg, setMsg] = useState('');

  const load = async () => {
    const [va, cis, dr] = await Promise.all([
      apiRequest<{ items: any[] }>('/api/knowledge/va-cache'),
      apiRequest<{ items: any[] }>('/api/knowledge/cis-cache'),
      apiRequest<{ drafts: any[] }>('/api/knowledge/mcp-drafts'),
    ]);
    setVaCache(va.items || []);
    setCisCache(cis.items || []);
    setDrafts(dr.drafts || []);
  };

  useEffect(() => {
    load().catch(() => {});
  }, []);

  const actDraft = async (id: number, action: 'approve' | 'reject') => {
    await apiRequest(`/api/knowledge/mcp-drafts/${id}/${action}`, { method: 'POST' });
    setMsg(`Đã ${action === 'approve' ? 'duyệt' : 'từ chối'} bản nháp MCP #${id}.`);
    await load();
  };

  return (
    <div className="flex-col gap-4">
      <div>
        <h2 style={{ margin: 0, fontSize: 18 }}>Tri thức Dùng chung &amp; Hàng chờ Duyệt MCP</h2>
        <p className="text-muted" style={{ margin: '2px 0 0' }}>
          VA Cache cho nhóm Khác/Specific, CIS Cross-Map Cache và Đề xuất nháp từ MCP
        </p>
      </div>

      {msg && (
        <div className="card" style={{ padding: '10px 14px', borderColor: 'var(--accent)' }}>
          {msg}
        </div>
      )}

      <div className="card flex-col gap-3">
        <strong>Hàng chờ Đề xuất Nháp từ MCP ({drafts.length})</strong>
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

      <div className="grid-2">
        <div className="card flex-col gap-2">
          <strong>VA Knowledge Cache ({vaCache.length})</strong>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Sản phẩm</th>
                  <th>Loại</th>
                  <th>Tiêu đề Việt hóa</th>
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card flex-col gap-2">
          <strong>CIS Cross-Map Cache ({cisCache.length})</strong>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Source Key</th>
                  <th>Target CIS ID</th>
                  <th>Target Title</th>
                </tr>
              </thead>
              <tbody>
                {cisCache.map((c) => (
                  <tr key={c.id}>
                    <td>{c.source_key}</td>
                    <td>{c.target_cis_id}</td>
                    <td>{c.target_title}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
